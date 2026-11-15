import { h } from '../core/dom.js';
import { animate, easeIn, springEasing } from '../core/motion.js';
import { icon } from './icons.js';

const container = document.getElementById('toasts');

const lifetimeMs = { info: 3500, success: 4000, error: 6000 };

const iconFor = { success: 'check', error: 'info', info: 'info' };

const dismiss = async (element) => {
  await animate(
    element,
    [
      { opacity: 1, transform: 'none' },
      { opacity: 0, transform: 'translateY(-12px) scale(0.96)' },
    ],
    { duration: 200, easing: easeIn },
  );
  element.remove();
};

export const showToast = (message, kind = 'info') => {
  const element = h('div', { class: `toast toast--${kind}` }, icon(iconFor[kind]), message);
  container.append(element);
  animate(
    element,
    [
      { opacity: 0, transform: 'translateY(-16px) scale(0.92)' },
      { opacity: 1, transform: 'none' },
    ],
    { duration: 480, easing: springEasing() },
  );
  setTimeout(() => dismiss(element), lifetimeMs[kind] ?? lifetimeMs.info);
};
