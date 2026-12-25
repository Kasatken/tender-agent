import { local } from './storage.js';

const storageKey = 'shortlist';

export const stages = [
  { value: 'study', label: 'Изучаем' },
  { value: 'prepare', label: 'Готовим заявку' },
  { value: 'submitted', label: 'Подана' },
];

const isStage = (value) => stages.some((stage) => stage.value === value);

const restore = () => {
  try {
    const saved = JSON.parse(local.get(storageKey) ?? '{}');
    return new Map(Object.entries(saved).filter(([, stage]) => isStage(stage)));
  } catch {
    return new Map();
  }
};

const stageById = restore();
const listeners = new Set();

export const shortlist = {
  stageOf: (id) => stageById.get(id),
  has: (id) => stageById.has(id),
  size: () => stageById.size,
  ids: () => [...stageById.keys()],
  set: (id, stage) => {
    if (stage === undefined) {
      stageById.delete(id);
    } else {
      stageById.set(id, stage);
    }
    local.set(storageKey, JSON.stringify(Object.fromEntries(stageById)));
    listeners.forEach((listener) => listener());
  },
  subscribe: (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
