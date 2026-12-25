import type { TenderSpec } from './tender-specs.ts';

export type DemoEdition = {
  readonly spec: TenderSpec;
  readonly version: number;
  readonly documentId: string;
};

const withoutLicenses = ({ analysis }: TenderSpec): TenderSpec['analysis'] =>
  analysis === undefined
    ? undefined
    : {
        ...analysis,
        requirements: analysis.requirements.filter(({ category }) => category !== 'license'),
      };

const withExperience = ({ analysis }: TenderSpec): TenderSpec['analysis'] =>
  analysis === undefined
    ? undefined
    : {
        ...analysis,
        requirements: [
          ...analysis.requirements,
          {
            category: 'experience',
            statement: 'Не менее двух исполненных контрактов на поставку компьютеров',
            text: 'Участник должен иметь не менее 2 (двух) исполненных контрактов на поставку компьютерной техники.',
          },
        ],
      };

const previousEditions: Readonly<Record<string, (current: TenderSpec) => TenderSpec>> = {
  '32615498765': (current) => ({
    ...current,
    nmckRubles: 11_900_000,
    publishedDaysAgo: 2,
    deadlineInDays: 1,
    analysis: withoutLicenses(current),
  }),
  '0373100012326000117': (current) => ({
    ...current,
    nmckRubles: 5_100_000,
    publishedDaysAgo: 6,
    analysis: withExperience(current),
  }),
};

export const editionsOf = (spec: TenderSpec): readonly DemoEdition[] => {
  const documentId = `${spec.registryNumber}-notice`;
  const previous = previousEditions[spec.registryNumber];
  return previous === undefined
    ? [{ spec, version: 1, documentId }]
    : [
        { spec: previous(spec), version: 1, documentId: `${documentId}-1` },
        { spec, version: 2, documentId },
      ];
};
