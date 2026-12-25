import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { extname, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';

export type StaticAsset = {
  readonly body: Buffer;
  readonly gzipped: Buffer | undefined;
  readonly contentType: string;
  readonly etag: string;
  readonly cacheControl: string;
};

type Release = {
  readonly version: string;
  readonly etags: ReadonlyMap<string, string>;
  readonly modules: readonly string[];
};

const compress = promisify(gzip);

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
const versionedPath = /^\/v\/([\w-]{16})(\/.+)$/;
const assetReference = /((?:href|src)=")(\/(?:css|js)\/)/g;
const classicScripts: ReadonlySet<string> = new Set(['/js/theme-boot.js']);
const releaseCheckIntervalMs = 1000;
const revalidate = 'no-cache';
const forever = 'public, max-age=31536000, immutable';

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
  const relativePath = decoded.endsWith('/') ? `${decoded}index.html` : decoded;
  const target = resolve(root, `.${relativePath}`);
  return target.startsWith(root.endsWith(sep) ? root : `${root}${sep}`) ? target : undefined;
};

const digest = (content: Buffer | string): string =>
  createHash('sha256').update(content).digest('base64url');

const toAsset = async (body: Buffer, extension: string, type: string): Promise<StaticAsset> => ({
  body,
  gzipped: compressible.has(extension) && body.length > 1024 ? await compress(body) : undefined,
  contentType: type,
  etag: `"${digest(body).slice(0, 27)}"`,
  cacheControl: revalidate,
});

const linkToRelease = (html: string, { version, modules }: Release): string => {
  const preloads = modules
    .map((path) => `  <link rel="modulepreload" href="/v/${version}${path}">\n`)
    .join('');
  return html.replace(assetReference, `$1/v/${version}$2`).replace('</head>', `${preloads}</head>`);
};

export class StaticFiles {
  private readonly root: string;
  private readonly cache = new Map<
    string,
    { readonly mtimeMs: number; readonly asset: StaticAsset }
  >();
  private release: { readonly checkedAt: number; readonly value: Promise<Release> } | undefined;

  constructor(root: string) {
    this.root = resolve(root);
  }

  async load(pathname: string): Promise<StaticAsset | undefined> {
    const versioned = versionedPath.exec(pathname);
    if (versioned !== null) {
      const [, version = '', path = ''] = versioned;
      const [asset, release] = await Promise.all([this.readAsset(path), this.currentRelease()]);
      return asset !== undefined &&
        version === release.version &&
        asset.etag === release.etags.get(path)
        ? { ...asset, cacheControl: forever }
        : asset;
    }
    const asset = await this.readAsset(pathname);
    if (asset === undefined || !asset.contentType.startsWith('text/html')) {
      return asset;
    }
    const html = linkToRelease(asset.body.toString('utf8'), await this.currentRelease());
    return toAsset(Buffer.from(html), '.html', asset.contentType);
  }

  private currentRelease(): Promise<Release> {
    const now = performance.now();
    if (this.release === undefined || now - this.release.checkedAt > releaseCheckIntervalMs) {
      this.release = { checkedAt: now, value: this.describeRelease() };
    }
    return this.release.value;
  }

  private async describeRelease(): Promise<Release> {
    const entries = await readdir(this.root, { recursive: true, withFileTypes: true }).catch(
      () => [],
    );
    const paths = entries
      .filter((entry) => entry.isFile())
      .map((entry) => relative(this.root, join(entry.parentPath, entry.name)))
      .map((path) => `/${path.split(sep).join('/')}`)
      .sort();
    const etags = await Promise.all(
      paths.map(async (path) => [path, (await this.readAsset(path))?.etag ?? ''] as const),
    );
    return {
      version: digest(JSON.stringify(etags)).slice(0, 16),
      etags: new Map(etags),
      modules: paths.filter((path) => path.startsWith('/js/') && !classicScripts.has(path)),
    };
  }

  private async readAsset(pathname: string): Promise<StaticAsset | undefined> {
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
    const asset = await toAsset(await readFile(path), extension, contentType);
    this.cache.set(path, { mtimeMs: info.mtimeMs, asset });
    return asset;
  }
}
