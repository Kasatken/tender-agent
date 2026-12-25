import { h } from '../core/dom.js';

const place = ({ documentName, page, isPageApproximate }) =>
  `${documentName}, ${isPageApproximate ? 'примерно ' : ''}стр. ${page}`;

export const createCitation = (citation) =>
  h(
    'figure',
    { class: 'quote' },
    h('blockquote', null, h('span', { class: 'quote__text' }, `«${citation.quote}»`)),
    h('cite', null, place(citation)),
  );
