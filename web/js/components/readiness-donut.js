import { h, s } from '../core/dom.js';
import { countUp, nextFrame } from '../core/motion.js';

const radius = 70;
const circumference = 2 * Math.PI * radius;
const strokeWidth = 18;
const gapBetweenArcs = 30;

export const readinessSegments = [
  { state: 'ready', statsKey: 'ready', label: 'Готовы к подаче', color: 'var(--lime)' },
  { state: 'gaps', statsKey: 'gaps', label: 'Есть пробелы', color: 'var(--coral)' },
  { state: 'manual', statsKey: 'manual', label: 'Проверить вручную', color: 'var(--lavender)' },
  { state: 'not_analyzed', statsKey: 'notAnalyzed', label: 'Нужен анализ', color: 'var(--cyan)' },
  { state: 'ineligible', statsKey: 'ineligible', label: 'Не подходят', color: 'var(--slate)' },
];

const createArc = (segment, index) =>
  s('circle', {
    class: 'donut__arc',
    cx: 90,
    cy: 90,
    r: radius,
    fill: 'none',
    'stroke-width': strokeWidth,
    'stroke-linecap': 'round',
    'stroke-dasharray': `0 ${circumference}`,
    dataset: { state: segment.state },
    style: { stroke: segment.color, '--index': String(index) },
  });

const layoutArcs = (arcs, stats) => {
  const total = Math.max(stats.total, 1);
  let offset = 0;
  for (const [index, segment] of readinessSegments.entries()) {
    const length = (stats[segment.statsKey] / total) * circumference;
    const visible = length > 0 ? Math.max(length - gapBetweenArcs, 0.1) : 0;
    arcs[index].setAttribute('stroke-dasharray', `${visible} ${circumference}`);
    arcs[index].setAttribute('stroke-dashoffset', `${-(offset + gapBetweenArcs / 2)}`);
    arcs[index].toggleAttribute('data-visible', length > 0);
    offset += length;
  }
};

const legendItem = (segment, stats, onSelect) =>
  h(
    'li',
    null,
    h(
      'button',
      {
        type: 'button',
        'aria-pressed': 'false',
        dataset: { state: segment.state },
        onclick: () => onSelect(segment.state),
      },
      h('span', {
        class: 'legend__swatch',
        style: { background: segment.color },
        'aria-hidden': 'true',
      }),
      h('span', { class: 'legend__label' }, segment.label),
      h('span', { class: 'legend__value' }, String(stats[segment.statsKey])),
    ),
  );

export const createReadinessDonut = ({ stats, onSelect }) => {
  const arcs = readinessSegments.map(createArc);
  const relevantCount = h('span', { class: 'donut__value' }, '0');
  const chart = h(
    'div',
    {
      class: 'donut',
      role: 'img',
      'aria-label': `Подходят ${stats.relevant} из ${stats.total} закупок`,
    },
    s('svg', { viewBox: '0 0 180 180' }, arcs),
    h(
      'div',
      { class: 'donut__center', 'aria-hidden': 'true' },
      relevantCount,
      h('span', { class: 'donut__caption' }, `подходят из ${stats.total}`),
    ),
  );
  const legendButtons = [];
  const legend = h(
    'ul',
    { class: 'legend', 'aria-label': 'Фильтр по готовности' },
    readinessSegments.map((segment) => legendItem(segment, stats, onSelect)),
  );
  legendButtons.push(...legend.querySelectorAll('button'));

  nextFrame().then(() => layoutArcs(arcs, stats));
  countUp(relevantCount, stats.relevant);

  const highlight = (state) => {
    for (const button of legendButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.state === state));
    }
    if (state === undefined) {
      delete chart.dataset.filter;
    } else {
      chart.dataset.filter = state;
    }
    for (const arc of arcs) {
      arc.toggleAttribute('data-active', arc.dataset.state === state);
    }
  };

  const element = h('div', { class: 'donut-block' }, chart, legend);
  return { element, highlight };
};
