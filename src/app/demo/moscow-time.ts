const hourMs = 3_600_000;
const moscowOffsetMs = 3 * hourMs;

export const dayMs = 24 * hourMs;

export type MoscowParts = {
  readonly date: string;
  readonly time: string;
  readonly iso: string;
};

const twoDigits = (value: number): string => String(value).padStart(2, '0');

export const moscowDay = (now: Date, daysFromToday: number, hour: number): Date => {
  const moscowNow = new Date(now.getTime() + moscowOffsetMs);
  const moscowMidnightUtc = Date.UTC(
    moscowNow.getUTCFullYear(),
    moscowNow.getUTCMonth(),
    moscowNow.getUTCDate() + daysFromToday,
    hour,
  );
  return new Date(moscowMidnightUtc - moscowOffsetMs);
};

export const moscowParts = (moment: Date): MoscowParts => {
  const shifted = new Date(moment.getTime() + moscowOffsetMs);
  const year = shifted.getUTCFullYear();
  const month = twoDigits(shifted.getUTCMonth() + 1);
  const day = twoDigits(shifted.getUTCDate());
  const time = `${twoDigits(shifted.getUTCHours())}:${twoDigits(shifted.getUTCMinutes())}`;
  return {
    date: `${day}.${month}.${year}`,
    time,
    iso: `${year}-${month}-${day}T${time}:00+03:00`,
  };
};

export const formatDocumentRubles = (amount: number): string => {
  const withComma = amount.toFixed(2).replace('.', ',');
  return withComma.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
};
