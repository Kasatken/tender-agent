import { api } from '../api.js';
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

const dayButton = ({ key, todayKey, selectedKey, count, onSelect }) => {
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
          Array.from({ length: Math.min(count, 3) }, () => h('span')),
        );
  return h(
    'button',
    {
      type: 'button',
      class: isToday ? 'day day--today' : 'day',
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

const agendaGroup = (key, events, selectedKey) => {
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
    ),
    h('div', { class: 'agenda__events' }, events.map(eventCard)),
  );
};

const emptyAgenda = () =>
  h(
    'div',
    { class: 'empty' },
    h('h2', null, 'Сроков нет'),
    h('p', null, 'Когда в подборке появятся закупки, их сроки будут здесь.'),
  );

export const renderCalendar = async (container) => {
  const page = h(
    'div',
    { class: 'page' },
    h('div', { class: 'skeleton', style: { height: '420px' } }),
  );
  mount(container, page);

  let events;
  try {
    ({ events } = await api.calendar());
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
        count: groups.get(key)?.length ?? 0,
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
      eventKeys.map((key) => agendaGroup(key, groups.get(key), selectedKey)),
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
      h(
        'div',
        null,
        h('h1', null, 'Сроки'),
        h('p', null, 'Подача заявок, разъяснения и итоги по подходящим закупкам'),
      ),
    ),
    h(
      'div',
      { class: 'cal-head' },
      weekButton(-1, 'Неделя назад', 'chevronLeft'),
      monthHeading,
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
