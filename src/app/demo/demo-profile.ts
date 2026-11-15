import type { CredentialInput, ProfileInput } from '../../modules/profiles/index.ts';
import { dayMs } from './moscow-time.ts';

const daysFrom = (now: Date, days: number): Date => new Date(now.getTime() + days * dayMs);

export const demoProfile = (tenantId: string, now: Date): ProfileInput => {
  const credentials: CredentialInput[] = [
    {
      id: 'fstec',
      kind: 'license',
      title: 'Лицензия ФСТЭК на ТЗКИ',
      matchTerms: ['ФСТЭК', 'технической защите конфиденциальной информации'],
      validUntil: daysFrom(now, 6),
    },
    {
      id: 'eaes',
      kind: 'certificate',
      title: 'Декларация ТР ЕАЭС 037/2016',
      matchTerms: ['037/2016'],
      validUntil: daysFrom(now, 300),
    },
    {
      id: 'iso',
      kind: 'certificate',
      title: 'Сертификат ISO 9001:2015',
      matchTerms: ['ISO 9001'],
      validUntil: daysFrom(now, 200),
    },
    {
      id: 'egrul',
      kind: 'document',
      title: 'Выписка из ЕГРЮЛ',
      matchTerms: ['ЕГРЮЛ'],
      validUntil: undefined,
    },
    {
      id: 'decl',
      kind: 'document',
      title: 'Декларация соответствия участника',
      matchTerms: ['декларация о соответствии участника'],
      validUntil: undefined,
    },
    {
      id: 'smp',
      kind: 'document',
      title: 'Декларация о принадлежности к СМП',
      matchTerms: ['субъектам малого предпринимательства'],
      validUntil: undefined,
    },
    {
      id: 'buh',
      kind: 'document',
      title: 'Бухгалтерская отчётность за 2025 год',
      matchTerms: ['бухгалтерская отчетность'],
      validUntil: undefined,
    },
  ];
  return {
    tenantId,
    okpd2: ['26.20', '58.29', '62.01'],
    ktru: [],
    regions: ['77', '50'],
    nmckMinKopecks: 300_000_00,
    nmckMaxKopecks: 25_000_000_00,
    keywords: ['ноутбук', 'сервер', 'монитор', 'антивирус', 'портал', 'программное обеспечение'],
    credentials,
  };
};
