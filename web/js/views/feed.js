import { api } from '../api.js';
import { createEmptyState } from '../components/empty-folder.js';
import { icon } from '../components/icons.js';
import { createReadinessBar } from '../components/readiness-bar.js';
import { createSegmented } from '../components/segmented.js';
import { createTenderCard, createTenderRow } from '../components/tender-card.js';
import { showToast } from '../components/toast.js';
import { h, mount } from '../core/dom.js';
import { moneyCompact, percent, plural } from '../core/format.js';
import { animate, countUp, easeOut, viewTransition } from '../core/motion.js';
import { local, session } from '../core/storage.js';

const filters = {
  law: 'all',
  onlyRelevant: false,
  query: '',
  readiness: undefined,
  sort: 'score',
  layout: local.get('feed-layout') === 'rows' ? 'rows' : 'cards',
};

const searchDebounceMs = 250;
const pageSize = 40;
const tenderForms = ['закупка', 'закупки', 'закупок'];

const overviewRequest = (offset) => ({
  show: filters.onlyRelevant ? 'relevant' : 'all',
  sort: filters.sort,
  limit: pageSize,
  offset,
  ...(filters.law === 'all' ? {} : { law: filters.law }),
  ...(filters.readiness === undefined ? {} : { state: filters.readiness }),
  ...(filters.query.trim() === '' ? {} : { q: filters.query.trim() }),
});

const countText = (shown, total) => {
  const all = `${total} ${plural(total, tenderForms)}`;
  return shown < total ? `Показано ${shown} из ${total}` : all;
};

const pageHeader = () =>
  h(
    'header',
    { class: 'page-head' },
    h(
      'div',
      null,
      h('h1', null, 'Подборка закупок'),
      h('p', null, 'Что подходит компании, чего не хватает и когда подавать заявку'),
    ),
    h(
      'a',
      { class: 'btn btn--ghost', href: '#/profile', 'data-ripple': true },
      'Настроить профиль',
    ),
  );

const collapse = async (element) => {
  const from = { height: `${element.offsetHeight}px`, opacity: 1 };
  const to = { height: '0px', opacity: 0, paddingBlock: '0px', marginBottom: '-24px' };
  element.style.setProperty('overflow', 'hidden');
  await animate(element, [from, to], { duration: 260, easing: easeOut });
  element.remove();
};

const demoBanner = () => {
  if (session.get('demo-banner') === 'hidden') {
    return null;
  }
  const banner = h(
    'aside',
    { class: 'banner' },
    icon('info'),
    h(
      'p',
      null,
      h('strong', null, 'Демо-данные. '),
      'Источник ЕИС ещё не подключён. ',
      'Закупки сгенерированы, а подбор и проверка цитат настоящие.',
    ),
  );
  const close = h(
    'button',
    {
      class: 'icon-btn banner__close',
      type: 'button',
      'aria-label': 'Скрыть уведомление',
      onclick: () => {
        session.set('demo-banner', 'hidden');
        collapse(banner);
      },
    },
    icon('close'),
  );
  banner.append(close);
  return banner;
};

const summaryFact = (label, value, { caption, tone } = {}) =>
  h(
    'div',
    { class: tone === undefined ? 'summary__fact' : `summary__fact summary__fact--${tone}` },
    h('dt', null, label),
    h('dd', null, value, caption === undefined ? null : h('small', null, caption)),
  );

const summaryPanel = (stats, readinessBar) => {
  const relevant = h('strong', null, '0');
  const nmck = h('span', null, moneyCompact(0));
  const closing = h('span', null, '0');
  const { total, verified } = stats.citations;
  countUp(relevant, stats.relevant);
  countUp(nmck, stats.relevantNmckKopecks, { format: moneyCompact, duration: 1100 });
  countUp(closing, stats.closingIn72h);
  const noun = plural(stats.relevant, ['подходит', 'подходят', 'подходят']);
  return h(
    'section',
    { class: 'panel summary', 'aria-label': 'Сводка по подборке' },
    h(
      'div',
      { class: 'summary__top' },
      h('p', { class: 'summary__lead' }, relevant, h('span', null, `${noun} из ${stats.total}`)),
      h(
        'dl',
        { class: 'summary__facts' },
        summaryFact('На сумму', nmck),
        summaryFact('Закрываются за 72 часа', closing, {
          tone: stats.closingIn72h > 0 ? 'alert' : undefined,
        }),
        summaryFact('Цитаты подтверждены', total === 0 ? '—' : percent(verified / total), {
          caption: `${verified} из ${total}`,
          tone: 'ok',
        }),
      ),
    ),
    readinessBar,
  );
};

const emptyState = (onReset) =>
  createEmptyState({
    title: 'В папке пусто',
    text: 'По этим фильтрам закупок нет. Измените запрос или сбросьте фильтры.',
    action: h(
      'button',
      { class: 'btn btn--ghost', type: 'button', onclick: onReset },
      'Сбросить фильтры',
    ),
  });

const errorState = (message, onRetry) =>
  h(
    'div',
    { class: 'empty', role: 'alert' },
    h('h2', null, 'Не удалось загрузить подборку'),
    h('p', null, message),
    h('button', { class: 'btn btn--primary', type: 'button', onclick: onRetry }, 'Повторить'),
  );

const folderSkeletons = (count) =>
  Array.from({ length: count }, () =>
    h('div', { class: 'skeleton-folder' }, h('div', { class: 'skeleton' })),
  );

export const renderFeed = async (container, { meta }) => {
  const overviewSlot = h('div', null, h('div', { class: 'skeleton', style: { height: '200px' } }));
  const cardsSlot = h('div', { class: 'cards', 'aria-busy': 'true' }, folderSkeletons(4));
  const moreSlot = h('div', { class: 'more' });
  const resultCount = h('p', { class: 'result-count', 'aria-live': 'polite' });
  let items = [];
  let total = 0;
  let renderedStats = '';
  let readinessBar;
  let requestNumber = 0;
  let searchTimer;

  const createCards = (tenders, { entrance }) => {
    const createItem = filters.layout === 'rows' ? createTenderRow : createTenderCard;
    return tenders.map((item, index) => {
      const card = createItem(item, index, filters.query);
      card.classList.toggle('enter', entrance);
      return card;
    });
  };

  const renderProgress = () => {
    resultCount.textContent = countText(items.length, total);
    const rest = total - items.length;
    const button = h(
      'button',
      { class: 'btn btn--ghost', type: 'button', 'data-ripple': true, onclick: loadMore },
      `Показать ещё ${Math.min(rest, pageSize)}`,
    );
    mount(moreSlot, rest > 0 && items.length > 0 ? button : null);
  };

  const renderCards = ({ entrance }) => {
    cardsSlot.removeAttribute('aria-busy');
    cardsSlot.classList.toggle('cards--rows', filters.layout === 'rows');
    renderProgress();
    mount(
      cardsSlot,
      items.length === 0 ? emptyState(resetFilters) : createCards(items, { entrance }),
    );
  };

  const morphCards = () => {
    viewTransition(() => renderCards({ entrance: false }), { className: 'vt-list' });
  };

  const selectReadiness = (state) => {
    filters.readiness = filters.readiness === state ? undefined : state;
    readinessBar.highlight(filters.readiness);
    load();
  };

  const renderOverview = (stats) => {
    const statsKey = JSON.stringify(stats);
    if (statsKey === renderedStats) {
      return;
    }
    renderedStats = statsKey;
    readinessBar = createReadinessBar({ stats, onSelect: selectReadiness });
    readinessBar.highlight(filters.readiness);
    mount(overviewSlot, summaryPanel(stats, readinessBar.element));
  };

  const load = async () => {
    const current = ++requestNumber;
    const isFirstLoad = renderedStats === '';
    try {
      const page = await api.overview(overviewRequest(0));
      if (current !== requestNumber) {
        return;
      }
      ({ items, total } = page);
      renderOverview(page.stats);
      if (isFirstLoad) {
        renderCards({ entrance: true });
      } else {
        morphCards();
      }
    } catch (error) {
      if (current === requestNumber) {
        mount(moreSlot);
        mount(cardsSlot, errorState(error.message, load));
      }
    }
  };

  const loadMore = async (event) => {
    const button = event.currentTarget;
    const current = ++requestNumber;
    button.disabled = true;
    try {
      const page = await api.overview(overviewRequest(items.length));
      if (current !== requestNumber) {
        return;
      }
      const known = new Set(items.map((item) => item.id));
      const added = page.items.filter((item) => !known.has(item.id));
      const cards = createCards(added, { entrance: true });
      items = [...items, ...added];
      total = added.length === 0 ? items.length : page.total;
      cardsSlot.append(...cards);
      renderProgress();
      cards[0]?.querySelector('a')?.focus({ preventScroll: true });
    } catch (error) {
      if (current === requestNumber) {
        button.disabled = false;
        showToast(error.message, 'error');
      }
    }
  };

  const searchInput = h('input', {
    class: 'input',
    type: 'search',
    placeholder: 'Название, заказчик или номер',
    'aria-label': 'Поиск по закупкам',
    'aria-keyshortcuts': '/',
    value: filters.query,
    oninput: (event) => {
      filters.query = event.target.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(load, searchDebounceMs);
    },
  });

  const relevantToggle = h(
    'button',
    {
      class: 'chip-toggle',
      type: 'button',
      'aria-pressed': String(filters.onlyRelevant),
      'data-ripple': true,
      onclick: () => {
        filters.onlyRelevant = !filters.onlyRelevant;
        relevantToggle.setAttribute('aria-pressed', String(filters.onlyRelevant));
        load();
      },
    },
    icon('check'),
    'Только подходящие',
  );

  const lawControl = createSegmented({
    label: 'Закон',
    value: filters.law,
    options: [
      { value: 'all', label: 'Все' },
      { value: '44-FZ', label: '44-ФЗ' },
      { value: '223-FZ', label: '223-ФЗ' },
    ],
    onChange: (law) => {
      filters.law = law;
      load();
    },
  });

  const sortControl = createSegmented({
    label: 'Сортировка',
    value: filters.sort,
    options: [
      { value: 'score', label: 'Совпадение' },
      { value: 'deadline', label: 'Срок' },
      { value: 'price', label: 'НМЦК' },
    ],
    onChange: (sort) => {
      filters.sort = sort;
      load();
    },
  });

  const layoutControl = createSegmented({
    label: 'Вид списка',
    value: filters.layout,
    options: [
      { value: 'cards', label: 'Папки', icon: 'grid' },
      { value: 'rows', label: 'Компактный список', icon: 'rows' },
    ],
    onChange: (layout) => {
      filters.layout = layout;
      local.set('feed-layout', layout);
      morphCards();
    },
  });

  const resetFilters = () => {
    filters.query = '';
    filters.readiness = undefined;
    filters.onlyRelevant = false;
    searchInput.value = '';
    lawControl.select('all');
    relevantToggle.setAttribute('aria-pressed', 'false');
    readinessBar?.highlight(undefined);
    load();
  };

  const focusSearchOnSlash = (event) => {
    const typing = event.target.closest?.('input, textarea, select, [contenteditable]');
    if (event.key === '/' && typing === null) {
      event.preventDefault();
      searchInput.focus();
    }
  };
  document.addEventListener('keydown', focusSearchOnSlash);

  const search = h(
    'label',
    { class: 'search' },
    icon('search'),
    searchInput,
    h('span', { class: 'kbd', 'aria-hidden': 'true' }, '/'),
  );

  mount(
    container,
    h(
      'div',
      { class: 'page' },
      pageHeader(),
      meta.demo ? demoBanner() : null,
      overviewSlot,
      h('div', { class: 'toolbar' }, lawControl, relevantToggle, search),
      h(
        'div',
        { class: 'list-head' },
        resultCount,
        h('div', { class: 'list-head__controls' }, sortControl, layoutControl),
      ),
      cardsSlot,
      moreSlot,
    ),
  );
  await load();

  return () => {
    clearTimeout(searchTimer);
    document.removeEventListener('keydown', focusSearchOnSlash);
  };
};
