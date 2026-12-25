import { randomUUID } from 'node:crypto';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { createServer } from 'node:http';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import type { Logger } from '../../kernel/runtime.ts';
import { errorMessage } from '../../kernel/runtime.ts';
import { isAllowedHost } from './host-guard.ts';
import type { ApiResponse, PayloadKind, RequestPayload, Router } from './router.ts';
import type { StaticFiles } from './static-files.ts';

export type HttpServerDeps = {
  readonly router: Router;
  readonly files: StaticFiles;
  readonly logger: Logger;
  readonly maxBodyBytes: number;
  readonly maxFileBytes: number;
  readonly allowedHosts: ReadonlySet<string>;
};

const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data:",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const securityHeaders: Readonly<Record<string, string>> = {
  'content-security-policy': contentSecurityPolicy,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
};

const contentTypeOf: Readonly<Record<PayloadKind, string>> = {
  json: 'application/json',
  file: 'application/octet-stream',
};
const maxFileNameLength = 200;
const unnamedFile = 'Документ без названия';

class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const tooLarge = () => new HttpError(413, 'body.too_large', 'Слишком большой запрос');

const readBytes = async (request: IncomingMessage, maxBytes: number): Promise<Buffer> => {
  const declared = Number(request.headers['content-length'] ?? '0');
  if (declared > maxBytes) {
    throw tooLarge();
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > maxBytes) {
      throw tooLarge();
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
};

const readJsonBody = async (request: IncomingMessage, maxBytes: number): Promise<unknown> => {
  const bytes = await readBytes(request, maxBytes);
  if (bytes.length === 0) {
    return undefined;
  }
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new HttpError(400, 'body.malformed_json', 'Тело запроса не является корректным JSON');
  }
};

const readFileName = (request: IncomingMessage): string => {
  try {
    const raw = decodeURIComponent(String(request.headers['x-file-name'] ?? ''));
    const name = raw.split(/[\\/]/).at(-1) ?? '';
    return name.replace(/\p{C}/gu, '').trim().slice(0, maxFileNameLength) || unnamedFile;
  } catch {
    return unnamedFile;
  }
};

const readPayload = async (
  deps: HttpServerDeps,
  request: IncomingMessage,
  accepts: PayloadKind,
): Promise<RequestPayload> => {
  const type = String(request.headers['content-type'] ?? '');
  if (!type.startsWith(contentTypeOf[accepts])) {
    throw new HttpError(415, 'body.unsupported_type', `Ожидается ${contentTypeOf[accepts]}`);
  }
  if (accepts === 'json') {
    return { body: await readJsonBody(request, deps.maxBodyBytes) };
  }
  const bytes = await readBytes(request, deps.maxFileBytes);
  return { file: { name: readFileName(request), bytes } };
};

const compress = promisify(gzip);
const minCompressedBytes = 1024;

const acceptsGzip = (request: IncomingMessage): boolean =>
  /\bgzip\b/.test(String(request.headers['accept-encoding'] ?? ''));

const sendJson = async (
  request: IncomingMessage,
  response: ServerResponse,
  { status, body }: ApiResponse,
): Promise<void> => {
  const payload = Buffer.from(JSON.stringify(body));
  const gzipped =
    payload.length >= minCompressedBytes && acceptsGzip(request)
      ? await compress(payload)
      : undefined;
  const content = gzipped ?? payload;
  response.writeHead(status, {
    ...securityHeaders,
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    vary: 'accept-encoding',
    'content-length': content.length,
    ...(gzipped === undefined ? {} : { 'content-encoding': 'gzip' }),
  });
  response.end(request.method === 'HEAD' ? undefined : content);
};

const errorResponse = (status: number, code: string, message: string): ApiResponse => ({
  status,
  body: { error: { code, message, fields: [] } },
});

const methodNotAllowed = errorResponse(405, 'method_not_allowed', 'Метод не поддерживается');

const serveStatic = async (
  deps: HttpServerDeps,
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
): Promise<void> => {
  const asset = await deps.files.load(pathname);
  if (asset === undefined) {
    await sendJson(request, response, errorResponse(404, 'not_found', 'Страница не найдена'));
    return;
  }
  const baseHeaders = {
    ...securityHeaders,
    etag: asset.etag,
    'cache-control': asset.cacheControl,
    vary: 'accept-encoding',
  };
  if (request.headers['if-none-match'] === asset.etag) {
    response.writeHead(304, baseHeaders);
    response.end();
    return;
  }
  const gzip = asset.gzipped !== undefined && acceptsGzip(request);
  const body = gzip && asset.gzipped !== undefined ? asset.gzipped : asset.body;
  response.writeHead(200, {
    ...baseHeaders,
    'content-type': asset.contentType,
    'content-length': body.length,
    ...(gzip ? { 'content-encoding': 'gzip' } : {}),
  });
  response.end(request.method === 'HEAD' ? undefined : body);
};

const handleApi = async (
  deps: HttpServerDeps,
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
): Promise<void> => {
  const method = request.method ?? 'GET';
  const match = deps.router.match(method, url.pathname);
  if (match.kind === 'not_found') {
    await sendJson(request, response, errorResponse(404, 'not_found', 'Метод API не найден'));
    return;
  }
  if (match.kind === 'method_not_allowed') {
    response.setHeader('allow', match.allow.join(', '));
    await sendJson(request, response, methodNotAllowed);
    return;
  }
  const hasPayload = method === 'PUT' || method === 'POST';
  const payload = hasPayload ? await readPayload(deps, request, match.accepts) : {};
  const { params } = match;
  const result = await match.handler({ params, query: url.searchParams, ...payload });
  await sendJson(request, response, result);
};

const parseRequestUrl = (request: IncomingMessage): URL => {
  const target = request.url ?? '/';
  const url = target.startsWith('/') ? URL.parse(`http://localhost${target}`) : null;
  if (url === null) {
    throw new HttpError(400, 'request.malformed_url', 'Некорректный адрес запроса');
  }
  return url;
};

export const createHttpServer = (deps: HttpServerDeps): Server =>
  createServer(async (request, response) => {
    const started = performance.now();
    const requestId = randomUUID();
    response.setHeader('x-request-id', requestId);
    let path = 'invalid';
    response.on('finish', () => {
      deps.logger.info('http.request', {
        requestId,
        method: request.method,
        path,
        status: response.statusCode,
        durationMs: Math.round((performance.now() - started) * 10) / 10,
      });
    });
    try {
      if (!isAllowedHost(request.headers.host, deps.allowedHosts)) {
        throw new HttpError(421, 'request.unknown_host', 'Неизвестный адрес сервера');
      }
      const url = parseRequestUrl(request);
      path = url.pathname;
      if (url.pathname.startsWith('/api/')) {
        await handleApi(deps, request, response, url);
      } else if (request.method === 'GET' || request.method === 'HEAD') {
        await serveStatic(deps, request, response, url.pathname);
      } else {
        response.setHeader('allow', 'GET, HEAD');
        await sendJson(request, response, methodNotAllowed);
      }
    } catch (error) {
      if (response.headersSent) {
        response.destroy();
        return;
      }
      const known = error instanceof HttpError;
      if (!known) {
        deps.logger.error('http.unhandled', { requestId, message: errorMessage(error) });
      }
      const answer = known
        ? errorResponse(error.status, error.code, error.message)
        : errorResponse(500, 'internal', 'Внутренняя ошибка сервера');
      await sendJson(request, response, answer).catch(() => response.destroy());
    }
  });
