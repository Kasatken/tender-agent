import { posix } from 'node:path';

export type ImportStatement = { readonly specifier: string; readonly typeOnly: boolean };

export type Location =
  | { readonly layer: 'kernel' }
  | { readonly layer: 'platform' }
  | { readonly layer: 'scripts' }
  | { readonly layer: 'app' }
  | { readonly layer: 'module-index'; readonly module: string }
  | { readonly layer: 'domain' | 'application' | 'adapters'; readonly module: string }
  | { readonly layer: 'unplaced' };

export type Violation = {
  readonly from: string;
  readonly specifier: string;
  readonly rule: string;
};

const staticImport =
  /(?:^|[\s;{}])(?:import|export)\s+(type\s+)?(?:[^'"`;]*?\s+from\s+)?['"]([^'"\n]+)['"]/g;
const dynamicImport = /\bimport\(\s*['"]([^'"\n]+)['"]\s*\)/g;
const testModules = new Set(['node:test', 'node:assert/strict']);
const moduleLayers = new Set(['domain', 'application', 'adapters']);
const layersWithExternals = new Set(['adapters', 'scripts', 'app', 'platform']);

export const extractImports = (source: string): readonly ImportStatement[] => [
  ...[...source.matchAll(staticImport)].map((match) => ({
    specifier: match[2] ?? '',
    typeOnly: match[1] !== undefined,
  })),
  ...[...source.matchAll(dynamicImport)].map((match) => ({
    specifier: match[1] ?? '',
    typeOnly: false,
  })),
];

export const locate = (path: string): Location => {
  const parts = path.split('/');
  if (parts[0] === 'scripts') {
    return { layer: 'scripts' };
  }
  if (parts[0] === 'src' && parts[1] === 'kernel') {
    return { layer: 'kernel' };
  }
  if (parts[0] === 'src' && parts[1] === 'platform') {
    return { layer: 'platform' };
  }
  if (parts[0] === 'src' && parts[1] === 'app' && parts.length > 2) {
    return { layer: 'app' };
  }
  if (parts[0] !== 'src' || parts[1] !== 'modules' || parts[2] === undefined) {
    return { layer: 'unplaced' };
  }
  const module = parts[2];
  if (parts.length === 4 && parts[3] === 'index.ts') {
    return { layer: 'module-index', module };
  }
  const layer = parts[3] ?? '';
  return moduleLayers.has(layer)
    ? { layer: layer as 'domain' | 'application' | 'adapters', module }
    : { layer: 'unplaced' };
};

const isRelative = (specifier: string): boolean =>
  specifier.startsWith('./') || specifier.startsWith('../');

const isTestFile = (path: string): boolean => path.endsWith('.test.ts');

const resolveImport = (fromPath: string, specifier: string): string =>
  posix.normalize(posix.join(posix.dirname(fromPath), specifier));

const externalRule = (from: string, specifier: string): string | undefined => {
  const location = locate(from);
  if (layersWithExternals.has(location.layer)) {
    return undefined;
  }
  if (isTestFile(from) && testModules.has(specifier)) {
    return undefined;
  }
  return `${location.layer} must not import external module`;
};

const sameModuleRule = (
  fromLayer: Location['layer'],
  targetLayer: Location['layer'],
): string | undefined => {
  if (fromLayer === 'domain' && targetLayer !== 'domain') {
    return 'domain may import only its own domain and kernel';
  }
  if (fromLayer === 'application' && targetLayer !== 'domain' && targetLayer !== 'application') {
    return 'application must not import adapters or its module index';
  }
  return undefined;
};

const crossModuleRule = (
  from: Location,
  target: Location,
  typeOnly: boolean,
): string | undefined => {
  if (target.layer !== 'module-index') {
    return 'other modules are reachable only through their index.ts';
  }
  if (from.layer === 'domain' && !typeOnly) {
    return 'domain may import other modules only with import type';
  }
  return undefined;
};

const moduleOf = (location: Location): string | undefined =>
  'module' in location ? location.module : undefined;

const internalRule = (
  fromPath: string,
  targetPath: string,
  typeOnly: boolean,
): string | undefined => {
  const from = locate(fromPath);
  const target = locate(targetPath);
  if (from.layer === 'scripts') {
    return target.layer === 'scripts' ? undefined : 'scripts must not import application code';
  }
  if (target.layer === 'unplaced' || target.layer === 'scripts') {
    return 'target is outside the allowed source layout';
  }
  if (target.layer === 'app') {
    return from.layer === 'app' ? undefined : 'only the app layer may import app';
  }
  if (target.layer === 'kernel') {
    return undefined;
  }
  if (target.layer === 'platform') {
    return from.layer === 'platform' || from.layer === 'adapters' || from.layer === 'app'
      ? undefined
      : 'only adapters and app may import platform';
  }
  if (from.layer === 'app') {
    return target.layer === 'module-index' || target.layer === 'adapters'
      ? undefined
      : 'app reaches modules only through index.ts or adapters';
  }
  if (from.layer === 'kernel' || from.layer === 'platform' || from.layer === 'unplaced') {
    return `${from.layer} must not import modules`;
  }
  return moduleOf(from) === moduleOf(target)
    ? sameModuleRule(from.layer, target.layer)
    : crossModuleRule(from, target, typeOnly);
};

const extensionRule = (specifier: string): string | undefined =>
  specifier.endsWith('.ts') ? undefined : 'relative imports must name the .ts file explicitly';

export const checkImport = (
  fromPath: string,
  statement: ImportStatement,
  exists: (path: string) => boolean,
): Violation | undefined => {
  const violation = (rule: string): Violation => ({
    from: fromPath,
    specifier: statement.specifier,
    rule,
  });
  if (!isRelative(statement.specifier)) {
    const rule = externalRule(fromPath, statement.specifier);
    return rule === undefined ? undefined : violation(rule);
  }
  const targetPath = resolveImport(fromPath, statement.specifier);
  const rule =
    extensionRule(statement.specifier) ??
    (exists(targetPath) ? undefined : 'target file does not exist') ??
    internalRule(fromPath, targetPath, statement.typeOnly);
  return rule === undefined ? undefined : violation(rule);
};

export const checkFile = (
  path: string,
  content: string,
  exists: (path: string) => boolean,
): readonly Violation[] => {
  const ownViolation: readonly Violation[] =
    locate(path).layer === 'unplaced'
      ? [{ from: path, specifier: '', rule: 'file is outside the allowed source layout' }]
      : [];
  const importViolations = extractImports(content)
    .map((statement) => checkImport(path, statement, exists))
    .filter((violation): violation is Violation => violation !== undefined);
  return [...ownViolation, ...importViolations];
};

export type ModuleGraph = ReadonlyMap<string, ReadonlySet<string>>;

export const moduleGraph = (
  files: readonly { readonly path: string; readonly content: string }[],
): ModuleGraph => {
  const graph = new Map<string, Set<string>>();
  for (const { path, content } of files) {
    const from = moduleOf(locate(path));
    if (from === undefined || isTestFile(path)) {
      continue;
    }
    const dependencies = graph.get(from) ?? new Set<string>();
    for (const { specifier } of extractImports(content).filter((item) =>
      isRelative(item.specifier),
    )) {
      const target = moduleOf(locate(resolveImport(path, specifier)));
      if (target !== undefined && target !== from) {
        dependencies.add(target);
      }
    }
    graph.set(from, dependencies);
  }
  return graph;
};

export const findModuleCycle = (graph: ModuleGraph): readonly string[] | undefined => {
  const finished = new Set<string>();
  const visit = (module: string, trail: readonly string[]): readonly string[] | undefined => {
    if (trail.includes(module)) {
      return [...trail.slice(trail.indexOf(module)), module];
    }
    if (finished.has(module)) {
      return undefined;
    }
    for (const dependency of graph.get(module) ?? []) {
      const cycle = visit(dependency, [...trail, module]);
      if (cycle !== undefined) {
        return cycle;
      }
    }
    finished.add(module);
    return undefined;
  };
  for (const module of graph.keys()) {
    const cycle = visit(module, []);
    if (cycle !== undefined) {
      return cycle;
    }
  }
  return undefined;
};
