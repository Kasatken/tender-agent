import { setImmediate as nextTurn } from 'node:timers/promises';

export type Pacer = { readonly isDue: () => boolean; readonly pause: () => Promise<void> };

const defaultSliceMs = 8;

export const createPacer = (
  sliceMs = defaultSliceMs,
  clock: () => number = () => performance.now(),
): Pacer => {
  let sliceStartedAt = clock();
  return {
    isDue: () => clock() - sliceStartedAt >= sliceMs,
    pause: async () => {
      await nextTurn();
      sliceStartedAt = clock();
    },
  };
};
