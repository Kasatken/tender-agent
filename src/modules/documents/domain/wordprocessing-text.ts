import { PageWriter } from './page-writer.ts';
import { readAttribute, readXml } from './xml-reader.ts';

export type WordprocessingText = {
  readonly pages: readonly string[];
  readonly hasPageBreaks: boolean;
};

type OpenElement = { readonly name: string; readonly isVisible: boolean };

type Reader = {
  readonly writer: PageWriter;
  readonly open: OpenElement[];
  readonly cellsInRow: number[];
  isHiddenRun: boolean;
};

const knownNamespaces: Readonly<Record<string, string>> = {
  'http://schemas.openxmlformats.org/wordprocessingml/2006/main': 'w',
  'http://purl.oclc.org/ooxml/wordprocessingml/main': 'w',
  'http://schemas.openxmlformats.org/officeDocument/2006/math': 'm',
  'http://purl.oclc.org/ooxml/officeDocument/math': 'm',
  'http://schemas.openxmlformats.org/markup-compatibility/2006': 'mc',
};
const namespaceDeclaration = /xmlns(?::([\w.-]+))?\s*=\s*["']([^"']+)["']/g;

const invisibleElements: ReadonlySet<string> = new Set(['w:del', 'w:moveFrom', 'mc:Fallback']);
const noteElements: ReadonlySet<string> = new Set(['w:footnote', 'w:endnote']);
const textElements: ReadonlySet<string> = new Set(['w:t', 'm:t']);
const switchedOff: ReadonlySet<string | undefined> = new Set(['0', 'false', 'off']);

const isInRun = ({ open }: Reader): boolean => open.some((element) => element.name === 'w:r');

const isOn = (attributes: string): boolean => !switchedOff.has(readAttribute(attributes, 'val'));

const onOpen: Readonly<Record<string, (reader: Reader, attributes: string) => void>> = {
  'w:r': (reader) => {
    reader.isHiddenRun = false;
  },
  'w:vanish': (reader, attributes) => {
    reader.isHiddenRun ||= isInRun(reader) && isOn(attributes);
  },
  'w:tab': (reader) => {
    if (isInRun(reader)) {
      reader.writer.write('\t');
    }
  },
  'w:noBreakHyphen': ({ writer }) => writer.write('-'),
  'w:cr': ({ writer }) => writer.endLine(),
  'w:br': ({ writer }, attributes) => {
    if (readAttribute(attributes, 'type') === 'page') {
      writer.breakPage();
    } else {
      writer.endLine();
    }
  },
  'w:lastRenderedPageBreak': ({ writer }) => writer.breakPage(),
  'w:pageBreakBefore': ({ writer }, attributes) => {
    if (isOn(attributes)) {
      writer.breakPage();
    }
  },
  'w:tr': ({ cellsInRow }) => {
    cellsInRow.push(0);
  },
  'w:tc': ({ writer, cellsInRow }) => {
    const cells = cellsInRow.pop() ?? 0;
    cellsInRow.push(cells + 1);
    if (cells > 0) {
      writer.nextCell();
    }
  },
};

const onClose: Readonly<Record<string, (reader: Reader) => void>> = {
  'w:p': ({ writer }) => writer.endLine(),
  'w:tr': ({ writer, cellsInRow }) => {
    cellsInRow.pop();
    writer.endRow();
  },
};

const isInvisibleElement = (name: string, attributes: string): boolean =>
  invisibleElements.has(name) ||
  (noteElements.has(name) && readAttribute(attributes, 'type') !== undefined);

const readPrefixes = (rootAttributes: string): ReadonlyMap<string, string> =>
  new Map(
    [...rootAttributes.matchAll(namespaceDeclaration)].flatMap(([, prefix = '', uri = '']) => {
      const known = knownNamespaces[uri];
      return known === undefined ? [] : [[prefix, known] as const];
    }),
  );

const canonicalName = (name: string, prefixes: ReadonlyMap<string, string>): string => {
  const colon = name.indexOf(':');
  const prefix = prefixes.get(name.slice(0, Math.max(colon, 0)));
  return prefix === undefined ? name : `${prefix}:${name.slice(colon + 1)}`;
};

export const readWordprocessingText = (xml: string): WordprocessingText | undefined => {
  const reader: Reader = { writer: new PageWriter(), open: [], cellsInRow: [], isHiddenRun: false };
  let prefixes: ReadonlyMap<string, string> | undefined;
  for (const token of readXml(xml)) {
    const parent = reader.open.at(-1);
    const isVisible = parent?.isVisible !== false;
    if (token.kind === 'malformed') {
      return undefined;
    }
    if (token.kind === 'text') {
      if (isVisible && !reader.isHiddenRun && textElements.has(parent?.name ?? '')) {
        reader.writer.write(token.text.replaceAll('\n', ' '));
      }
      continue;
    }
    if (token.kind === 'open') {
      prefixes ??= readPrefixes(token.attributes);
      const name = canonicalName(token.name, prefixes);
      const element = { name, isVisible: isVisible && !isInvisibleElement(name, token.attributes) };
      if (element.isVisible) {
        onOpen[name]?.(reader, token.attributes);
      }
      if (!token.isEmpty) {
        reader.open.push(element);
      } else if (element.isVisible) {
        onClose[name]?.(reader);
      }
      continue;
    }
    if (parent === undefined || parent.name !== canonicalName(token.name, prefixes ?? new Map())) {
      return undefined;
    }
    reader.open.pop();
    if (parent.isVisible) {
      onClose[parent.name]?.(reader);
    }
  }
  return reader.open.length > 0 || prefixes === undefined
    ? undefined
    : { pages: reader.writer.pages(), hasPageBreaks: reader.writer.hasPageBreaks };
};
