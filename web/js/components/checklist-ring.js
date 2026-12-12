import { h, s } from '../core/dom.js';
import { nextFrame } from '../core/motion.js';
import { icon } from './icons.js';

const radius = 24;
const circumference = 2 * Math.PI * radius;
const gap = 8;
const maxSegments = 10;

const segmentArc = (index, count, filled) => {
  const step = circumference / count;
  const length = count === 1 ? circumference : step - gap;
  return s('circle', {
    class: filled ? 'ring__segment ring__segment--filled' : 'ring__segment',
    cx: 28,
    cy: 28,
    r: radius,
    fill: 'none',
    'stroke-width': 5,
    'stroke-linecap': 'round',
    'stroke-dasharray': `${length} ${circumference}`,
    'stroke-dashoffset': `${-(index * step + gap / 2)}`,
    style: { '--index': String(index) },
  });
};

const segments = ({ covered, total }) => {
  const count = Math.min(Math.max(total, 1), maxSegments);
  const filled = total === 0 ? 0 : Math.floor((covered / total) * count);
  return Array.from({ length: count }, (_, index) => segmentArc(index, count, index < filled));
};

const centerOf = (state, { covered, total }) => {
  switch (state) {
    case 'ineligible':
      return icon('cross');
    case 'not_analyzed':
      return icon('sparkles');
    case 'ready':
      return icon('check', { className: 'ring__check' });
    case 'manual':
      return covered === total ? icon('eye') : `${covered}/${total}`;
    default:
      return `${covered}/${total}`;
  }
};

const describe = (state, { covered, total, unconfirmed }) => {
  if (state === 'ineligible') {
    return 'Закупка не подходит';
  }
  if (state === 'not_analyzed') {
    return 'Документация ещё не разобрана';
  }
  const progress = `Закрыто пунктов чек-листа: ${covered} из ${total}`;
  return unconfirmed > 0 ? `${progress}, не подтверждено: ${unconfirmed}` : progress;
};

export const createChecklistRing = (state, readiness) => {
  const element = h(
    'div',
    { class: 'ring', role: 'img', 'aria-label': describe(state, readiness) },
    s(
      'svg',
      { class: 'ring__arcs', viewBox: '0 0 56 56', 'aria-hidden': 'true' },
      segments(readiness),
    ),
    h('span', { class: 'ring__label', 'aria-hidden': 'true' }, centerOf(state, readiness)),
  );
  nextFrame().then(() => element.toggleAttribute('data-drawn', true));
  return element;
};
