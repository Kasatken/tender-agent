import { api } from '../api.js';
import { createReadinessDonut } from '../components/readiness-donut.js';
import { icon } from '../components/icons.js';
import { createSegmented } from '../components/segmented.js';
import { cardState, createTenderCard } from '../components/tender-card.js';
import { h, mount } from '../core/dom.js';
import { moneyCompact, percent, plural } from '../core/format.js';
import { countUp, viewTransition } from '../core/motion.js';
import { session } from '../core/storage.js';

const filters = {
  law: 'all',
  onlyRelevant: false,
  query: '',
  readiness: undefined,
  sort: 'score',
};

const searchDebounceMs = 250;

const sorters = {
  score: (left, right) => right.verdict.score - left.verdict.score,
  deadline: (left, right) => (left.deadline ?? '9999').localeCompare(right.deadline ?? '9999'),
  price: (left, right) => (right.nmckKopecks ?? 0) - (left.nmckKopecks ?? 0),
};

const visibleItems = (items) =>
  items
    .filter((item) => filters.readiness === undefined || cardState(item) === filters.readiness)
    .sort(sorters[filters.sort]);

const overviewRequest = () => ({
  show: filters.onlyRelevant ? 'relevant' : 'all',
  limit: 200,
  ...(filters.law === 'all' ? {} : { law: filters.law }),
  ...(filters.query.trim() === '' ? {} : { q: filters.query.trim() }),
});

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
      'Источник ЕИС ещё не подключён, поэтому закупки сгенерированы. ',
      'Подбор, проверка цитат и чек-листы работают по-настоящему.',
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
        banner.remove();
      },
    },
    icon('close'),
  );
  banner.append(close);
  return banner;
};

const metricTile = ({ label, value, caption, tone }) =>
  h(
    'div',
    {
      class: tone === undefined ? 'metric-tile metric' : `metric-tile metric metric-tile--${tone}`,
    },
    h('span', { class: 'metric__label' }, label),
    value,
    caption === undefined ? null : h('span', { class: 'metric__label' }, caption),
  );

const metricsPanel = (stats, meta) => {
  const nmck = h('span', { class: 'metric__value' }, moneyCompact(0));
  const closing = h('span', { class: 'metric__value' }, '0');
  const { total, verified } = meta.verification;
  countUp(nmck, stats.relevantNmckKopecks, { format: moneyCompact, duration: 1100 });
  countUp(closing, stats.closingIn72h);
  return h(
    'section',
    { class: 'panel metrics', 'aria-label': 'Ключевые показатели' },
    h(
      'div',
      { class: 'metric' },
      h('span', { class: 'metric__label' }, 'НМЦК подходящих закупок'),
      nmck,
    ),
    h(
      'div',
      { class: 'metric-row' },
      metricTile({
        label: 'Закрываются за 72 часа',
        value: closing,
        tone: stats.closingIn72h > 0 ? 'alert' : undefined,
      }),
      metricTile({
        label: 'Цитаты подтверждены',
        value: h('span', { class: 'metric__value' }, total === 0 ? '—' : percent(verified / total)),
        caption: `${verified} из ${total}, остальные отброшены`,
        tone: 'ok',
      }),
    ),
  );
};

const emptyState = (onReset) =>
  h(
    'div',
    { class: 'empty enter' },
    h('h2', null, 'Ничего не нашлось'),
    h('p', null, 'Попробуйте другой запрос или сбросьте фильтры.'),
    h('button', { class: 'btn btn--ghost', type: 'button', onclick: onReset }, 'Сбросить фильтры'),
  );

const errorState = (message, onRetry) =>
  h(
    'div',
    { class: 'empty', role: 'alert' },
    h('h2', null, 'Не удалось загрузить подборку'),
    h('p', null, message),
    h('button', { class: 'btn btn--primary', type: 'button', onclick: onRetry }, 'Повторить'),
  );

const skeletons = (count, height) =>
  Array.from({ length: count }, () => h('div', { class: 'skeleton', style: { height } }));

export const renderFeed = async (container, { meta }) => {
  const overviewSlot = h('div', { class: 'overview' }, skeletons(2, '260px'));
  const cardsSlot = h('div', { class: 'cards', 'aria-busy': 'true' }, skeletons(4, '260px'));
  const resultCount = h('p', { class: 'result-count', 'aria-live': 'polite' });
  let latest;
  let renderedStats = '';
  let donut;
  let requestNumber = 0;
  let searchTimer;

  const renderCards = ({ entrance }) => {
    const items = visibleItems(latest.items);
    const noun = plural(items.length, ['закупка', 'закупки', 'закупок']);
    resultCount.textContent = `${items.length} ${noun}`;
    cardsSlot.removeAttribute('aria-busy');
    if (items.length === 0) {
      mount(cardsSlot, emptyState(resetFilters));
      return;
    }
    const cards = items.map((item, index) => createTenderCard(item, index));
    if (entrance) {
      cards.forEach((card) => card.classList.add('enter'));
    }
    mount(cardsSlot, cards);
  };

  const morphCards = () => {
    viewTransition(() => renderCards({ entrance: false }), { className: 'vt-list' });
  };

  const selectReadiness = (state) => {
    filters.readiness = filters.readiness === state ? undefined : state;
    donut.highlight(filters.readiness);
    morphCards();
  };

  const renderOverview = () => {
    const statsKey = JSON.stringify(latest.stats);
    if (statsKey === renderedStats) {
      return;
    }
    renderedStats = statsKey;
    donut = createReadinessDonut({ stats: latest.stats, onSelect: selectReadiness });
    donut.highlight(filters.readiness);
    const donutPanel = h(
      'section',
      { class: 'panel', 'aria-labelledby': 'overview-title' },
      h('h2', { class: 'panel__title', id: 'overview-title' }, 'Готовность по подборке'),
      donut.element,
    );
    mount(overviewSlot, donutPanel, metricsPanel(latest.stats, meta));
  };

  const load = async () => {
    const current = ++requestNumber;
    const isFirstLoad = latest === undefined;
    try {
      const data = await api.overview(overviewRequest());
      if (current !== requestNumber) {
        return;
      }
      latest = data;
      renderOverview();
      if (isFirstLoad) {
        renderCards({ entrance: true });
      } else {
        morphCards();
      }
    } catch (error) {
      if (current === requestNumber) {
        mount(cardsSlot, errorState(error.message, load));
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
      morphCards();
    },
  });

  const resetFilters = () => {
    filters.query = '';
    filters.readiness = undefined;
    filters.onlyRelevant = false;
    searchInput.value = '';
    relevantToggle.setAttribute('aria-pressed', 'false');
    donut?.highlight(undefined);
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
      h('div', { class: 'list-head' }, resultCount, sortControl),
      cardsSlot,
    ),
  );
  await load();

  return () => {
    clearTimeout(searchTimer);
    document.removeEventListener('keydown', focusSearchOnSlash);
  };
};
