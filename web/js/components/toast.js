import { h } from '../core/dom.js';
import { animate, easeIn, springEasing } from '../core/motion.js';
import { icon } from './icons.js';

const container = document.getElementById('toasts');

const lifetimeMs = { info: 3500, success: 4000, error: 6000 };

const iconFor = { success: 'check', error: 'info', info: 'info' };

const raiseAboveDialog = () => {
  const dialog = document.querySelector('dialog[open]');
  const host = dialog ?? document.body;
  if (container.parentElement === host) {
    return;
  }
  host.append(container);
  dialog?.addEventListener('close', () => document.body.append(container), { once: true });
};

const dismiss = async (element) => {
  if (!element.isConnected) {
    return;
  }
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

const actionButton = (element, { label, onClick }) =>
  h(
    'button',
    {
      class: 'toast__action',
      type: 'button',
      onclick: () => {
        onClick();
        dismiss(element);
      },
    },
    label,
  );

export const showToast = (message, kind = 'info', action) => {
  const element = h('div', { class: `toast toast--${kind}` }, icon(iconFor[kind]), message);
  if (action !== undefined) {
    element.append(actionButton(element, action));
  }
  raiseAboveDialog();
  container.append(element);
  animate(
    element,
    [
      { opacity: 0, transform: 'translateY(-16px) scale(0.92)' },
      { opacity: 1, transform: 'none' },
    ],
    { duration: 480, easing: springEasing() },
  );
  const lifetime = action === undefined ? lifetimeMs[kind] : lifetimeMs.error;
  setTimeout(() => dismiss(element), lifetime ?? lifetimeMs.info);
};
