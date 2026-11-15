import { animate, easeOut, prefersReducedMotion } from '../core/motion.js';

const growDurationMs = 420;
const fadeDurationMs = 320;

const createWave = (host, event) => {
  const bounds = host.getBoundingClientRect();
  const size = Math.hypot(bounds.width, bounds.height) * 2;
  const wave = document.createElement('span');
  wave.className = 'ripple';
  wave.style.setProperty('width', `${size}px`);
  wave.style.setProperty('height', `${size}px`);
  wave.style.setProperty('left', `${event.clientX - bounds.left - size / 2}px`);
  wave.style.setProperty('top', `${event.clientY - bounds.top - size / 2}px`);
  host.append(wave);
  return wave;
};

const startRipple = (event) => {
  const host = event.target.closest?.('[data-ripple]');
  if (host === null || host === undefined || event.button !== 0 || prefersReducedMotion()) {
    return;
  }
  const wave = createWave(host, event);
  const grown = animate(wave, [{ transform: 'scale(0)' }, { transform: 'scale(1)' }], {
    duration: growDurationMs,
    easing: easeOut,
  });
  const release = async () => {
    window.removeEventListener('pointerup', release);
    window.removeEventListener('pointercancel', release);
    await grown;
    await animate(wave, [{ opacity: 0.16 }, { opacity: 0 }], {
      duration: fadeDurationMs,
      easing: easeOut,
    });
    wave.remove();
  };
  window.addEventListener('pointerup', release);
  window.addEventListener('pointercancel', release);
};

export const installRipple = () => {
  document.addEventListener('pointerdown', startRipple, { passive: true });
};
