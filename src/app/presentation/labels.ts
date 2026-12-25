import type { AnalysisFailure } from '../../modules/analysis/index.ts';
import type {
  DeadlineKind,
  ReadinessStatus,
  RequirementCategory,
  RiskCode,
  SecurityKind,
} from '../../modules/analysis/index.ts';
import type { TermChange } from '../../modules/ingestion/index.ts';
import type { EligibilityFailure, RelevanceReason } from '../../modules/matching/index.ts';
import type { CredentialKind, ProfileError } from '../../modules/profiles/index.ts';
import type { AttachmentFailure } from '../attachments.ts';

export const regionNames: Readonly<Record<string, string>> = {
  '16': 'Татарстан',
  '23': 'Краснодарский край',
  '47': 'Ленинградская область',
  '50': 'Московская область',
  '52': 'Нижегородская область',
  '54': 'Новосибирская область',
  '66': 'Свердловская область',
  '77': 'Москва',
  '78': 'Санкт-Петербург',
};

export const regionLabel = (code: string): string => regionNames[code] ?? `Регион ${code}`;

export const requirementCategoryLabels: Readonly<Record<RequirementCategory, string>> = {
  license: 'Лицензия',
  sro_membership: 'Членство в СРО',
  certificate: 'Сертификат',
  permit: 'Разрешение',
  experience: 'Опыт',
  financial: 'Финансы',
  registry_absence: 'Реестры недобросовестных',
  smp_status: 'Статус СМП',
  national_regime: 'Национальный режим',
  other: 'Прочее',
};

export const deadlineKindLabels: Readonly<Record<DeadlineKind, string>> = {
  application_end: 'Окончание подачи заявок',
  clarification_end: 'Запрос разъяснений',
  bidding: 'Торги',
  summary: 'Подведение итогов',
  contract_signing: 'Подписание контракта',
  delivery: 'Поставка',
  other: 'Прочее',
};

export const securityKindLabels: Readonly<Record<SecurityKind, string>> = {
  application: 'Обеспечение заявки',
  contract: 'Обеспечение контракта',
  warranty: 'Гарантийное обеспечение',
};

export const termLabels: Readonly<Record<TermChange['kind'], string>> = {
  deadline: 'Срок подачи',
  nmck: 'НМЦК',
  application_security: 'Обеспечение заявки',
  contract_security: 'Обеспечение контракта',
};

export const riskLabels: Readonly<Record<RiskCode, string>> = {
  short_deadline: 'Короткий срок',
  brand_without_equivalent: 'Товарный знак без эквивалента',
  excessive_experience: 'Завышенные требования к опыту',
  high_security: 'Высокое обеспечение',
  harsh_penalties: 'Жёсткие штрафы',
  contradictory_terms: 'Противоречивые условия',
  unusual_requirement: 'Необычное требование',
  other: 'Прочее',
};

export const readinessLabels: Readonly<Record<ReadinessStatus, string>> = {
  covered: 'Есть',
  missing: 'Не хватает',
  expires_before_deadline: 'Истекает до срока подачи',
  manual_check: 'Проверить вручную',
};

export const credentialKindLabels: Readonly<Record<CredentialKind, string>> = {
  license: 'Лицензия',
  sro_membership: 'Членство в СРО',
  certificate: 'Сертификат',
  permit: 'Разрешение',
  document: 'Документ',
};

export const eligibilityLabel = (failure: EligibilityFailure): string => {
  switch (failure.kind) {
    case 'eligibility.deadline_passed':
      return 'Срок подачи заявок истёк';
    case 'eligibility.below_nmck_range':
      return 'НМЦК ниже вашего диапазона';
    case 'eligibility.above_nmck_range':
      return 'НМЦК выше вашего диапазона';
    case 'eligibility.region_mismatch':
      return 'Регион не входит в профиль';
    case 'eligibility.classifier_mismatch':
      return 'ОКПД2 и КТРУ не совпадают с профилем';
  }
};

export const relevanceLabel = (reason: RelevanceReason): string => {
  switch (reason.kind) {
    case 'relevance.classifier':
      return reason.hit.kind === 'okpd2'
        ? `ОКПД2 ${reason.hit.tenderCode} входит в ${reason.hit.profileCode}`
        : `КТРУ ${reason.hit.code}`;
    case 'relevance.keyword':
      return `В названии есть «${reason.keyword}»`;
    case 'relevance.full_text':
      return `Ключевые слова в документации: ${Math.round(reason.rank * 100)}%`;
    case 'relevance.semantic':
      return `Смысловая близость: ${Math.round(reason.similarity * 100)}%`;
  }
};

export type FieldError = { readonly field: string; readonly message: string };

export const profileErrorToField = (error: ProfileError): FieldError => {
  switch (error.kind) {
    case 'classifier.malformed_okpd2':
      return {
        field: 'okpd2',
        message: `Код ОКПД2 «${error.input}» записан неверно. Пример: 26.20 или 26.20.11.110`,
      };
    case 'classifier.malformed_region':
      return {
        field: 'regions',
        message: `Код региона «${error.input}» должен состоять из двух цифр`,
      };
    case 'money.malformed_decimal':
      return { field: 'nmck', message: `Сумма «${error.input}» записана неверно` };
    case 'money.negative':
    case 'money.not_safe_integer':
      return { field: 'nmck', message: 'Сумма вне допустимого диапазона' };
    case 'profile.empty_tenant':
      return { field: 'tenant', message: 'Не указана компания' };
    case 'profile.inverted_nmck_range':
      return { field: 'nmck', message: 'Минимальная НМЦК больше максимальной' };
    case 'profile.no_search_criteria':
      return {
        field: 'criteria',
        message: 'Укажите хотя бы один код ОКПД2, КТРУ или ключевое слово',
      };
    case 'profile.credential_without_terms':
      return { field: `credentials.${error.credentialId}`, message: 'У документа нет названия' };
  }
};

const usd = (micros: number): string => `$${(micros / 1_000_000).toFixed(2)}`;

export const analysisFailureMessage = (failure: AnalysisFailure): string => {
  switch (failure.kind) {
    case 'model.unauthorized':
      return 'OpenRouter не принял ключ. Проверьте OPENROUTER_API_KEY';
    case 'model.no_credits':
      return 'На счёте OpenRouter закончились кредиты';
    case 'model.forbidden':
      return 'OpenRouter отказал в доступе: запрос заблокирован модерацией или настройками ключа';
    case 'model.rate_limited':
      return failure.retryAfterSeconds === undefined
        ? 'Слишком много запросов к OpenRouter. Повторите позже'
        : `Слишком много запросов к OpenRouter. Повторите через ${failure.retryAfterSeconds} с`;
    case 'model.unavailable':
      return 'Модель сейчас недоступна. Повторите позже или выберите другую';
    case 'model.unknown_model':
      return `Модель ${failure.model} не найдена в OpenRouter. Проверьте OPENROUTER_MODEL`;
    case 'model.unsupported':
      return `Модель не подходит: ${failure.detail}`;
    case 'model.rejected':
      return `OpenRouter отклонил запрос (${failure.status})`;
    case 'model.truncated':
      return 'Ответ модели обрезан. Увеличьте OPENROUTER_MAX_OUTPUT_TOKENS';
    case 'model.refused':
      return 'Модель отказалась разбирать документацию';
    case 'model.bad_answer':
      return `Модель ответила не по формату: ${failure.detail}`;
    case 'model.network':
      return 'Нет связи с OpenRouter';
    case 'budget.exceeded':
      return (
        `Исчерпан бюджет на анализ за 30 дней: осталось ${usd(failure.remainingMicros)}, ` +
        `нужно до ${usd(failure.requestedMicros)}`
      );
    case 'analysis.no_documents':
      return 'У закупки нет документации для анализа';
    case 'analysis.too_large':
      return 'Документация слишком большая для одного запроса';
    case 'analysis.too_expensive':
      return (
        `Анализ может стоить до ${usd(failure.estimateMicros)}, ` +
        `а лимит на закупку ${usd(failure.limitMicros)}`
      );
  }
};

const unsupportedFormatMessage = (
  failure: Extract<AttachmentFailure, { kind: 'extraction.unsupported_format' }>,
): string => {
  switch (failure.format) {
    case 'ole':
      return 'Это старый формат .doc или файл с паролем. Сохраните его как DOCX или PDF без пароля';
    case 'xlsx':
      return 'Таблицы XLSX пока не читаются. Сохраните файл как PDF';
    case 'zip':
    case 'rar':
    case 'seven_zip':
      return 'Это архив. Распакуйте его и добавьте файлы PDF или DOCX';
    default:
      return 'Поддерживаются только PDF и DOCX';
  }
};

export const attachmentFailureMessage = (failure: AttachmentFailure): string => {
  switch (failure.kind) {
    case 'extraction.unsupported_format':
      return unsupportedFormatMessage(failure);
    case 'extraction.encrypted':
      return 'Файл защищён паролем. Сохраните копию без пароля';
    case 'extraction.no_text':
      return 'В файле нет текста: похоже, это скан. Нужен файл, в котором текст можно выделить';
    case 'extraction.damaged':
      return 'Файл повреждён или сохранён не до конца';
    case 'extraction.too_large':
      return 'Файл слишком большой: можно до 20 МБ и 1000 страниц';
    case 'extraction.timed_out':
      return 'Файл слишком сложный: не удалось прочитать его за минуту';
    case 'extraction.pdf_reader_missing':
      return 'Чтение PDF не установлено. Выполните npm install и перезапустите сервер';
    case 'attachment.too_many':
      return `К закупке можно добавить не больше ${failure.limit} документов`;
  }
};
