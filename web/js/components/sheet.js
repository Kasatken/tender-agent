import { animate, easeIn, easeOut, prefersReducedMotion, springEasing } from '../core/motion.js';

const openDurationMs = 520;
const closeDurationMs = 240;
const settleDurationMs = 380;
const closeDistanceRatio = 0.28;
const closeVelocityPxPerMs = 0.6;

const isBottomSheet = () => window.matchMedia('(max-width: 860px)').matches;

const offscreenTransform = () => (isBottomSheet() ? 'translateY(100%)' : 'translateX(100%)');

const dragTransform = (distance) =>
  isBottomSheet() ? `translateY(${distance}px)` : `translateX(${distance}px)`;

export const createSheet = ({ dialog, onClosed }) => {
  const panel = dialog.querySelector('[data-sheet-panel]');
  const scrim = dialog.querySelector('[data-sheet-scrim]');
  let closing = false;

  const open = () => {
    if (dialog.open) {
      return;
    }
    closing = false;
    dialog.showModal();
    animate(panel, [{ transform: offscreenTransform() }, { transform: 'none' }], {
      duration: openDurationMs,
      easing: springEasing(),
      fill: 'none',
    });
    animate(scrim, [{ opacity: 0 }, { opacity: 1 }], {
      duration: 300,
      easing: easeOut,
      fill: 'none',
    });
  };

  const close = async (fromTransform = 'none', fromOpacity = 1) => {
    if (!dialog.open || closing) {
      return;
    }
    closing = true;
    await Promise.all([
      animate(panel, [{ transform: fromTransform }, { transform: offscreenTransform() }], {
        duration: closeDurationMs,
        easing: easeIn,
      }),
      animate(scrim, [{ opacity: fromOpacity }, { opacity: 0 }], {
        duration: closeDurationMs,
        easing: easeIn,
      }),
    ]);
    dialog.close();
    panel.getAnimations().forEach((animation) => animation.cancel());
    scrim.getAnimations().forEach((animation) => animation.cancel());
    closing = false;
    onClosed();
  };

  const settleBack = (fromTransform, fromOpacity) => {
    animate(panel, [{ transform: fromTransform }, { transform: 'none' }], {
      duration: settleDurationMs,
      easing: springEasing(),
      fill: 'none',
    });
    animate(scrim, [{ opacity: fromOpacity }, { opacity: 1 }], {
      duration: settleDurationMs,
      easing: easeOut,
      fill: 'none',
    });
  };

  const startDrag = (event) => {
    if (event.button !== 0 || event.target.closest('button, a') !== null) {
      return;
    }
    const vertical = isBottomSheet();
    const size = vertical ? panel.offsetHeight : panel.offsetWidth;
    const origin = vertical ? event.clientY : event.clientX;
    let distance = 0;
    let lastPoint = { position: origin, time: event.timeStamp };
    let velocity = 0;
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    panel.getAnimations().forEach((animation) => animation.finish());

    const move = (moveEvent) => {
      const position = vertical ? moveEvent.clientY : moveEvent.clientX;
      distance = Math.max(position - origin, 0);
      const elapsed = Math.max(moveEvent.timeStamp - lastPoint.time, 1);
      velocity = (position - lastPoint.position) / elapsed;
      lastPoint = { position, time: moveEvent.timeStamp };
      panel.style.setProperty('transform', dragTransform(distance));
      scrim.style.setProperty('opacity', String(1 - distance / size));
    };

    const release = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', release);
      handle.removeEventListener('pointercancel', release);
      const fromTransform = dragTransform(distance);
      const fromOpacity = 1 - distance / size;
      panel.style.removeProperty('transform');
      scrim.style.removeProperty('opacity');
      const shouldClose = distance > size * closeDistanceRatio || velocity > closeVelocityPxPerMs;
      if (shouldClose) {
        close(fromTransform, fromOpacity);
      } else if (distance > 0) {
        settleBack(fromTransform, fromOpacity);
      }
    };

    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', release);
    handle.addEventListener('pointercancel', release);
  };

  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    close();
  });
  scrim.addEventListener('click', () => close());

  const enableDrag = (handle) => {
    if (!prefersReducedMotion()) {
      handle.addEventListener('pointerdown', startDrag);
    }
  };

  return {
    open,
    close: () => close(),
    enableDrag,
    isOpen: () => dialog.open,
    scrollToTop: () => panel.scrollTo({ top: 0 }),
  };
};
