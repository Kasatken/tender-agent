import { nextFrame } from '../core/motion.js';

const placeIndicator = (indicator, target, prefix) => {
  indicator.style.setProperty(`--${prefix}-x`, `${target.offsetLeft}px`);
  indicator.style.setProperty(`--${prefix}-y`, `${target.offsetTop}px`);
  indicator.style.setProperty(`--${prefix}-width`, `${target.offsetWidth}px`);
  indicator.style.setProperty(`--${prefix}-height`, `${target.offsetHeight}px`);
};

export const createSlidingIndicator = ({ indicator, container, findActive, prefix }) => {
  const update = () => {
    const active = findActive();
    indicator.hidden = active === null || active === undefined;
    if (!indicator.hidden) {
      placeIndicator(indicator, active, prefix);
    }
  };

  const observer = new ResizeObserver(update);
  observer.observe(container);

  nextFrame().then(() => {
    update();
    indicator.dataset.animated = '';
  });

  return { update, disconnect: () => observer.disconnect() };
};
