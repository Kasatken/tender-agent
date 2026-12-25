const moscow = 'Europe/Moscow';

const moneyFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
const compactFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });
const dayMonth = new Intl.DateTimeFormat('ru-RU', {
  timeZone: moscow,
  day: 'numeric',
  month: 'long',
});
const dayMonthShort = new Intl.DateTimeFormat('ru-RU', {
  timeZone: moscow,
  day: 'numeric',
  month: 'short',
});
const timeOnly = new Intl.DateTimeFormat('ru-RU', {
  timeZone: moscow,
  hour: '2-digit',
  minute: '2-digit',
});
const weekdayShort = new Intl.DateTimeFormat('ru-RU', { timeZone: moscow, weekday: 'short' });
const weekdayLong = new Intl.DateTimeFormat('ru-RU', { timeZone: moscow, weekday: 'long' });
const monthYear = new Intl.DateTimeFormat('ru-RU', {
  timeZone: moscow,
  month: 'long',
  year: 'numeric',
});
const isoDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: moscow,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export const plural = (count, [one, few, many]) => {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) {
    return one;
  }
  return mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? few : many;
};

const mandatoryItems = ['обязательный пункт', 'обязательных пункта', 'обязательных пунктов'];

export const unconfirmedText = (count) =>
  `${count} ${plural(count, mandatoryItems)} без подтверждённой цитаты`;

const pageForms = ['страница', 'страницы', 'страниц'];

export const pageCount = (count) => `${count} ${plural(count, pageForms)}`;

const maxListedPages = 5;

const unreadReason = (count) => (count === 1 ? 'пустая или скан' : 'пустые или сканы');

export const unreadPagesText = (pages) => {
  const listed = pages.slice(0, maxListedPages).join(', ');
  const rest = pages.length > maxListedPages ? ` и ещё ${pages.length - maxListedPages}` : '';
  const subject = pages.length === 1 ? 'Страница' : 'Страницы';
  return `${subject} ${listed}${rest} без текста: ${unreadReason(pages.length)}`;
};

export const unreadDocumentationText = (count) =>
  `${pageCount(count)} документации без текста (${unreadReason(count)})`;

export const unreadAdvice = (count) =>
  `${unreadDocumentationText(count)}. Посмотрите ${count === 1 ? 'её' : 'их'} сами.`;

export const money = (kopecks) =>
  kopecks === null || kopecks === undefined
    ? 'не указана'
    : `${moneyFormat.format(kopecks / 100)} ₽`;

export const moneyCompact = (kopecks) => {
  const rubles = kopecks / 100;
  if (rubles >= 1e9) {
    return `${compactFormat.format(rubles / 1e9)} млрд ₽`;
  }
  if (rubles >= 1e6) {
    return `${compactFormat.format(rubles / 1e6)} млн ₽`;
  }
  return rubles >= 1e3
    ? `${compactFormat.format(rubles / 1e3)} тыс ₽`
    : `${moneyFormat.format(rubles)} ₽`;
};

export const dateTime = (iso) =>
  `${dayMonth.format(new Date(iso))}, ${timeOnly.format(new Date(iso))} МСК`;
export const dateShort = (iso) => dayMonthShort.format(new Date(iso)).replace('.', '');
export const time = (iso) => timeOnly.format(new Date(iso));
export const weekday = (date) =>
  weekdayShort.format(date).replace(/^./, (letter) => letter.toUpperCase());
export const weekdayFull = (date) => weekdayLong.format(date);
export const monthTitle = (date) =>
  monthYear
    .format(date)
    .replace(' г.', '')
    .replace(/^./, (letter) => letter.toUpperCase());
export const dayKey = (date) => isoDay.format(date);
export const dayNumber = (date) => Number(dayKey(date).slice(8));

export const countdown = (hoursLeft) => {
  if (hoursLeft === null || hoursLeft === undefined) {
    return 'срок не указан';
  }
  if (hoursLeft < 0) {
    return 'приём заявок завершён';
  }
  if (hoursLeft < 1) {
    return 'меньше часа';
  }
  if (hoursLeft < 24) {
    return `${hoursLeft} ${plural(hoursLeft, ['час', 'часа', 'часов'])}`;
  }
  const days = Math.floor(hoursLeft / 24);
  const hours = hoursLeft % 24;
  return hours === 0 || days >= 7
    ? `${days} ${plural(days, ['день', 'дня', 'дней'])}`
    : `${days} д ${hours} ч`;
};

export const percent = (value) => `${Math.round(value * 100)}%`;

export const signedPercent = (value) =>
  `${value < 0 ? '−' : '+'}${compactFormat.format(Math.abs(value) * 100)}%`;

export const lawLabel = (law) => (law === '44-FZ' ? '44-ФЗ' : '223-ФЗ');
