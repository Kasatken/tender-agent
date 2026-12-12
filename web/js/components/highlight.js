import { h } from '../core/dom.js';

const fold = (text) => text.toLowerCase().replaceAll('ё', 'е');

export const highlightMatch = (text, query) => {
  const needle = fold(query.trim());
  const start = needle === '' ? -1 : fold(text).indexOf(needle);
  if (start === -1) {
    return [text];
  }
  const end = start + needle.length;
  return [
    text.slice(0, start),
    h('mark', { class: 'marker' }, text.slice(start, end)),
    text.slice(end),
  ];
};
