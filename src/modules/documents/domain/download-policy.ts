import type { Result } from '../../../kernel/result.ts';
import { err, ok } from '../../../kernel/result.ts';

export type DownloadPolicy = {
  readonly allowedHosts: readonly string[];
  readonly allowedProtocols: readonly ('https:' | 'http:')[];
  readonly maxBytes: number;
  readonly maxRedirects: number;
  readonly timeoutMs: number;
};

export type DownloadRejection =
  | { readonly kind: 'download.malformed_url'; readonly url: string }
  | { readonly kind: 'download.forbidden_protocol'; readonly protocol: string }
  | { readonly kind: 'download.credentials_in_url' }
  | { readonly kind: 'download.ip_literal'; readonly host: string }
  | { readonly kind: 'download.forbidden_port'; readonly port: string }
  | { readonly kind: 'download.host_not_allowed'; readonly host: string }
  | { readonly kind: 'download.too_many_redirects'; readonly hops: number }
  | { readonly kind: 'download.too_large'; readonly bytes: number }
  | { readonly kind: 'download.non_public_address'; readonly address: string };

const ipv4Literal = /^\d{1,3}(?:\.\d{1,3}){3}$/;

const parseUrl = (raw: string): URL | undefined => (URL.canParse(raw) ? new URL(raw) : undefined);

const hostAllowed = (host: string, allowedHosts: readonly string[]): boolean =>
  allowedHosts.some((allowed) => {
    const normalized = allowed.toLowerCase();
    return host === normalized || host.endsWith(`.${normalized}`);
  });

const isIpLiteral = (host: string): boolean => host.startsWith('[') || ipv4Literal.test(host);

export const checkDownloadUrl = (
  raw: string,
  policy: DownloadPolicy,
): Result<URL, DownloadRejection> => {
  const url = parseUrl(raw);
  if (url === undefined) {
    return err({ kind: 'download.malformed_url', url: raw });
  }
  if (!(policy.allowedProtocols as readonly string[]).includes(url.protocol)) {
    return err({ kind: 'download.forbidden_protocol', protocol: url.protocol });
  }
  if (url.username !== '' || url.password !== '') {
    return err({ kind: 'download.credentials_in_url' });
  }
  if (isIpLiteral(url.hostname)) {
    return err({ kind: 'download.ip_literal', host: url.hostname });
  }
  if (url.port !== '') {
    return err({ kind: 'download.forbidden_port', port: url.port });
  }
  if (!hostAllowed(url.hostname, policy.allowedHosts)) {
    return err({ kind: 'download.host_not_allowed', host: url.hostname });
  }
  return ok(url);
};

export const checkRedirect = (
  hops: number,
  location: string,
  base: URL,
  policy: DownloadPolicy,
): Result<URL, DownloadRejection> => {
  if (hops > policy.maxRedirects) {
    return err({ kind: 'download.too_many_redirects', hops });
  }
  const resolved = URL.canParse(location, base) ? new URL(location, base).href : location;
  return checkDownloadUrl(resolved, policy);
};

export const checkReceivedBytes = (
  bytes: number,
  policy: DownloadPolicy,
): Result<number, DownloadRejection> =>
  bytes > policy.maxBytes ? err({ kind: 'download.too_large', bytes }) : ok(bytes);

const ipv4Octets = (address: string): readonly number[] | undefined => {
  if (!ipv4Literal.test(address)) {
    return undefined;
  }
  const octets = address.split('.').map(Number);
  return octets.every((octet) => octet <= 255) ? octets : undefined;
};

const isPrivateIpv4 = ([a = 0, b = 0]: readonly number[]): boolean =>
  a === 0 ||
  a === 10 ||
  a === 127 ||
  a >= 224 ||
  (a === 100 && b >= 64 && b <= 127) ||
  (a === 169 && b === 254) ||
  (a === 172 && b >= 16 && b <= 31) ||
  (a === 192 && b === 168) ||
  (a === 198 && (b === 18 || b === 19));

const hextet = /^[0-9a-f]{1,4}$/;
const trailingIpv4 = /(\d{1,3}(?:\.\d{1,3}){3})$/;

const ipv4AsHextets = (octets: readonly number[]): readonly number[] => {
  const [a = 0, b = 0, c = 0, d = 0] = octets;
  return [a * 256 + b, c * 256 + d];
};

const splitGroups = (part: string): readonly string[] => (part === '' ? [] : part.split(':'));

const parseIpv6 = (address: string): readonly number[] | undefined => {
  let text = (address.split('%')[0] ?? '').toLowerCase();
  let tail: readonly number[] = [];
  const dotted = trailingIpv4.exec(text)?.[1];
  if (dotted !== undefined) {
    const octets = ipv4Octets(dotted);
    if (octets === undefined) {
      return undefined;
    }
    tail = ipv4AsHextets(octets);
    text = text.slice(0, text.length - dotted.length);
    text = text.endsWith(':') && !text.endsWith('::') ? text.slice(0, -1) : text;
  }
  const halves = text.split('::');
  if (halves.length > 2) {
    return undefined;
  }
  const head = splitGroups(halves[0] ?? '');
  const rest = halves.length === 2 ? splitGroups(halves[1] ?? '') : [];
  if (![...head, ...rest].every((group) => hextet.test(group))) {
    return undefined;
  }
  const missing = 8 - tail.length - head.length - rest.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) {
    return undefined;
  }
  const zeros = Array.from({ length: halves.length === 2 ? missing : 0 }, () => 0);
  const toNumber = (group: string): number => Number.parseInt(group, 16);
  return [...head.map(toNumber), ...zeros, ...rest.map(toNumber), ...tail];
};

const embeddedIpv4 = (groups: readonly number[], at: number): readonly number[] => {
  const high = groups[at] ?? 0;
  const low = groups[at + 1] ?? 0;
  return [Math.trunc(high / 256), high % 256, Math.trunc(low / 256), low % 256];
};

const leadingZeros = (groups: readonly number[], count: number): boolean =>
  groups.slice(0, count).every((group) => group === 0);

const isPrivateIpv6 = (groups: readonly number[]): boolean => {
  const [a = 0, b = 0, c = 0] = groups;
  if (leadingZeros(groups, 5) && (groups[5] === 0 || groups[5] === 0xffff)) {
    return isPrivateIpv4(embeddedIpv4(groups, 6));
  }
  if (a === 0x64 && b === 0xff9b) {
    return c !== 0 || !leadingZeros(groups.slice(2), 4) || isPrivateIpv4(embeddedIpv4(groups, 6));
  }
  if (a < 0x2000 || a > 0x3fff) {
    return true;
  }
  if (a === 0x2002) {
    return isPrivateIpv4(embeddedIpv4(groups, 1));
  }
  return a === 0x2001 && (b === 0 || b === 0x0db8);
};

export const isPublicAddress = (address: string): boolean => {
  const octets = ipv4Octets(address);
  if (octets !== undefined) {
    return !isPrivateIpv4(octets);
  }
  const groups = address.includes(':') ? parseIpv6(address) : undefined;
  return groups !== undefined && !isPrivateIpv6(groups);
};

export const checkResolvedAddress = (address: string): Result<string, DownloadRejection> =>
  isPublicAddress(address) ? ok(address) : err({ kind: 'download.non_public_address', address });
