export type XmlToken =
  | {
      readonly kind: 'open';
      readonly name: string;
      readonly attributes: string;
      readonly isEmpty: boolean;
    }
  | { readonly kind: 'close'; readonly name: string }
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'malformed' };

const text = /[^<]+/y;
const tag = /<(\/?)([^\s/>"'=<!?]+)((?:[^"'<>]|"[^"]*"|'[^']*')*)>/y;
const cdata = /<!\[CDATA\[([\s\S]*?)\]\]>/y;
const invisible = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>/y;
const entity = /&(?:#(\d{1,7})|#x([\da-fA-F]{1,6})|(amp|lt|gt|quot|apos));/g;

const namedEntities: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

const fromCodePoint = (code: number): string =>
  code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : '';

const decodeEntities = (raw: string): string =>
  raw.replace(entity, (_, decimal?: string, hex?: string, name?: string) => {
    if (name !== undefined) {
      return namedEntities[name] ?? '';
    }
    return fromCodePoint(decimal === undefined ? Number(`0x${hex}`) : Number(decimal));
  });

export function* readXml(source: string): Generator<XmlToken> {
  let position = 0;
  const take = (pattern: RegExp): RegExpExecArray | null => {
    pattern.lastIndex = position;
    const found = pattern.exec(source);
    position += found?.[0].length ?? 0;
    return found;
  };
  while (position < source.length) {
    const plain = take(text);
    if (plain !== null) {
      yield { kind: 'text', text: decodeEntities(plain[0]) };
      continue;
    }
    const element = take(tag);
    if (element !== null) {
      const [, slash, name = '', attributes = ''] = element;
      yield slash === '/'
        ? { kind: 'close', name }
        : { kind: 'open', name, attributes, isEmpty: attributes.endsWith('/') };
      continue;
    }
    const literal = take(cdata);
    if (literal !== null) {
      yield { kind: 'text', text: literal[1] ?? '' };
    } else if (take(invisible) === null) {
      yield { kind: 'malformed' };
      return;
    }
  }
}

export const readAttribute = (attributes: string, localName: string): string | undefined => {
  const pattern = new RegExp(`(?:^|\\s)(?:[\\w.-]+:)?${localName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`);
  const found = pattern.exec(attributes);
  return found === null ? undefined : decodeEntities(found[1] ?? found[2] ?? '');
};
