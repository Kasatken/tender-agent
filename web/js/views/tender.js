import { api } from '../api.js';
import { createCitation } from '../components/citation.js';
import { createCountdown } from '../components/countdown-tiles.js';
import { createDocumentsSection } from '../components/documents.js';
import { icon } from '../components/icons.js';
import { createRevisionsSection } from '../components/revisions.js';
import { createSheet } from '../components/sheet.js';
import { showToast } from '../components/toast.js';
import { canTakeToWork, createWorkButton } from '../components/work-button.js';
import { h, mount } from '../core/dom.js';
import {
  dateTime,
  lawLabel,
  money,
  percent,
  plural,
  unconfirmedText,
  unreadAdvice,
} from '../core/format.js';
import { nextFrame } from '../core/motion.js';

const body = document.getElementById('sheet-body');

const statusOrder = {
  missing: 0,
  expires_before_deadline: 1,
  manual_check: 2,
  optional: 3,
  covered: 4,
};

const statusIcons = {
  missing: 'cross',
  expires_before_deadline: 'clock',
  manual_check: 'eye',
  optional: 'plus',
  covered: 'check',
};

const copiedStateMs = 1800;
const analysisPollMs = 2000;
const analysisPollLimit = 150;

let onClosedCallback = () => undefined;
let maxFileBytes;
let currentId;
let loadNumber = 0;
let stopCountdown = () => undefined;
let titleObserver;
let stopPolling = () => undefined;

const stopLiveParts = () => {
  stopCountdown();
  stopPolling();
  titleObserver?.disconnect();
};

const sheet = createSheet({
  dialog: document.getElementById('tender-sheet'),
  onClosed: () => {
    currentId = undefined;
    stopLiveParts();
    onClosedCallback();
  },
});

const displayStatus = (item) => {
  if (!item.mandatory && item.status !== 'covered') {
    return { status: 'optional', label: 'Необязательно' };
  }
  return { status: item.status, label: item.statusLabel };
};

const manualCopy = ({ manual, unconfirmed, unreadPages, total }) => {
  const sentences = [];
  if (unreadPages > 0) {
    sentences.push(unreadAdvice(unreadPages));
  }
  if (total === 0 && unconfirmed === 0) {
    sentences.push(
      'В документации не нашлось требований. Проверьте её сами, прежде чем готовить заявку.',
    );
  }
  if (unconfirmed > 0) {
    sentences.push(
      `${unconfirmedText(unconfirmed)}.`,
      'Прочитайте документацию: в ней может быть требование, которого нет в чек-листе.',
    );
  }
  if (manual > 0) {
    const items = `${manual} ${plural(manual, ['пункт', 'пункта', 'пунктов'])}`;
    sentences.push(`${items} нельзя сверить с профилем автоматически. Посмотрите цитаты.`);
  }
  return sentences.join(' ');
};

const verdictCopy = (tender) => {
  if (tender.verdict.kind === 'ineligible') {
    return {
      state: 'ineligible',
      title: 'Закупка не подходит',
      text: `${tender.verdict.reasons.join('. ')}.`,
    };
  }
  const { state, gaps, unconfirmed, unreadPages } = tender.readiness;
  const warnings = [
    unconfirmed > 0 ? ` Ещё ${unconfirmedText(unconfirmed)}: сверьте с документацией.` : '',
    unreadPages > 0 ? ` ${unreadAdvice(unreadPages)}` : '',
  ].join('');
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
      text: `Закройте пробелы до ${deadline}, иначе заявку отклонят. Пробелы стоят первыми.${warnings}`,
    };
  }
  if (state === 'manual') {
    return { state, title: 'Нужна ручная проверка', text: manualCopy(tender.readiness) };
  }
  return {
    state,
    title: 'Документация ещё не разобрана',
    text: 'Чек-лист появится после анализа документации.',
  };
};

const checklistItem = (item) => {
  const shown = displayStatus(item);
  const kind = item.source === 'requirement' ? 'Требование' : 'Документ';
  const necessity = item.mandatory ? 'обязательно' : 'по желанию';
  const summary = h(
    'summary',
    null,
    h('span', { class: 'plan__icon', 'aria-hidden': 'true' }, icon(statusIcons[shown.status])),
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
    h('details', null, summary, createCitation(item.citation)),
  );
};

const checklistSection = (analysis) => {
  if (analysis === null || analysis.checklist.length === 0) {
    return null;
  }
  const byUrgency = (left, right) =>
    statusOrder[displayStatus(left).status] - statusOrder[displayStatus(right).status];
  const items = [...analysis.checklist].sort(byUrgency);
  const covered = items.filter((item) => item.status === 'covered').length;
  return h(
    'section',
    { class: 'section' },
    h(
      'h3',
      { class: 'section__title' },
      'Чек-лист',
      h('small', null, `закрыто ${covered} из ${items.length}, цитата внутри`),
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
      createCitation(risk.citation),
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

const isBusy = (job) => job.state === 'queued' || job.state === 'running';

const costText = (usd) => (usd < 0.01 ? 'меньше цента' : `$${usd.toFixed(2)}`);

const modelNote = ({ source, model }) => {
  if (source?.kind === 'model') {
    return (
      `Документацию разобрала модель ${source.model} ` +
      `${dateTime(source.analyzedAt)}, стоимость ${costText(source.costUsd)}.`
    );
  }
  const intro =
    source === null
      ? `Эту документацию ещё не разбирали. Модель ${model} прочитает её целиком`
      : `Сейчас показан заранее подготовленный демо-разбор. Модель ${model} прочитает ` +
        'документацию заново';
  return `${intro}, а проверка цитат отбросит всё, что в ней не написано.`;
};

const settleAnalysis = (tender) => {
  const job = tender.analysisJob;
  stopCountdown();
  titleObserver?.disconnect();
  renderTender(tender);
  if (job.state === 'failed') {
    showToast(job.message, 'error');
    return;
  }
  const { verified, total } = tender.analysis?.verification ?? { verified: 0, total: 0 };
  showToast(`Разбор готов: подтверждено ${verified} из ${total} цитат`);
};

const pollAnalysis = (id) => {
  stopPolling();
  let attempts = 0;
  let timer;
  let stopped = false;
  stopPolling = () => {
    stopped = true;
    clearTimeout(timer);
  };
  const tick = async () => {
    attempts += 1;
    try {
      const tender = await api.tender(id);
      if (stopped || currentId !== id) {
        return;
      }
      if (!isBusy(tender.analysisJob)) {
        stopPolling();
        settleAnalysis(tender);
        return;
      }
    } catch {
      if (stopped) {
        return;
      }
    }
    if (attempts < analysisPollLimit) {
      timer = setTimeout(tick, analysisPollMs);
    }
  };
  timer = setTimeout(tick, analysisPollMs);
};

const idleLabel = (job) => (job.state === 'failed' ? 'Повторить' : 'Разобрать моделью');

const modelButton = (tender) => {
  const job = tender.analysisJob;
  const busy = isBusy(job);
  const label = h('span', null, busy ? 'Модель читает документацию…' : idleLabel(job));
  const button = h(
    'button',
    {
      class: 'btn btn--ghost model__run',
      type: 'button',
      disabled: busy,
      'aria-busy': busy ? 'true' : undefined,
      'data-ripple': true,
    },
    icon('sparkles'),
    label,
  );
  const setBusy = (value) => {
    button.disabled = value;
    button.toggleAttribute('aria-busy', value);
    label.textContent = value ? 'Модель читает документацию…' : idleLabel(job);
  };
  button.addEventListener('click', async () => {
    setBusy(true);
    try {
      const answer = await api.analyze(tender.id);
      if (answer.started === 'already_done') {
        settleAnalysis(await api.tender(tender.id));
        return;
      }
      pollAnalysis(tender.id);
    } catch (error) {
      setBusy(false);
      showToast(error.message, 'error');
    }
  });
  if (busy) {
    pollAnalysis(tender.id);
  }
  return button;
};

const modelSection = (tender) => {
  const job = tender.analysisJob;
  const fromModel = job.source?.kind === 'model';
  if (!job.available && !fromModel) {
    return null;
  }
  return h(
    'section',
    { class: 'section' },
    h('h3', { class: 'section__title' }, 'Разбор документации'),
    h(
      'div',
      { class: 'model' },
      h('p', null, modelNote(job)),
      job.state === 'failed' ? h('p', { class: 'model__error', role: 'alert' }, job.message) : null,
      fromModel ? null : modelButton(tender),
    ),
  );
};

const securityText = (kopecks) =>
  kopecks === null || kopecks === 0 ? 'не требуется' : money(kopecks);

const factsGrid = (tender) => {
  const fact = (label, value) =>
    h(
      'div',
      { class: 'kv__item' },
      h('dt', { class: 'kv__label' }, label),
      h('dd', { class: 'kv__value' }, value),
    );
  return h(
    'dl',
    { class: 'kv' },
    fact('НМЦК', money(tender.nmckKopecks)),
    fact('Совпадение с профилем', percent(tender.verdict.score)),
    fact('Обеспечение заявки', securityText(tender.applicationSecurityKopecks)),
    fact('Обеспечение контракта', securityText(tender.contractSecurityKopecks)),
  );
};

const copyButton = () => {
  let resetTimer;
  const button = h(
    'button',
    { class: 'icon-btn copy-btn', type: 'button', 'aria-label': 'Скопировать ссылку' },
    icon('link', { className: 'copy-btn__idle' }),
    icon('check', { className: 'copy-btn__done' }),
  );
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      button.toggleAttribute('data-copied', true);
      showToast('Ссылка на закупку скопирована', 'success');
      clearTimeout(resetTimer);
      resetTimer = setTimeout(() => button.toggleAttribute('data-copied', false), copiedStateMs);
    } catch {
      showToast('Не удалось скопировать ссылку', 'error');
    }
  });
  return button;
};

const sheetBar = (label, title = '') => {
  const closeButton = h(
    'button',
    { class: 'icon-btn', type: 'button', 'aria-label': 'Закрыть', onclick: () => sheet.close() },
    icon('close'),
  );
  const bar = h(
    'div',
    { class: 'sheet__bar' },
    h('span', { class: 'sheet__grip', 'aria-hidden': 'true' }),
    h(
      'span',
      { class: 'sheet__heading' },
      h('span', { class: 'law-badge' }, label),
      h('span', { class: 'sheet__bar-title', 'aria-hidden': 'true' }, title),
    ),
    closeButton,
  );
  sheet.enableDrag(bar);
  return bar;
};

const hero = (tender) => {
  const subtitle = [tender.customer.name, tender.customer.region].filter(Boolean).join(' · ');
  const countdown = tender.deadline === null ? undefined : createCountdown(tender.deadline);
  stopCountdown = countdown?.stop ?? (() => undefined);
  return h(
    'header',
    { class: 'sheet__hero' },
    h('h2', { id: 'sheet-title' }, tender.title),
    h('p', { class: 'sheet__sub' }, subtitle),
    countdown?.element,
  );
};

const revealTitleOnScroll = (bar, heading) => {
  titleObserver = new IntersectionObserver(
    ([entry]) => bar.toggleAttribute('data-scrolled', !entry.isIntersecting),
    { root: body.parentElement, rootMargin: '-72px 0px 0px 0px' },
  );
  titleObserver.observe(heading);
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
      class: 'btn btn--ghost',
      href: tender.sourceUrl,
      target: '_blank',
      rel: 'noopener noreferrer',
      'data-ripple': true,
    },
    h('span', null, h('span', { class: 'sheet__long-label' }, 'Найти в '), 'ЕИС'),
    icon('external'),
  );
  return h(
    'div',
    { class: 'sheet__actions' },
    canTakeToWork(tender) ? createWorkButton(tender) : null,
    registryLink,
    copyButton(),
  );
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

const reload = async (id) => {
  const tender = await api.tender(id);
  if (currentId === id) {
    stopLiveParts();
    renderTender(tender);
  }
};

const renderTender = (tender) => {
  const bar = sheetBar(`${lawLabel(tender.law)} · № ${tender.registryNumber}`, tender.title);
  const header = hero(tender);
  const sections = [
    header,
    verdictBlock(tender),
    createRevisionsSection(tender),
    factsGrid(tender),
    checklistSection(tender.analysis),
    risksSection(tender.analysis),
    timelineSection(tender),
    reasonsSection(tender),
    createDocumentsSection(tender, { maxFileBytes, onChanged: () => reload(tender.id) }),
    modelSection(tender),
    verificationSection(tender.analysis),
    disclaimer(),
  ].filter((section) => section !== null);
  mount(body, bar, h('div', { class: 'sheet__content' }, staggerIn(sections)), actions(tender));
  revealTitleOnScroll(bar, header.querySelector('h2'));
};

const renderLoading = () => {
  const placeholders = [180, 120, 320, 200].map((height) =>
    h('div', { class: 'sheet__skeleton', style: { height: `${height}px` } }),
  );
  mount(
    body,
    sheetBar('Загрузка…'),
    h(
      'div',
      { class: 'sheet__content' },
      h('h2', { id: 'sheet-title', class: 'visually-hidden' }, 'Загрузка закупки'),
      placeholders,
    ),
  );
};

export const openTender = async (id, { onClose, ...limits }) => {
  onClosedCallback = onClose;
  maxFileBytes = limits.maxFileBytes;
  if (currentId === id && sheet.isOpen()) {
    return;
  }
  currentId = id;
  stopLiveParts();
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
