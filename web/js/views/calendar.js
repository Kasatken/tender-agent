import { api } from '../api.js';
import { createEmptyState } from '../components/empty-folder.js';
import { icon } from '../components/icons.js';
import { h, mount } from '../core/dom.js';
import {
  dayKey,
  dayNumber,
  monthTitle,
  plural,
  time,
  weekday,
  weekdayFull,
} from '../core/format.js';

const dayMs = 24 * 3_600_000;
const daysBeforeFirstEvent = 2;
const daysAfterLastEvent = 3;
const minimumDaysAhead = 20;

const dateFromKey = (key) => new Date(`${key}T12:00:00+03:00`);

const groupByDay = (events) => {
  const groups = new Map();
  for (const event of events) {
    const key = dayKey(new Date(event.at));
    groups.set(key, [...(groups.get(key) ?? []), event]);
  }
  return groups;
};

const buildDayRange = (todayKey, eventKeys) => {
  const firstEventKey = eventKeys[0] ?? todayKey;
  const lastEventKey = eventKeys.at(-1) ?? todayKey;
  const firstKey = firstEventKey < todayKey ? firstEventKey : todayKey;
  const start = dateFromKey(firstKey).getTime() - daysBeforeFirstEvent * dayMs;
  const end = Math.max(
    dateFromKey(lastEventKey).getTime() + daysAfterLastEvent * dayMs,
    dateFromKey(todayKey).getTime() + minimumDaysAhead * dayMs,
  );
  const days = [];
  for (let moment = start; moment <= end; moment += dayMs) {
    days.push(dayKey(new Date(moment)));
  }
  return days;
};

const isWeekend = (date) => ['сб', 'вс'].includes(weekday(date).toLowerCase());

const relativeDay = (key, todayKey) => {
  const distance = Math.round((dateFromKey(key) - dateFromKey(todayKey)) / dayMs);
  if (distance === 0) {
    return 'сегодня';
  }
  if (distance === 1) {
    return 'завтра';
  }
  const days = Math.abs(distance);
  const text = `${days} ${plural(days, ['день', 'дня', 'дней'])}`;
  return distance > 0 ? `через ${text}` : `${text} назад`;
};

const eventsLabel = (count) => `${count} ${plural(count, ['срок', 'срока', 'сроков'])}`;

const eventCard = (event) => {
  const classes = [
    'event',
    `event--${event.kind}`,
    `event--${event.readiness}`,
    event.past ? 'event--past' : '',
  ];
  return h(
    'a',
    {
      class: classes.filter(Boolean).join(' '),
      href: `#/tender/${encodeURIComponent(event.tenderId)}`,
      'data-ripple': true,
    },
    h('span', { class: 'event__time' }, time(event.at)),
    h(
      'span',
      null,
      h('span', { class: 'event__title' }, event.title),
      h('span', { class: 'event__kind' }, `${event.label} · ${event.customer}`),
    ),
    icon('arrow'),
  );
};

const dayButton = ({ key, todayKey, selectedKey, events, onSelect }) => {
  const count = events.length;
  const date = dateFromKey(key);
  const isToday = key === todayKey;
  const labelParts = [weekdayFull(date), String(dayNumber(date))];
  if (isToday) {
    labelParts.push('сегодня');
  }
  if (count > 0) {
    labelParts.push(eventsLabel(count));
  }
  const dots =
    count === 0
      ? null
      : h(
          'span',
          { class: 'day__dots', 'aria-hidden': 'true' },
          events.slice(0, 3).map((event) => h('span', { class: `tone--${event.readiness}` })),
        );
  const classes = [
    'day',
    isToday ? 'day--today' : '',
    key < todayKey ? 'day--past' : '',
    isWeekend(date) ? 'day--weekend' : '',
  ];
  return h(
    'button',
    {
      type: 'button',
      class: classes.filter(Boolean).join(' '),
      'aria-pressed': String(key === selectedKey),
      'aria-label': labelParts.join(', '),
      'data-ripple': true,
      dataset: { key },
      onclick: () => onSelect(key),
    },
    h('span', { class: 'day__number' }, String(dayNumber(date))),
    h('span', { class: 'day__weekday' }, weekday(date)),
    dots,
  );
};

const agendaGroup = ({ key, events, selectedKey, todayKey }) => {
  const date = dateFromKey(key);
  const classes = key === selectedKey ? 'agenda__group agenda__group--selected' : 'agenda__group';
  return h(
    'section',
    {
      class: `${classes} enter`,
      id: `day-${key}`,
      'aria-label': `${dayNumber(date)}, ${weekdayFull(date)}`,
    },
    h(
      'p',
      { class: 'agenda__date' },
      h('strong', null, String(dayNumber(date))),
      weekdayFull(date),
      h('span', { class: 'agenda__relative' }, relativeDay(key, todayKey)),
    ),
    h('div', { class: 'agenda__events' }, events.map(eventCard)),
  );
};

const pageSummary = (shown, total) => {
  const summary = 'Подача заявок, разъяснения и итоги по подходящим закупкам';
  return shown < total
    ? `${summary}. Показаны ближайшие ${eventsLabel(shown)} из ${total}`
    : summary;
};

const emptyAgenda = () =>
  createEmptyState({
    title: 'Сроков нет',
    text: 'Когда в подборке появятся закупки, их сроки будут здесь.',
  });

export const renderCalendar = async (container) => {
  const page = h(
    'div',
    { class: 'page' },
    h('div', { class: 'skeleton', style: { height: '420px' } }),
  );
  mount(container, page);

  let events;
  let total;
  try {
    ({ events, total } = await api.calendar());
  } catch (error) {
    mount(
      page,
      h(
        'div',
        { class: 'empty', role: 'alert' },
        h('h2', null, 'Не удалось загрузить сроки'),
        h('p', null, error.message),
      ),
    );
    return undefined;
  }

  const groups = groupByDay(events);
  const eventKeys = [...groups.keys()].sort();
  const todayKey = dayKey(new Date());
  const days = buildDayRange(todayKey, eventKeys);
  let selectedKey = eventKeys.find((key) => key >= todayKey) ?? todayKey;

  const monthHeading = h('h2', { 'aria-live': 'polite' });
  const strip = h('div', { class: 'days', role: 'group', 'aria-label': 'Дни' });
  const note = h('p', { class: 'result-count' });
  const agenda = h('div', { class: 'agenda' });

  const renderStrip = () => {
    monthHeading.textContent = monthTitle(dateFromKey(selectedKey));
    const buttons = days.map((key) =>
      dayButton({
        key,
        todayKey,
        selectedKey,
        events: groups.get(key) ?? [],
        onSelect: (next) => select(next),
      }),
    );
    mount(strip, buttons);
  };

  const renderNote = () => {
    const count = groups.get(selectedKey)?.length ?? 0;
    const day = dayNumber(dateFromKey(selectedKey));
    note.textContent =
      count === 0
        ? `${day}-го сроков нет. Ниже все сроки по подходящим закупкам.`
        : `${eventsLabel(count)} в выбранный день`;
  };

  const renderAgenda = () => {
    if (eventKeys.length === 0) {
      mount(agenda, emptyAgenda());
      return;
    }
    mount(
      agenda,
      eventKeys.map((key) => agendaGroup({ key, events: groups.get(key), selectedKey, todayKey })),
    );
  };

  const highlightSelection = () => {
    for (const button of strip.querySelectorAll('.day')) {
      button.setAttribute('aria-pressed', String(button.dataset.key === selectedKey));
    }
    for (const group of agenda.querySelectorAll('.agenda__group')) {
      const isSelected = group.id === `day-${selectedKey}`;
      group.classList.toggle('agenda__group--selected', isSelected);
      group.classList.remove('agenda__group--flash', 'enter');
      if (isSelected) {
        void group.offsetWidth;
        group.classList.add('agenda__group--flash');
      }
    }
    monthHeading.textContent = monthTitle(dateFromKey(selectedKey));
    renderNote();
  };

  const select = (key) => {
    selectedKey = key;
    highlightSelection();
    const button = strip.querySelector(`[data-key="${key}"]`);
    button?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
    button?.focus({ preventScroll: true });
    document.getElementById(`day-${key}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };

  const shiftWeek = (direction) => {
    const index = days.indexOf(selectedKey);
    const target = Math.min(Math.max(index + direction * 7, 0), days.length - 1);
    select(days[target]);
  };

  const weekButton = (direction, label, iconName) =>
    h(
      'button',
      {
        class: 'icon-btn',
        type: 'button',
        'aria-label': label,
        onclick: () => shiftWeek(direction),
      },
      icon(iconName),
    );

  mount(
    page,
    h(
      'header',
      { class: 'page-head' },
      h('div', null, h('h1', null, 'Сроки'), h('p', null, pageSummary(events.length, total))),
    ),
    h(
      'div',
      { class: 'cal-head' },
      monthHeading,
      h(
        'button',
        {
          class: 'btn btn--ghost',
          type: 'button',
          'data-ripple': true,
          onclick: () => select(todayKey),
        },
        'Сегодня',
      ),
      weekButton(-1, 'Неделя назад', 'chevronLeft'),
      weekButton(1, 'Неделя вперёд', 'chevronRight'),
    ),
    strip,
    note,
    agenda,
  );
  renderStrip();
  renderAgenda();
  renderNote();
  strip
    .querySelector(`[data-key="${selectedKey}"]`)
    ?.scrollIntoView({ block: 'nearest', inline: 'center' });
  return undefined;
};
