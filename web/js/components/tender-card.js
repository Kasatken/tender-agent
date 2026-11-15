import { h } from '../core/dom.js';
import { countdown, dateShort, lawLabel, money, plural, time } from '../core/format.js';
import { icon } from './icons.js';
import { createScoreRing } from './score-ring.js';

const urgentHours = 72;

export const cardState = (item) =>
  item.verdict.kind === 'ineligible' ? 'ineligible' : item.readiness.state;

const tabLabel = (item) => {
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

const deadlinePill = (item) => {
  if (item.deadline === null) {
    return null;
  }
  if (item.hoursLeft < 0) {
    return h('span', { class: 'tcard__deadline' }, 'Подача завершена');
  }
  if (item.hoursLeft < urgentHours) {
    return h(
      'span',
      { class: 'tcard__deadline tcard__deadline--urgent' },
      icon('clock'),
      `осталось ${countdown(item.hoursLeft)}`,
    );
  }
  return h(
    'span',
    { class: 'tcard__deadline' },
    icon('clock'),
    `до ${dateShort(item.deadline)}, ${time(item.deadline)}`,
  );
};

const checklistProgress = ({ covered, total }) => {
  if (total === 0) {
    return h(
      'div',
      { class: 'progress' },
      h('span', { class: 'progress__label' }, 'Документация ещё не разобрана'),
    );
  }
  const fill = h('div', {
    class: 'progress__fill',
    style: { '--progress': String(covered / total) },
  });
  return h(
    'div',
    { class: 'progress' },
    h(
      'span',
      { class: 'progress__label' },
      h('span', null, 'Чек-лист'),
      h('span', null, `${covered} из ${total} есть`),
    ),
    h('div', { class: 'progress__track', 'aria-hidden': 'true' }, fill),
  );
};

const ineligibilityReasons = (item) =>
  h(
    'ul',
    { class: 'reasons' },
    item.verdict.reasons.slice(0, 2).map((reason) => h('li', null, reason)),
  );

const facts = (item) =>
  h(
    'div',
    { class: 'tcard__facts' },
    h('span', { class: 'fact' }, lawLabel(item.law)),
    h('span', { class: 'fact' }, money(item.nmckKopecks)),
    item.customer.region === null ? null : h('span', { class: 'fact' }, item.customer.region),
  );

const transitionName = (id) => `card-${id.replace(/[^a-zA-Z0-9-]/g, '-')}`;

export const createTenderCard = (item, index) => {
  const state = cardState(item);
  const footer =
    state === 'ineligible' ? ineligibilityReasons(item) : checklistProgress(item.readiness);
  const heading = h(
    'div',
    { class: 'tcard__head' },
    createScoreRing(item.verdict.score),
    h(
      'div',
      null,
      h('h3', { class: 'tcard__title' }, item.title),
      h('p', { class: 'tcard__customer' }, item.customer.name),
    ),
  );
  const arrow = h('span', { class: 'arrow-btn', 'aria-hidden': 'true' }, icon('arrow'));

  return h(
    'a',
    {
      class: `tcard tcard--${state}`,
      href: `#/tender/${encodeURIComponent(item.id)}`,
      style: { '--index': String(index), '--vt-name': transitionName(item.id) },
    },
    h('span', { class: 'tcard__tab' }, tabLabel(item)),
    deadlinePill(item),
    h(
      'div',
      { class: 'tcard__body', 'data-ripple': true },
      heading,
      facts(item),
      h('div', { class: 'tcard__foot' }, footer, arrow),
    ),
  );
};
