import { h } from '../core/dom.js';

export const readinessSegments = [
  { state: 'ready', statsKey: 'ready', label: 'Готовы к подаче' },
  { state: 'gaps', statsKey: 'gaps', label: 'Есть пробелы' },
  { state: 'manual', statsKey: 'manual', label: 'Проверить вручную' },
  { state: 'not_analyzed', statsKey: 'notAnalyzed', label: 'Нужен анализ' },
  { state: 'ineligible', statsKey: 'ineligible', label: 'Не подходят' },
];

const segmentItem = ({ state, statsKey, label }, index, stats, onSelect) =>
  h(
    'li',
    { style: { '--share': String(stats[statsKey]), '--index': String(index) } },
    h(
      'button',
      {
        class: `readiness__segment readiness__segment--${state}`,
        type: 'button',
        'aria-pressed': 'false',
        'data-ripple': true,
        dataset: { state },
        onclick: () => onSelect(state),
      },
      h('strong', null, String(stats[statsKey])),
      h('span', null, label),
    ),
  );

export const createReadinessBar = ({ stats, onSelect }) => {
  const present = readinessSegments.filter(({ statsKey }) => stats[statsKey] > 0);
  const element = h(
    'ul',
    { class: 'readiness', 'aria-label': 'Фильтр по готовности' },
    present.map((segment, index) => segmentItem(segment, index, stats, onSelect)),
  );
  const highlight = (state) => {
    element.toggleAttribute('data-filtered', state !== undefined);
    for (const button of element.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset.state === state));
    }
  };
  return { element, highlight };
};
