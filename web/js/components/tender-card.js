import { h } from '../core/dom.js';
import {
  countdown,
  dateShort,
  lawLabel,
  money,
  percent,
  plural,
  time,
  unconfirmedText,
  unreadDocumentationText,
} from '../core/format.js';
import { createChecklistRing } from './checklist-ring.js';
import { highlightMatch } from './highlight.js';
import { icon } from './icons.js';
import { canTakeToWork, createWorkIconButton } from './work-button.js';

const urgentHours = 72;
const maxNotes = 2;

export const cardState = (item) =>
  item.verdict.kind === 'ineligible' ? 'ineligible' : item.readiness.state;

export const stateLabel = (item) => {
  switch (cardState(item)) {
    case 'ready':
      return 'Готово к подаче';
    case 'gaps': {
      const gaps = item.readiness.gaps;
      return `Не хватает ${gaps} ${plural(gaps, ['пункта', 'пунктов', 'пунктов'])}`;
    }
    case 'manual':
      return 'Проверить вручную';
    case 'ineligible':
      return 'Не подходит';
    default:
      return 'Нужен анализ';
  }
};

const deadlineText = (item) => {
  if (item.hoursLeft < 0) {
    return 'Подача завершена';
  }
  return item.hoursLeft < urgentHours
    ? `осталось ${countdown(item.hoursLeft)}`
    : `до ${dateShort(item.deadline)}, ${time(item.deadline)}`;
};

export const deadlinePill = (item) => {
  if (item.deadline === null) {
    return null;
  }
  const passed = item.hoursLeft < 0;
  const urgent = !passed && item.hoursLeft < urgentHours;
  return h(
    'span',
    { class: urgent ? 'deadline deadline--urgent' : 'deadline' },
    passed ? null : icon('clock'),
    deadlineText(item),
  );
};

const manualTexts = ({ attention, readiness }) => {
  const { unconfirmed, unreadPages, total } = readiness;
  const reasons = [
    unconfirmed > 0 ? unconfirmedText(unconfirmed) : '',
    unreadPages > 0 ? unreadDocumentationText(unreadPages) : '',
    total === 0 && unconfirmed === 0 ? 'В документации не найдены требования' : '',
  ];
  return [...reasons.filter(Boolean), ...attention.manual];
};

const notesOf = (item) => {
  switch (cardState(item)) {
    case 'ineligible':
      return { iconName: 'cross', label: 'Причины', texts: item.verdict.reasons };
    case 'gaps':
      return { iconName: 'cross', label: 'Чего не хватает', texts: item.attention.missing };
    case 'manual':
      return { iconName: 'eye', label: 'Проверить вручную', texts: manualTexts(item) };
    case 'ready':
      return {
        iconName: 'check',
        label: 'Готовность',
        texts: ['Обязательные пункты закрыты профилем'],
      };
    default:
      return { iconName: 'sparkles', label: 'Анализ', texts: ['Документация ещё не разобрана'] };
  }
};

export const createNotes = (item, limit = maxNotes) => {
  const { iconName, label, texts } = notesOf(item);
  const hidden = texts.length - limit;
  const rows = texts.slice(0, limit).map((text, index) => {
    const suffix = hidden > 0 && index === limit - 1 ? h('b', null, ` +${hidden}`) : null;
    return h('li', null, icon(iconName), h('span', { title: text }, text), suffix);
  });
  return h('ul', { class: 'notes', 'aria-label': label }, rows);
};

const transitionName = (id) => `card-${id.replace(/[^a-zA-Z0-9-]/g, '-')}`;

export const cardStyle = (id, index) => ({
  '--index': String(index),
  '--vt-name': transitionName(id),
});

export const tenderHref = (id) => `#/tender/${encodeURIComponent(id)}`;

const workButton = (item) => (canTakeToWork(item) ? createWorkIconButton(item) : null);

const facts = (item) =>
  h(
    'div',
    { class: 'tcard__facts' },
    h('strong', { class: 'tcard__price' }, money(item.nmckKopecks)),
    h('span', { class: 'fact' }, lawLabel(item.law)),
    item.customer.region === null ? null : h('span', { class: 'fact' }, item.customer.region),
    item.verdict.kind === 'relevant'
      ? h('span', { class: 'fact' }, `Совпадение ${percent(item.verdict.score)}`)
      : null,
    item.isRevised ? h('span', { class: 'fact' }, 'Изменена') : null,
  );

export const createTenderCard = (item, index, query = '') => {
  const state = cardState(item);
  return h(
    'article',
    { class: `tcard tone--${state}`, style: cardStyle(item.id, index) },
    h('span', { class: 'tcard__paper', 'aria-hidden': 'true' }),
    h('span', { class: 'tcard__tab' }, stateLabel(item)),
    deadlinePill(item),
    h(
      'div',
      { class: 'tcard__body', 'data-ripple': true },
      h(
        'div',
        { class: 'tcard__head' },
        createChecklistRing(state, item.readiness),
        h(
          'div',
          null,
          h(
            'h3',
            { class: 'tcard__title' },
            h(
              'a',
              { class: 'stretched', href: tenderHref(item.id) },
              highlightMatch(item.title, query),
            ),
          ),
          h(
            'p',
            { class: 'tcard__customer', title: item.customer.name },
            highlightMatch(item.customer.name, query),
          ),
        ),
      ),
      facts(item),
      h(
        'div',
        { class: 'tcard__foot' },
        createNotes(item),
        workButton(item),
        h('span', { class: 'arrow-btn', 'aria-hidden': 'true' }, icon('arrow')),
      ),
    ),
  );
};

export const createTenderRow = (item, index, query = '') => {
  const state = cardState(item);
  return h(
    'article',
    { class: `trow tone--${state}`, style: cardStyle(item.id, index), 'data-ripple': true },
    h('div', { class: 'trow__badge' }, createChecklistRing(state, item.readiness)),
    h(
      'div',
      { class: 'trow__main' },
      h(
        'h3',
        { class: 'trow__title' },
        h(
          'a',
          { class: 'stretched', href: tenderHref(item.id) },
          highlightMatch(item.title, query),
        ),
      ),
      h(
        'p',
        { class: 'trow__meta' },
        `${lawLabel(item.law)} · ${item.isRevised ? 'Изменена · ' : ''}`,
        highlightMatch(item.customer.name, query),
      ),
    ),
    createNotes(item, 1),
    h('strong', { class: 'trow__price' }, money(item.nmckKopecks)),
    deadlinePill(item) ?? h('span'),
    workButton(item) ?? h('span'),
  );
};
