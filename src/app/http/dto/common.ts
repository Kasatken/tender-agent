export const hoursUntil = (moment: Date | undefined, now: Date): number | null => {
  if (moment === undefined) {
    return null;
  }
  return Math.floor((moment.getTime() - now.getTime()) / 3_600_000);
};

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
