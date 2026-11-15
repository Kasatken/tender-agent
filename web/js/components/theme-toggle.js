import { mount } from '../core/dom.js';
import { viewTransition } from '../core/motion.js';
import { local } from '../core/storage.js';
import { icon } from './icons.js';

const revealDurationMs = 650;

const currentTheme = () => document.documentElement.dataset.theme ?? 'dark';

const applyTheme = (theme) => {
  document.documentElement.dataset.theme = theme;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', theme === 'light' ? '#eef1f7' : '#0f1626');
  local.set('theme', theme);
  for (const toggle of document.querySelectorAll('[data-theme-toggle]')) {
    renderToggle(toggle);
  }
};

const renderToggle = (toggle) => {
  const nextLabel = currentTheme() === 'dark' ? 'Светлая тема' : 'Тёмная тема';
  toggle.setAttribute('aria-label', `Включить: ${nextLabel.toLowerCase()}`);
  mount(
    toggle,
    mountIcons(),
    Object.assign(document.createElement('span'), {
      className: 'theme-toggle__label',
      textContent: nextLabel,
    }),
  );
};

const mountIcons = () => {
  const box = document.createElement('span');
  box.className = 'theme-toggle__icons';
  box.append(
    icon('moon', { className: 'theme-toggle__moon' }),
    icon('sun', { className: 'theme-toggle__sun' }),
  );
  return box;
};

const revealFrom = (button, transition) => {
  const bounds = button.getBoundingClientRect();
  const x = bounds.left + bounds.width / 2;
  const y = bounds.top + bounds.height / 2;
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  transition.ready.then(() => {
    document.documentElement.animate(
      {
        clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`],
      },
      {
        duration: revealDurationMs,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        pseudoElement: '::view-transition-new(root)',
      },
    );
  });
};

const toggleTheme = (button) => {
  const next = currentTheme() === 'dark' ? 'light' : 'dark';
  const transition = viewTransition(() => applyTheme(next), { className: 'vt-theme' });
  if (transition.animated) {
    revealFrom(button, transition);
  }
};

export const installThemeToggles = () => {
  for (const toggle of document.querySelectorAll('[data-theme-toggle]')) {
    renderToggle(toggle);
    toggle.addEventListener('click', () => toggleTheme(toggle));
  }
};
