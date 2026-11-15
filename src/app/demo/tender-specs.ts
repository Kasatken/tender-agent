import type { ProcurementLaw } from '../../modules/ingestion/index.ts';
import type { RequirementCategory, RiskCode } from '../../modules/analysis/index.ts';

export type Line = { readonly text: string };

export type RequirementSpec = Line & {
  readonly category: RequirementCategory;
  readonly statement: string;
};
export type DocumentSpec = Line & { readonly name: string; readonly mandatory: boolean };
export type RiskSpec = Line & { readonly code: RiskCode; readonly statement: string };
export type PhantomSpec = {
  readonly category: RequirementCategory;
  readonly statement: string;
  readonly quote: string;
};

export type AnalysisSpec = {
  readonly requirements: readonly RequirementSpec[];
  readonly documents: readonly DocumentSpec[];
  readonly risks: readonly RiskSpec[];
  readonly phantom: readonly PhantomSpec[];
};

export type TenderSpec = {
  readonly law: ProcurementLaw;
  readonly registryNumber: string;
  readonly title: string;
  readonly customer: { readonly inn: string; readonly name: string; readonly region: string };
  readonly nmckRubles: number;
  readonly okpd2: readonly string[];
  readonly deliveryRegions: readonly string[];
  readonly publishedDaysAgo: number;
  readonly deadlineInDays: number;
  readonly deadlineHour: number;
  readonly applicationSecurityPercent: number;
  readonly contractSecurityPercent: number;
  readonly analysis: AnalysisSpec | undefined;
};

const egrulExtract: DocumentSpec = {
  name: 'Выписка из ЕГРЮЛ',
  mandatory: true,
  text: 'Выписка из ЕГРЮЛ, полученная не ранее чем за 30 дней до дня размещения извещения.',
};

const annualAccounts: DocumentSpec = {
  name: 'Бухгалтерская отчётность за последний отчётный год',
  mandatory: true,
  text: 'Бухгалтерская отчётность за последний отчётный год с отметкой налогового органа.',
};

export const demoTenderSpecs: readonly TenderSpec[] = [
  {
    law: '44-FZ',
    registryNumber: '0373100012326000117',
    title: 'Поставка ноутбуков для общеобразовательных школ',
    customer: { inn: '7701234567', name: 'ГБУ «Школьный ресурсный центр»', region: '77' },
    nmckRubles: 4_860_000,
    okpd2: ['26.20.11.110'],
    deliveryRegions: ['77'],
    publishedDaysAgo: 3,
    deadlineInDays: 4,
    deadlineHour: 9,
    applicationSecurityPercent: 1,
    contractSecurityPercent: 5,
    analysis: {
      requirements: [
        {
          category: 'certificate',
          statement: 'Декларация о соответствии товара ТР ЕАЭС 037/2016',
          text: 'Товар должен соответствовать требованиям ТР ЕАЭС 037/2016, что подтверждается декларацией о соответствии.',
        },
      ],
      documents: [
        egrulExtract,
        {
          name: 'Декларация о соответствии участника требованиям статьи 31 Закона № 44-ФЗ',
          mandatory: true,
          text: 'Декларация о соответствии участника закупки требованиям пунктов 3–5, 7–11 части 1 статьи 31 Закона № 44-ФЗ.',
        },
      ],
      risks: [],
      phantom: [],
    },
  },
  {
    law: '223-FZ',
    registryNumber: '32615498765',
    title: 'Поставка серверного оборудования и систем хранения данных',
    customer: {
      inn: '5003012345',
      name: 'АО «Подмосковная энергосбытовая компания»',
      region: '50',
    },
    nmckRubles: 12_400_000,
    okpd2: ['26.20.14.000', '26.20.21.110'],
    deliveryRegions: ['50'],
    publishedDaysAgo: 1,
    deadlineInDays: 2,
    deadlineHour: 12,
    applicationSecurityPercent: 2,
    contractSecurityPercent: 10,
    analysis: {
      requirements: [
        {
          category: 'license',
          statement:
            'Лицензия ФСБ России на деятельность с шифровальными (криптографическими) средствами',
          text: 'Участник должен иметь лицензию ФСБ России на деятельность по распространению шифровальных (криптографических) средств.',
        },
        {
          category: 'experience',
          statement: 'Опыт исполнения договоров на поставку серверного оборудования от 5 млн ₽',
          text: 'Наличие опыта исполнения договоров на поставку серверного оборудования на сумму не менее 5 000 000,00 руб. за последние 3 года.',
        },
      ],
      documents: [
        egrulExtract,
        annualAccounts,
        {
          name: 'Копии договоров, подтверждающих опыт',
          mandatory: false,
          text: 'Копии исполненных договоров с актами приёмки (по желанию участника).',
        },
      ],
      risks: [
        {
          code: 'short_deadline',
          statement: 'На подготовку заявки отведено три дня',
          text: 'Заявки принимаются в течение 3 (трёх) календарных дней с даты размещения извещения.',
        },
        {
          code: 'brand_without_equivalent',
          statement: 'Указана конкретная модель сервера без слов «или эквивалент»',
          text: 'Сервер Huawei FusionServer 2288H V6 — 4 шт.',
        },
      ],
      phantom: [
        {
          category: 'other',
          statement: 'Статус авторизованного партнёра производителя',
          quote:
            'Участник обязан подтвердить статус авторизованного партнёра производителя оборудования.',
        },
      ],
    },
  },
  {
    law: '44-FZ',
    registryNumber: '0172200001926000045',
    title: 'Техническое обслуживание систем видеонаблюдения',
    customer: { inn: '7810654321', name: 'СПб ГКУ «Городской мониторинговый центр»', region: '78' },
    nmckRubles: 2_100_000,
    okpd2: ['33.13.19.000'],
    deliveryRegions: ['78'],
    publishedDaysAgo: 2,
    deadlineInDays: 6,
    deadlineHour: 10,
    applicationSecurityPercent: 1,
    contractSecurityPercent: 5,
    analysis: undefined,
  },
  {
    law: '44-FZ',
    registryNumber: '0373200041526000301',
    title: 'Поставка многофункциональных устройств и картриджей',
    customer: { inn: '7705111222', name: 'ГКУ «Центр закупок здравоохранения»', region: '77' },
    nmckRubles: 1_250_000,
    okpd2: ['26.20.18.000', '20.59.30.120'],
    deliveryRegions: ['77'],
    publishedDaysAgo: 4,
    deadlineInDays: 9,
    deadlineHour: 10,
    applicationSecurityPercent: 0.5,
    contractSecurityPercent: 5,
    analysis: {
      requirements: [
        {
          category: 'smp_status',
          statement: 'Закупка только среди субъектов малого предпринимательства',
          text: 'Закупка осуществляется у субъектов малого предпринимательства и социально ориентированных некоммерческих организаций.',
        },
        {
          category: 'registry_absence',
          statement: 'Участник не должен состоять в реестре недобросовестных поставщиков',
          text: 'Отсутствие сведений об участнике закупки в реестре недобросовестных поставщиков.',
        },
      ],
      documents: [
        egrulExtract,
        {
          name: 'Декларация о принадлежности участника к субъектам малого предпринимательства',
          mandatory: true,
          text: 'Декларация о принадлежности участника закупки к субъектам малого предпринимательства.',
        },
      ],
      risks: [],
      phantom: [],
    },
  },
  {
    law: '44-FZ',
    registryNumber: '0348300012326000077',
    title: 'Монтаж структурированной кабельной сети в здании суда',
    customer: {
      inn: '7702998877',
      name: 'Управление Судебного департамента в г. Москве',
      region: '77',
    },
    nmckRubles: 3_400_000,
    okpd2: ['43.21.10.290'],
    deliveryRegions: ['77'],
    publishedDaysAgo: 2,
    deadlineInDays: 7,
    deadlineHour: 9,
    applicationSecurityPercent: 1,
    contractSecurityPercent: 10,
    analysis: undefined,
  },
  {
    law: '223-FZ',
    registryNumber: '32615512344',
    title: 'Поставка мониторов для операторов контакт-центра',
    customer: { inn: '5029000111', name: 'ООО «Мособлгаз-Сервис»', region: '50' },
    nmckRubles: 960_000,
    okpd2: ['26.20.17.110'],
    deliveryRegions: ['50', '77'],
    publishedDaysAgo: 1,
    deadlineInDays: 13,
    deadlineHour: 15,
    applicationSecurityPercent: 0,
    contractSecurityPercent: 5,
    analysis: {
      requirements: [
        {
          category: 'certificate',
          statement: 'Сертификат системы менеджмента качества ISO 9001',
          text: 'Участник должен иметь действующий сертификат соответствия системы менеджмента качества ISO 9001.',
        },
      ],
      documents: [egrulExtract],
      risks: [],
      phantom: [],
    },
  },
  {
    law: '44-FZ',
    registryNumber: '0373100099926000510',
    title: 'Предоставление права использования облачной платформы виртуализации',
    customer: { inn: '7710555444', name: 'ГКУ «Информационный город»', region: '77' },
    nmckRubles: 38_000_000,
    okpd2: ['58.29.50.000'],
    deliveryRegions: ['77'],
    publishedDaysAgo: 5,
    deadlineInDays: 11,
    deadlineHour: 9,
    applicationSecurityPercent: 1,
    contractSecurityPercent: 10,
    analysis: undefined,
  },
  {
    law: '44-FZ',
    registryNumber: '0373100012326000099',
    title: 'Поставка планшетных компьютеров для библиотек',
    customer: { inn: '7703333444', name: 'ГБУК «Объединение библиотек»', region: '77' },
    nmckRubles: 1_900_000,
    okpd2: ['26.20.11.110'],
    deliveryRegions: ['77'],
    publishedDaysAgo: 12,
    deadlineInDays: -1,
    deadlineHour: 9,
    applicationSecurityPercent: 1,
    contractSecurityPercent: 5,
    analysis: undefined,
  },
  {
    law: '44-FZ',
    registryNumber: '0373100055526000211',
    title: 'Поставка средств антивирусной защиты информации',
    customer: { inn: '7707666777', name: 'Департамент информационных технологий', region: '77' },
    nmckRubles: 2_300_000,
    okpd2: ['58.29.31.000'],
    deliveryRegions: ['77'],
    publishedDaysAgo: 2,
    deadlineInDays: 10,
    deadlineHour: 9,
    applicationSecurityPercent: 1,
    contractSecurityPercent: 5,
    analysis: {
      requirements: [
        {
          category: 'license',
          statement:
            'Лицензия ФСТЭК России на деятельность по технической защите конфиденциальной информации',
          text: 'Наличие лицензии ФСТЭК России на деятельность по технической защите конфиденциальной информации.',
        },
        {
          category: 'certificate',
          statement: 'Сертификат соответствия ФСТЭК России по 4 классу защиты',
          text: 'Поставляемое программное обеспечение должно иметь сертификат соответствия ФСТЭК России по 4 классу защиты.',
        },
      ],
      documents: [egrulExtract],
      risks: [
        {
          code: 'harsh_penalties',
          statement: 'Штраф 10% цены контракта за каждый факт неисполнения',
          text: 'За каждый факт неисполнения обязательств поставщик уплачивает штраф в размере 10 % цены контракта.',
        },
      ],
      phantom: [],
    },
  },
  {
    law: '223-FZ',
    registryNumber: '32615533001',
    title: 'Разработка и сопровождение портала закупок заказчика',
    customer: { inn: '5012345678', name: 'АО «Мособлтранс»', region: '50' },
    nmckRubles: 7_800_000,
    okpd2: ['62.01.11.000'],
    deliveryRegions: ['50'],
    publishedDaysAgo: 3,
    deadlineInDays: 18,
    deadlineHour: 11,
    applicationSecurityPercent: 2,
    contractSecurityPercent: 5,
    analysis: {
      requirements: [
        {
          category: 'experience',
          statement: 'Не менее трёх исполненных договоров на разработку порталов',
          text: 'Участник должен иметь опыт исполнения не менее 3 (трёх) договоров на разработку веб-порталов за последние 2 года.',
        },
      ],
      documents: [egrulExtract, annualAccounts],
      risks: [
        {
          code: 'excessive_experience',
          statement: 'Требуется опыт трёх аналогичных договоров за два года',
          text: 'Участник должен иметь опыт исполнения не менее 3 (трёх) договоров на разработку веб-порталов за последние 2 года.',
        },
      ],
      phantom: [],
    },
  },
];
