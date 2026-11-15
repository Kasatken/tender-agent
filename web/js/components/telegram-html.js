import { h } from '../core/dom.js';

const formattingTags = new Set(['b', 'strong', 'i', 'em', 'u', 's', 'code', 'pre']);

const isSafeLink = (href) => /^https?:\/\//i.test(href ?? '');

const convertNode = (node) => {
  if (node.nodeType === Node.TEXT_NODE) {
    return document.createTextNode(node.textContent ?? '');
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return null;
  }
  const tag = node.tagName.toLowerCase();
  const children = [...node.childNodes].map(convertNode);
  if (formattingTags.has(tag)) {
    return h(tag, null, children);
  }
  if (tag === 'a' && isSafeLink(node.getAttribute('href'))) {
    return h(
      'a',
      { href: node.getAttribute('href'), target: '_blank', rel: 'noopener noreferrer' },
      children,
    );
  }
  return children;
};

export const renderTelegramHtml = (html) => {
  const parsed = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  return [...parsed.body.childNodes].map(convertNode);
};
