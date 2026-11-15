import { h, s } from '../core/dom.js';
import { nextFrame } from '../core/motion.js';
import { percent } from '../core/format.js';

const radius = 24;
const circumference = 2 * Math.PI * radius;

export const createScoreRing = (score) => {
  const value = s('circle', {
    class: 'ring__value',
    cx: 28,
    cy: 28,
    r: radius,
    fill: 'none',
    'stroke-width': 5,
    'stroke-linecap': 'round',
    'stroke-dasharray': `${circumference}`,
    'stroke-dashoffset': `${circumference}`,
  });
  const track = s('circle', {
    class: 'ring__track',
    cx: 28,
    cy: 28,
    r: radius,
    fill: 'none',
    'stroke-width': 5,
  });

  nextFrame().then(() => {
    value.setAttribute('stroke-dashoffset', `${circumference * (1 - score)}`);
  });

  return h(
    'div',
    { class: 'ring', role: 'img', 'aria-label': `Совпадение с профилем ${percent(score)}` },
    s('svg', { viewBox: '0 0 56 56', 'aria-hidden': 'true' }, track, value),
    h('span', { class: 'ring__label', 'aria-hidden': 'true' }, percent(score)),
  );
};
