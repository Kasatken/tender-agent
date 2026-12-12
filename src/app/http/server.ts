import { randomUUID } from 'node:crypto';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { createServer } from 'node:http';
import type { Logger } from '../../modules/notifications/index.ts';
import { isAllowedHost } from './host-guard.ts';
import type { ApiResponse, Router } from './router.ts';
import type { StaticFiles } from './static-files.ts';

export type HttpServerDeps = {
  readonly router: Router;
  readonly files: StaticFiles;
  readonly logger: Logger;
  readonly maxBodyBytes: number;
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

class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const readJsonBody = async (request: IncomingMessage, maxBytes: number): Promise<unknown> => {
  const declared = Number(request.headers['content-length'] ?? '0');
  if (declared > maxBytes) {
    throw new HttpError(413, 'body.too_large', 'Слишком большой запрос');
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > maxBytes) {
      throw new HttpError(413, 'body.too_large', 'Слишком большой запрос');
    }
    chunks.push(buffer);
  }
  if (size === 0) {
    return undefined;
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'body.malformed_json', 'Тело запроса не является корректным JSON');
  }
};

const sendJson = (response: ServerResponse, result: ApiResponse, headOnly: boolean): void => {
  const payload = JSON.stringify(result.body);
  response.writeHead(result.status, {
    ...securityHeaders,
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(payload),
  });
  response.end(headOnly ? undefined : payload);
};

const errorBody = (code: string, message: string) => ({ error: { code, message, fields: [] } });

const acceptsGzip = (request: IncomingMessage): boolean =>
  /\bgzip\b/.test(String(request.headers['accept-encoding'] ?? ''));

const serveStatic = async (
  deps: HttpServerDeps,
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
): Promise<void> => {
  const asset = await deps.files.load(pathname);
  if (asset === undefined) {
    sendJson(
      response,
      { status: 404, body: errorBody('not_found', 'Страница не найдена') },
      request.method === 'HEAD',
    );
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
  const headOnly = method === 'HEAD';
  const match = deps.router.match(method, url.pathname);
  if (match.kind === 'not_found') {
    sendJson(
      response,
      { status: 404, body: errorBody('not_found', 'Метод API не найден') },
      headOnly,
    );
    return;
  }
  if (match.kind === 'method_not_allowed') {
    response.setHeader('allow', match.allow.join(', '));
    sendJson(
      response,
      { status: 405, body: errorBody('method_not_allowed', 'Метод не поддерживается') },
      headOnly,
    );
    return;
  }
  let body: unknown;
  if (method === 'PUT' || method === 'POST') {
    const type = String(request.headers['content-type'] ?? '');
    if (!type.startsWith('application/json')) {
      throw new HttpError(415, 'body.unsupported_type', 'Ожидается application/json');
    }
    body = await readJsonBody(request, deps.maxBodyBytes);
  }
  sendJson(
    response,
    await match.handler({ params: match.params, query: url.searchParams, body }),
    headOnly,
  );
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
        sendJson(
          response,
          { status: 405, body: errorBody('method_not_allowed', 'Метод не поддерживается') },
          false,
        );
      }
    } catch (error) {
      if (response.headersSent) {
        response.destroy();
        return;
      }
      if (error instanceof HttpError) {
        sendJson(
          response,
          { status: error.status, body: errorBody(error.code, error.message) },
          false,
        );
        return;
      }
      deps.logger.error('http.unhandled', {
        requestId,
        message: error instanceof Error ? error.message : String(error),
      });
      sendJson(
        response,
        { status: 500, body: errorBody('internal', 'Внутренняя ошибка сервера') },
        false,
      );
    }
  });
