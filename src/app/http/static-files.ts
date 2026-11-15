import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { gzipSync } from 'node:zlib';

export type StaticAsset = {
  readonly body: Buffer;
  readonly gzipped: Buffer | undefined;
  readonly contentType: string;
  readonly etag: string;
  readonly cacheControl: string;
};

const contentTypes: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
};

const compressible = new Set(['.html', '.css', '.js', '.json', '.svg', '.webmanifest', '.txt']);

export const resolveInside = (root: string, pathname: string): string | undefined => {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return undefined;
  }
  if (decoded.includes('\0')) {
    return undefined;
  }
  const relative = decoded.endsWith('/') ? `${decoded}index.html` : decoded;
  const target = resolve(root, `.${relative}`);
  return target.startsWith(root.endsWith(sep) ? root : `${root}${sep}`) ? target : undefined;
};

export class StaticFiles {
  private readonly root: string;
  private readonly cache = new Map<
    string,
    { readonly mtimeMs: number; readonly asset: StaticAsset }
  >();

  constructor(root: string) {
    this.root = resolve(root);
  }

  async load(pathname: string): Promise<StaticAsset | undefined> {
    const path = resolveInside(this.root, pathname);
    const extension = path === undefined ? '' : extname(path);
    const contentType = contentTypes[extension];
    if (path === undefined || contentType === undefined) {
      return undefined;
    }
    const info = await stat(path).catch(() => undefined);
    if (info === undefined || !info.isFile()) {
      return undefined;
    }
    const cached = this.cache.get(path);
    if (cached !== undefined && cached.mtimeMs === info.mtimeMs) {
      return cached.asset;
    }
    const body = await readFile(path);
    const asset: StaticAsset = {
      body,
      gzipped: compressible.has(extension) && body.length > 1024 ? gzipSync(body) : undefined,
      contentType,
      etag: `"${createHash('sha256').update(body).digest('base64url').slice(0, 27)}"`,
      cacheControl: 'no-cache',
    };
    this.cache.set(path, { mtimeMs: info.mtimeMs, asset });
    return asset;
  }
}
