const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

export const prefersReducedMotion = () => reducedMotionQuery.matches;

const supportsViewTransitions = () => typeof document.startViewTransition === 'function';

export const cssVariable = (name) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export const springEasing = () => cssVariable('--spring') || 'cubic-bezier(0.34, 1.36, 0.64, 1)';

export const easeOut = 'cubic-bezier(0.22, 1, 0.36, 1)';
export const easeIn = 'cubic-bezier(0.55, 0, 1, 0.45)';

export const nextFrame = () =>
  new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

export const animate = (element, keyframes, options) => {
  const duration = prefersReducedMotion() ? 1 : options.duration;
  const animation = element.animate(keyframes, { fill: 'both', ...options, duration });
  return animation.finished.catch(() => undefined);
};

const ignore = () => undefined;

export const viewTransition = (update, { className } = {}) => {
  if (!supportsViewTransitions() || prefersReducedMotion()) {
    const done = Promise.resolve().then(update);
    return { animated: false, ready: done, finished: done, updateCallbackDone: done };
  }
  const root = document.documentElement;
  if (className !== undefined) {
    root.classList.add(className);
  }
  const transition = document.startViewTransition(update);
  const finished = transition.finished.catch(ignore).finally(() => {
    if (className !== undefined) {
      root.classList.remove(className);
    }
  });
  return {
    animated: true,
    ready: transition.ready.catch(ignore),
    finished,
    updateCallbackDone: transition.updateCallbackDone.catch(ignore),
  };
};

const easeOutCubic = (progress) => 1 - (1 - progress) ** 3;

export const countUp = (element, target, { format = String, duration = 900 } = {}) => {
  if (prefersReducedMotion()) {
    element.textContent = format(target);
    return;
  }
  const startedAt = performance.now();
  const step = (now) => {
    const progress = Math.min((now - startedAt) / duration, 1);
    element.textContent = format(Math.round(target * easeOutCubic(progress)));
    if (progress < 1) {
      requestAnimationFrame(step);
    }
  };
  requestAnimationFrame(step);
};
