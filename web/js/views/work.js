import { api } from '../api.js';
import { burstConfetti } from '../components/confetti.js';
import { createEmptyState } from '../components/empty-folder.js';
import { icon } from '../components/icons.js';
import {
  cardState,
  cardStyle,
  createNotes,
  deadlinePill,
  stateLabel,
  tenderHref,
} from '../components/tender-card.js';
import { removeFromWork } from '../components/work-button.js';
import { h, mount } from '../core/dom.js';
import { money, moneyCompact, plural } from '../core/format.js';
import { viewTransition } from '../core/motion.js';
import { shortlist, stages } from '../core/shortlist.js';

const advanceLabels = { study: 'Готовить заявку', prepare: 'Отметить поданной' };
const dragType = 'text/plain';

const stageIndex = (id) => stages.findIndex((stage) => stage.value === shortlist.stageOf(id));

const isSubmitted = (item) => shortlist.stageOf(item.id) === 'submitted';

const byDeadline = (left, right) =>
  (left.deadline ?? '9999').localeCompare(right.deadline ?? '9999');

const moveTo = (id, stage, origin) => {
  if (shortlist.stageOf(id) === stage) {
    return;
  }
  shortlist.set(id, stage);
  if (stage === 'submitted') {
    burstConfetti(origin);
  }
};

const advanceButton = (item) => {
  const index = stageIndex(item.id);
  const next = stages[index + 1];
  if (next === undefined) {
    return h('span', { class: 'wcard__done' }, icon('clock'), 'Ждём итогов');
  }
  return h(
    'button',
    {
      class: 'btn btn--dark wcard__next',
      type: 'button',
      'data-ripple': true,
      onclick: (event) => {
        const bounds = event.currentTarget.getBoundingClientRect();
        moveTo(item.id, next.value, { x: bounds.left + bounds.width / 2, y: bounds.top });
      },
    },
    advanceLabels[stages[index].value],
    icon('chevronRight'),
  );
};

const backButton = (item) => {
  const previous = stages[stageIndex(item.id) - 1];
  return previous === undefined
    ? null
    : h(
        'button',
        {
          class: 'work-btn work-btn--icon',
          type: 'button',
          'aria-label': `Вернуть на этап «${previous.label}»: ${item.title}`,
          onclick: () => moveTo(item.id, previous.value),
        },
        icon('chevronLeft'),
      );
};

const removeButton = (item) =>
  h(
    'button',
    {
      class: 'work-btn work-btn--icon',
      type: 'button',
      'aria-label': `Убрать из работы: ${item.title}`,
      onclick: () => removeFromWork(item.id),
    },
    icon('close'),
  );

const workCard = (item, index) => {
  const card = h(
    'article',
    {
      class: `tcard tcard--work tone--${cardState(item)}`,
      style: cardStyle(item.id, index),
      draggable: 'true',
      ondragstart: (event) => {
        event.dataTransfer.setData(dragType, item.id);
        event.dataTransfer.effectAllowed = 'move';
        card.toggleAttribute('data-dragging', true);
      },
      ondragend: () => card.toggleAttribute('data-dragging', false),
    },
    h('span', { class: 'tcard__paper', 'aria-hidden': 'true' }),
    h('span', { class: 'tcard__tab' }, isSubmitted(item) ? 'Заявка подана' : stateLabel(item)),
    h(
      'div',
      { class: 'tcard__body' },
      h(
        'h3',
        { class: 'tcard__title' },
        h('a', { class: 'stretched', href: tenderHref(item.id), draggable: 'false' }, item.title),
      ),
      h(
        'div',
        { class: 'tcard__facts' },
        h('strong', { class: 'tcard__price' }, money(item.nmckKopecks)),
        deadlinePill(item),
      ),
      createNotes(item, 1),
      h(
        'div',
        { class: 'wcard__actions' },
        backButton(item),
        advanceButton(item),
        removeButton(item),
      ),
    ),
  );
  return card;
};

const column = (stage, items) => {
  const titleId = `stage-${stage.value}`;
  const element = h(
    'section',
    {
      class: 'stage',
      'aria-labelledby': titleId,
      ondragover: (event) => {
        event.preventDefault();
        element.toggleAttribute('data-over', true);
      },
      ondragleave: (event) => {
        if (!element.contains(event.relatedTarget)) {
          element.toggleAttribute('data-over', false);
        }
      },
      ondrop: (event) => {
        event.preventDefault();
        element.toggleAttribute('data-over', false);
        const id = event.dataTransfer.getData(dragType);
        if (shortlist.has(id)) {
          moveTo(id, stage.value, { x: event.clientX, y: event.clientY });
        }
      },
    },
    h(
      'h2',
      { class: 'stage__title', id: titleId },
      stage.label,
      h('span', { class: 'stage__count' }, String(items.length)),
    ),
    items.length === 0
      ? h('p', { class: 'stage__empty' }, 'Пока пусто')
      : items.map((item, index) => workCard(item, index)),
  );
  return element;
};

const emptyBoard = () =>
  createEmptyState({
    title: 'Пока ничего не взято',
    text: 'Нажмите на закладку у закупки в подборке, и её папка появится здесь.',
    action: h('a', { class: 'btn btn--primary', href: '#/' }, 'Открыть подборку'),
  });

const errorState = (message, onRetry) =>
  h(
    'div',
    { class: 'empty', role: 'alert' },
    h('h2', null, 'Не удалось загрузить закупки'),
    h('p', null, message),
    h('button', { class: 'btn btn--primary', type: 'button', onclick: onRetry }, 'Повторить'),
  );

const summaryText = (items) => {
  if (items.length === 0) {
    return 'Закупки, в которых вы решили участвовать';
  }
  const sum = items.reduce((total, item) => total + (item.nmckKopecks ?? 0), 0);
  const noun = plural(items.length, ['закупка', 'закупки', 'закупок']);
  return `${items.length} ${noun} на ${moneyCompact(sum)}. Список хранится в этом браузере.`;
};

export const renderWork = async (container) => {
  const summary = h('p', { 'aria-live': 'polite' });
  const board = h('div', null, h('div', { class: 'skeleton', style: { height: '360px' } }));
  let tenders = [];

  const render = () => {
    const items = tenders.filter((item) => shortlist.has(item.id)).sort(byDeadline);
    summary.textContent = summaryText(items);
    board.className = items.length === 0 ? '' : 'board';
    if (items.length === 0) {
      mount(board, emptyBoard());
      return;
    }
    const inStage = (stage) => items.filter((item) => shortlist.stageOf(item.id) === stage.value);
    mount(
      board,
      stages.map((stage) => column(stage, inStage(stage))),
    );
  };

  const load = async () => {
    try {
      tenders = await api.tenders(shortlist.ids());
      render();
    } catch (error) {
      mount(board, errorState(error.message, load));
    }
  };

  mount(
    container,
    h(
      'div',
      { class: 'page' },
      h('header', { class: 'page-head' }, h('div', null, h('h1', null, 'В работе'), summary)),
      board,
    ),
  );
  const isLoaded = (id) => tenders.some((tender) => tender.id === id);

  await load();
  return shortlist.subscribe(() => {
    if (shortlist.ids().every(isLoaded)) {
      viewTransition(render, { className: 'vt-list' });
    } else {
      load();
    }
  });
};
