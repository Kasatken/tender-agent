import { h, s } from '../core/dom.js';

const frontPath =
  'M14 58a12 12 0 0 1 12-12h108a12 12 0 0 1 12 12l-5 42a12 12 0 0 1-12 10H31a12 12 0 0 1-12-10z';

const illustration = () =>
  s(
    'svg',
    { class: 'empty-folder', viewBox: '0 0 160 120', 'aria-hidden': 'true' },
    s('path', {
      class: 'empty-folder__back',
      d: 'M18 30a12 12 0 0 1 12-12h30c6 0 9 3 12 8l4 6h54a12 12 0 0 1 12 12v50H18z',
    }),
    s(
      'g',
      { class: 'empty-folder__paper' },
      s('rect', { x: 42, y: 26, width: 76, height: 62, rx: 8 }),
      s('path', { d: 'M54 42h40M54 54h52M54 66h28' }),
    ),
    s('path', { class: 'empty-folder__front', d: frontPath }),
  );

export const createEmptyState = ({ title, text, action }) =>
  h(
    'div',
    { class: 'empty enter' },
    illustration(),
    h('h2', null, title),
    h('p', null, text),
    action,
  );
