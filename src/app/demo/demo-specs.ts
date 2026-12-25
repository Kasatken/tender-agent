import type { TenderSpec } from './tender-specs.ts';
import { demoTenderSpecs } from './tender-specs.ts';

const regions = ['77', '50', '78', '16', '23', '47', '52', '54', '66'];

const pick = <T>(items: readonly T[], index: number): T => {
  const item = items[index % items.length];
  if (item === undefined) {
    throw new Error('Cannot pick from an empty list');
  }
  return item;
};

const registryNumber = (base: TenderSpec, index: number): string =>
  base.law === '44-FZ'
    ? `0999${String(index).padStart(15, '0')}`
    : `399${String(index).padStart(8, '0')}`;

const variation = (index: number): TenderSpec => {
  const base = pick(demoTenderSpecs, index);
  const region = pick(regions, index * 7);
  return {
    ...base,
    registryNumber: registryNumber(base, index),
    title: `${base.title}, лот ${index + 2}`,
    customer: { ...base.customer, region },
    deliveryRegions: [region],
    nmckRubles: Math.round(base.nmckRubles * (0.4 + (index % 13) / 10)),
    publishedDaysAgo: index % 20,
    deadlineInDays: 1 + ((index * 11) % 30),
    analysis: undefined,
  };
};

export const demoSpecs = (count: number): readonly TenderSpec[] => [
  ...demoTenderSpecs,
  ...Array.from({ length: Math.max(count - demoTenderSpecs.length, 0) }, (_, index) =>
    variation(index),
  ),
];
