export type LatencySummary = {
  readonly median: number;
  readonly p95: number;
  readonly max: number;
};

const at = (sorted: readonly number[], share: number): number =>
  sorted[Math.min(Math.ceil(sorted.length * share), sorted.length) - 1] ?? 0;

export const summarize = (samples: readonly number[]): LatencySummary => {
  const sorted = [...samples].sort((left, right) => left - right);
  return { median: at(sorted, 0.5), p95: at(sorted, 0.95), max: at(sorted, 1) };
};
