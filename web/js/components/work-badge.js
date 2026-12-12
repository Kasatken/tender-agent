import { animate, springEasing } from '../core/motion.js';
import { shortlist } from '../core/shortlist.js';

const popDurationMs = 420;

export const installWorkBadge = () => {
  const badge = document.querySelector('[data-work-badge]');
  const render = () => {
    const count = shortlist.size();
    badge.hidden = count === 0;
    badge.textContent = String(count);
  };
  render();
  shortlist.subscribe(() => {
    render();
    animate(badge, [{ transform: 'scale(0.4)' }, { transform: 'none' }], {
      duration: popDurationMs,
      easing: springEasing(),
      fill: 'none',
    });
  });
};
