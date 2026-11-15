import { api } from '../api.js';
import { icon } from '../components/icons.js';
import { createSheet } from '../components/sheet.js';
import { showToast } from '../components/toast.js';
import { h, mount } from '../core/dom.js';
import { dateTime, lawLabel, liveCountdown, money, percent, plural } from '../core/format.js';
import { nextFrame } from '../core/motion.js';

const body = document.getElementById('sheet-body');

const statusOrder = {
  missing: 0,
  expires_before_deadline: 1,
  manual_check: 2,
  optional: 3,
  covered: 4,
};

let onClosedCallback = () => undefined;
let currentId;
let loadNumber = 0;
let countdownTimer;

const sheet = createSheet({
  dialog: document.getElementById('tender-sheet'),
  onClosed: () => {
    currentId = undefined;
    clearInterval(countdownTimer);
    onClosedCallback();
  },
});

const displayStatus = (item) => {
  if (!item.mandatory && item.status !== 'covered') {
    return { status: 'optional', label: 'Необязательно' };
  }
  return { status: item.status, label: item.statusLabel };
};

const verdictCopy = (tender) => {
  if (tender.verdict.kind === 'ineligible') {
    return {
      state: 'ineligible',
      title: 'Закупка не подходит',
      text: `${tender.verdict.reasons.join('. ')}.`,
    };
  }
  const { state, gaps, manual } = tender.readiness;
  const deadline = tender.deadline === null ? 'окончания подачи' : dateTime(tender.deadline);
  if (state === 'ready') {
    return {
      state,
      title: 'Можно готовить заявку',
      text: 'Все обязательные требования и документы закрыты профилем компании.',
    };
  }
  if (state === 'gaps') {
    return {
      state,
      title: `Не хватает ${gaps} ${plural(gaps, ['пункта', 'пунктов', 'пунктов'])}`,
      text: `Закройте пробелы до ${deadline}, иначе заявку отклонят. Пробелы стоят первыми.`,
    };
  }
  if (state === 'manual') {
    const items = `${manual} ${plural(manual, ['пункт', 'пункта', 'пунктов'])}`;
    return {
      state,
      title: 'Нужна ручная проверка',
      text: `${items} нельзя сверить с профилем автоматически. Посмотрите цитаты из документации.`,
    };
  }
  return {
    state,
    title: 'Документация ещё не разобрана',
    text: 'Чек-лист появится после анализа документации.',
  };
};

const citation = (cite) =>
  h(
    'figure',
    { class: 'quote' },
    h('blockquote', null, `«${cite.quote}»`),
    h('cite', null, `${cite.documentName}, стр. ${cite.page}`),
  );

const checklistItem = (item) => {
  const shown = displayStatus(item);
  const kind = item.source === 'requirement' ? 'Требование' : 'Документ';
  const necessity = item.mandatory ? 'обязательно' : 'по желанию';
  const summary = h(
    'summary',
    null,
    h(
      'span',
      null,
      h('span', { class: 'plan__statement' }, item.statement),
      h('span', { class: 'plan__meta' }, `${kind} · ${necessity}`),
    ),
    h('span', { class: 'status-pill' }, shown.label),
    icon('chevronDown', { className: 'plan__chevron' }),
  );
  return h(
    'li',
    { class: `plan__item plan__item--${shown.status}` },
    h('details', null, summary, citation(item.citation)),
  );
};

const checklistSection = (analysis) => {
  if (analysis === null || analysis.checklist.length === 0) {
    return null;
  }
  const byUrgency = (left, right) =>
    statusOrder[displayStatus(left).status] - statusOrder[displayStatus(right).status];
  const items = [...analysis.checklist].sort(byUrgency);
  return h(
    'section',
    { class: 'section' },
    h(
      'h3',
      { class: 'section__title' },
      'Чек-лист',
      h('small', null, 'нажмите, чтобы увидеть цитату'),
    ),
    h('ul', { class: 'plan' }, items.map(checklistItem)),
  );
};

const reasonsSection = (tender) => {
  if (tender.verdict.kind !== 'relevant') {
    return null;
  }
  const reasons = tender.verdict.reasons.map((reason) => h('li', null, icon('check'), reason));
  return h(
    'section',
    { class: 'section' },
    h(
      'h3',
      { class: 'section__title' },
      'Почему в подборке',
      h('small', null, `совпадение ${percent(tender.verdict.score)}`),
    ),
    h('ul', { class: 'checks' }, reasons),
  );
};

const timelineEvents = (tender) => {
  if (tender.analysis !== null && tender.analysis.deadlines.length > 0) {
    return tender.analysis.deadlines;
  }
  if (tender.deadline === null) {
    return [];
  }
  return [{ label: 'Окончание подачи заявок', at: tender.deadline }];
};

const timelineDotModifier = (event, nextEvent, now) => {
  if (new Date(event.at).getTime() <= now) {
    return ' timeline__dot--past';
  }
  return event === nextEvent ? ' timeline__dot--next' : '';
};

const timelineSection = (tender) => {
  const now = Date.now();
  const events = [...timelineEvents(tender)].sort((left, right) => left.at.localeCompare(right.at));
  if (events.length === 0) {
    return null;
  }
  const nextEvent = events.find((event) => new Date(event.at).getTime() > now);
  const row = (event) => {
    const past = new Date(event.at).getTime() <= now;
    return h(
      'li',
      null,
      h('span', { class: 'timeline__when' }, dateTime(event.at).replace(' МСК', '')),
      h(
        'span',
        { class: 'timeline__rail', 'aria-hidden': 'true' },
        h('span', { class: `timeline__dot${timelineDotModifier(event, nextEvent, now)}` }),
      ),
      h('span', { class: 'timeline__what' }, event.label, past ? ' (прошло)' : ''),
    );
  };
  return h(
    'section',
    { class: 'section' },
    h('h3', { class: 'section__title' }, 'Сроки'),
    h('ol', { class: 'timeline' }, events.map(row)),
  );
};

const risksSection = (analysis) => {
  if (analysis === null || analysis.risks.length === 0) {
    return null;
  }
  const riskCard = (risk) =>
    h(
      'div',
      { class: 'risk' },
      h('span', { class: 'risk__label' }, risk.label),
      h('strong', null, risk.statement),
      citation(risk.citation),
    );
  return h(
    'section',
    { class: 'section' },
    h('h3', { class: 'section__title' }, 'Риски'),
    analysis.risks.map(riskCard),
  );
};

const rejectedList = (rejected) => {
  if (rejected.length === 0) {
    return null;
  }
  const row = (item) =>
    h(
      'li',
      null,
      icon('cross'),
      h('span', null, h('s', null, `«${item.quote}»`), ` — ${item.reason}. Пункт отброшен.`),
    );
  return h(
    'ul',
    { class: 'checks checks--rejected', 'aria-label': 'Отброшенные пункты' },
    rejected.map(row),
  );
};

const verificationSection = (analysis) => {
  if (analysis === null) {
    return null;
  }
  const { total, verified, rejected } = analysis.verification;
  const fill = h('div', { class: 'trust__fill' });
  nextFrame().then(() => {
    fill.style.setProperty('--progress', String(total === 0 ? 1 : verified / total));
  });
  return h(
    'section',
    { class: 'section' },
    h(
      'h3',
      { class: 'section__title' },
      'Проверка цитат',
      h('small', null, `${verified} из ${total}`),
    ),
    h(
      'div',
      { class: 'trust' },
      h(
        'p',
        null,
        'Каждый пункт выше подтверждён дословной цитатой из документации. ',
        'Пункты без подтверждения не показываются.',
      ),
      h('div', { class: 'trust__bar', 'aria-hidden': 'true' }, fill),
      rejectedList(rejected),
    ),
  );
};

const securityText = (kopecks) =>
  kopecks === null || kopecks === 0 ? 'не требуется' : money(kopecks);

const liveCountdownValue = (deadline) => {
  const value = h('dd', { class: 'kv__value kv__value--live' });
  if (deadline === null) {
    value.textContent = 'срок не указан';
    return value;
  }
  value.textContent = liveCountdown(deadline);
  countdownTimer = setInterval(() => {
    value.textContent = liveCountdown(deadline);
  }, 1000);
  return value;
};

const factsGrid = (tender) => {
  const fact = (label, value) =>
    h('div', { class: 'kv__item' }, h('dt', { class: 'kv__label' }, label), value);
  const plain = (text) => h('dd', { class: 'kv__value' }, text);
  return h(
    'dl',
    { class: 'kv' },
    fact('НМЦК', plain(money(tender.nmckKopecks))),
    fact('Осталось', liveCountdownValue(tender.deadline)),
    fact('Обеспечение заявки', plain(securityText(tender.applicationSecurityKopecks))),
    fact('Обеспечение контракта', plain(securityText(tender.contractSecurityKopecks))),
  );
};

const copyLink = async () => {
  try {
    await navigator.clipboard.writeText(location.href);
    showToast('Ссылка на закупку скопирована', 'success');
  } catch {
    showToast('Не удалось скопировать ссылку', 'error');
  }
};

const sheetBar = (label) => {
  const closeButton = h(
    'button',
    { class: 'icon-btn', type: 'button', 'aria-label': 'Закрыть', onclick: () => sheet.close() },
    icon('close'),
  );
  const bar = h(
    'div',
    { class: 'sheet__bar' },
    h('span', { class: 'sheet__grip', 'aria-hidden': 'true' }),
    h('span', { class: 'law-badge' }, label),
    closeButton,
  );
  sheet.enableDrag(bar);
  return bar;
};

const hero = (tender) => {
  const passed = tender.hoursLeft !== null && tender.hoursLeft < 0;
  const deadlinePill =
    tender.deadline === null
      ? null
      : h(
          'span',
          { class: `time-pill${passed ? ' time-pill--passed' : ''}` },
          icon('clock'),
          `Подача до ${dateTime(tender.deadline)}`,
        );
  const subtitle = [tender.customer.name, tender.customer.region].filter(Boolean).join(' · ');
  return h(
    'header',
    { class: 'sheet__hero' },
    deadlinePill,
    h('h2', { id: 'sheet-title' }, tender.title),
    h('p', { class: 'sheet__sub' }, subtitle),
  );
};

const verdictBlock = (tender) => {
  const copy = verdictCopy(tender);
  return h(
    'section',
    { class: `verdict verdict--${copy.state}` },
    h('h3', null, copy.title),
    h('p', null, copy.text),
  );
};

const actions = (tender) => {
  const registryLink = h(
    'a',
    {
      class: 'btn btn--dark',
      href: tender.sourceUrl,
      target: '_blank',
      rel: 'noopener noreferrer',
      'data-ripple': true,
    },
    'Найти в ЕИС',
    icon('external'),
  );
  const copyButton = h(
    'button',
    { class: 'btn btn--ghost', type: 'button', onclick: copyLink, 'data-ripple': true },
    icon('link'),
    'Скопировать ссылку',
  );
  return h('div', { class: 'sheet__actions' }, registryLink, copyButton);
};

const disclaimer = () =>
  h(
    'p',
    { class: 'disclaimer' },
    'Помощник готовит информацию. Решение об участии и подачу заявки оставляем вам.',
  );

const staggerIn = (sections) =>
  sections.map((section, index) => {
    section.classList.add('enter');
    section.style.setProperty('--index', String(index));
    return section;
  });

const renderTender = (tender) => {
  const bar = sheetBar(`${lawLabel(tender.law)} · № ${tender.registryNumber}`);
  const sections = [
    hero(tender),
    factsGrid(tender),
    verdictBlock(tender),
    checklistSection(tender.analysis),
    reasonsSection(tender),
    timelineSection(tender),
    risksSection(tender.analysis),
    verificationSection(tender.analysis),
    actions(tender),
    disclaimer(),
  ].filter((section) => section !== null);
  mount(body, bar, staggerIn(sections));
};

const renderLoading = () => {
  const placeholders = [180, 120, 320, 200].map((height) =>
    h('div', { class: 'sheet__skeleton', style: { height: `${height}px` } }),
  );
  mount(
    body,
    sheetBar('Загрузка…'),
    h('h2', { id: 'sheet-title', class: 'visually-hidden' }, 'Загрузка закупки'),
    placeholders,
  );
};

export const openTender = async (id, { onClose }) => {
  onClosedCallback = onClose;
  if (currentId === id && sheet.isOpen()) {
    return;
  }
  currentId = id;
  clearInterval(countdownTimer);
  const current = ++loadNumber;
  renderLoading();
  sheet.open();
  sheet.scrollToTop();
  try {
    const tender = await api.tender(id);
    if (current === loadNumber) {
      renderTender(tender);
    }
  } catch (error) {
    if (current === loadNumber) {
      showToast(error.status === 404 ? 'Закупка не найдена' : error.message, 'error');
      sheet.close();
    }
  }
};

export const closeTender = () => {
  if (sheet.isOpen()) {
    sheet.close();
  }
};
