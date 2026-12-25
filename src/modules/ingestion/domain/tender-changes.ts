import type { Kopecks } from '../../../kernel/money.ts';
import type { Tender } from './tender.ts';

export type MoneyTerm = 'nmck' | 'application_security' | 'contract_security';

export type TermChange =
  | {
      readonly kind: 'deadline';
      readonly before: Date | undefined;
      readonly after: Date | undefined;
    }
  | {
      readonly kind: MoneyTerm;
      readonly before: Kopecks | undefined;
      readonly after: Kopecks | undefined;
    };

const moneyTerms: readonly (readonly [MoneyTerm, (tender: Tender) => Kopecks | undefined])[] = [
  ['nmck', (tender) => tender.nmck],
  ['application_security', (tender) => tender.applicationSecurity],
  ['contract_security', (tender) => tender.contractSecurity],
];

export const compareTerms = (before: Tender, after: Tender): readonly TermChange[] => {
  const deadlines = {
    before: before.applicationDeadline,
    after: after.applicationDeadline,
  };
  const deadlineMoved = deadlines.before?.getTime() !== deadlines.after?.getTime();
  const money = moneyTerms
    .map(([kind, valueOf]) => ({ kind, before: valueOf(before), after: valueOf(after) }))
    .filter((change) => change.before !== change.after);
  return [...(deadlineMoved ? [{ kind: 'deadline' as const, ...deadlines }] : []), ...money];
};
