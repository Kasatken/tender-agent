export type ApiRequest = {
  readonly params: Readonly<Record<string, string>>;
  readonly query: URLSearchParams;
  readonly body: unknown;
};

export type ApiResponse = { readonly status: number; readonly body: unknown };

export type Handler = (request: ApiRequest) => Promise<ApiResponse>;

export type Method = 'GET' | 'PUT' | 'POST' | 'DELETE';

type Segment = { readonly literal: string } | { readonly param: string };

type Route = {
  readonly method: Method;
  readonly segments: readonly Segment[];
  readonly handler: Handler;
};

export type RouteMatch =
  | {
      readonly kind: 'found';
      readonly handler: Handler;
      readonly params: Readonly<Record<string, string>>;
    }
  | { readonly kind: 'method_not_allowed'; readonly allow: readonly Method[] }
  | { readonly kind: 'not_found' };

const compile = (pattern: string): readonly Segment[] =>
  pattern
    .split('/')
    .filter((part) => part !== '')
    .map((part) => (part.startsWith(':') ? { param: part.slice(1) } : { literal: part }));

const decode = (part: string): string | undefined => {
  try {
    return decodeURIComponent(part);
  } catch {
    return undefined;
  }
};

const matchSegments = (
  segments: readonly Segment[],
  parts: readonly string[],
): Record<string, string> | undefined => {
  if (segments.length !== parts.length) {
    return undefined;
  }
  const params: Record<string, string> = {};
  for (const [index, segment] of segments.entries()) {
    const part = decode(parts[index] ?? '');
    if (part === undefined) {
      return undefined;
    }
    if ('literal' in segment) {
      if (segment.literal !== part) {
        return undefined;
      }
    } else {
      params[segment.param] = part;
    }
  }
  return params;
};

export class Router {
  private readonly routes: Route[] = [];

  on(method: Method, pattern: string, handler: Handler): this {
    this.routes.push({ method, segments: compile(pattern), handler });
    return this;
  }

  match(method: string, pathname: string): RouteMatch {
    const parts = pathname.split('/').filter((part) => part !== '');
    const allow: Method[] = [];
    for (const route of this.routes) {
      const params = matchSegments(route.segments, parts);
      if (params === undefined) {
        continue;
      }
      if (route.method === method || (method === 'HEAD' && route.method === 'GET')) {
        return { kind: 'found', handler: route.handler, params };
      }
      allow.push(route.method);
    }
    return allow.length > 0 ? { kind: 'method_not_allowed', allow } : { kind: 'not_found' };
  }
}
