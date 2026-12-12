import { h } from '../core/dom.js';
import { animate, easeOut, prefersReducedMotion, springEasing } from '../core/motion.js';
import { icon } from './icons.js';

const flightMs = 620;
const riseEasing = 'cubic-bezier(0.3, -0.5, 0.7, 1)';

const centerOf = (element) => {
  const bounds = element.getBoundingClientRect();
  return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
};

const isCoveredBySheet = (dialog) =>
  dialog !== null && window.matchMedia('(max-width: 860px)').matches;

export const bumpWorkLink = () => {
  const target = document.querySelector('[data-route="work"] .icon');
  animate(
    target,
    [{ transform: 'scale(1)' }, { transform: 'scale(1.4) rotate(-8deg)' }, { transform: 'none' }],
    { duration: 480, easing: springEasing(), fill: 'none' },
  );
};

export const flyToWork = async (source) => {
  const dialog = document.querySelector('dialog[open]');
  if (prefersReducedMotion() || isCoveredBySheet(dialog)) {
    return;
  }
  const from = centerOf(source);
  const to = centerOf(document.querySelector('[data-route="work"] .icon'));
  const folder = h('span', { class: 'flyer__folder' }, icon('folder'));
  const flyer = h(
    'span',
    { class: 'flyer', 'aria-hidden': 'true', style: { left: `${from.x}px`, top: `${from.y}px` } },
    folder,
  );
  (dialog ?? document.body).append(flyer);
  await Promise.all([
    animate(flyer, [{ transform: 'none' }, { transform: `translateX(${to.x - from.x}px)` }], {
      duration: flightMs,
      easing: easeOut,
    }),
    animate(
      folder,
      [
        { transform: 'translateY(0) scale(1)' },
        { transform: `translateY(${to.y - from.y}px) scale(0.5) rotate(-14deg)` },
      ],
      { duration: flightMs, easing: riseEasing },
    ),
  ]);
  flyer.remove();
  bumpWorkLink();
};
