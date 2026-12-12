const loopbackHostnames: readonly string[] = ['localhost', '127.0.0.1', '[::1]'];
const wildcardHosts: ReadonlySet<string> = new Set(['0.0.0.0', '::']);

const hostnameOf = (authority: string): string | undefined => {
  const url = URL.parse(`http://${authority}`);
  return url === null || url.hostname === '' ? undefined : url.hostname;
};

export const allowedHostnames = (config: {
  readonly host: string;
  readonly publicUrl: string;
}): ReadonlySet<string> => {
  const own = config.host.includes(':') ? `[${config.host}]` : config.host;
  return new Set([
    ...loopbackHostnames,
    ...(wildcardHosts.has(config.host) ? [] : [hostnameOf(own) ?? own]),
    new URL(config.publicUrl).hostname,
  ]);
};

export const isAllowedHost = (
  header: string | undefined,
  allowed: ReadonlySet<string>,
): boolean => {
  const hostname = header === undefined ? undefined : hostnameOf(header);
  return hostname !== undefined && allowed.has(hostname);
};
