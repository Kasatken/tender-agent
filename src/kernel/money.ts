import type { Result } from './result.ts';
import { err, ok } from './result.ts';

export type Kopecks = number & { readonly brand: 'Kopecks' };

export type MoneyError =
  | { readonly kind: 'money.not_safe_integer'; readonly input: number }
  | { readonly kind: 'money.negative'; readonly input: number }
  | { readonly kind: 'money.malformed_decimal'; readonly input: string };

const decimalRubles = /^(\d+)(?:[.,](\d{1,2}))?$/;

export const kopecks = (value: number): Result<Kopecks, MoneyError> => {
  if (!Number.isSafeInteger(value)) {
    return err({ kind: 'money.not_safe_integer', input: value });
  }
  if (value < 0) {
    return err({ kind: 'money.negative', input: value });
  }
  return ok(value as Kopecks);
};

export const parseRubles = (input: string): Result<Kopecks, MoneyError> => {
  const match = decimalRubles.exec(input.trim());
  if (match === null) {
    return err({ kind: 'money.malformed_decimal', input });
  }
  const whole = match[1] ?? '0';
  const fraction = (match[2] ?? '').padEnd(2, '0');
  return kopecks(Number(whole) * 100 + Number(fraction));
};

const groupThousands = (digits: string): string => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

export const formatRubles = (amount: Kopecks): string => {
  const whole = Math.trunc(amount / 100);
  const fraction = String(amount % 100).padStart(2, '0');
  return `${groupThousands(String(whole))},${fraction} ₽`;
};
