import { h } from '../core/dom.js';
import { dateTime, plural } from '../core/format.js';
import { animate, springEasing } from '../core/motion.js';

const urgentMs = 72 * 3_600_000;
const rollDurationMs = 420;

const unitsOf = (leftMs) => {
  const seconds = Math.max(Math.floor(leftMs / 1000), 0);
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const units = [
    { value: String(days), label: plural(days, ['день', 'дня', 'дней']) },
    { value: String(hours).padStart(2, '0'), label: plural(hours, ['час', 'часа', 'часов']) },
    { value: String(minutes).padStart(2, '0'), label: 'мин' },
  ];
  return leftMs < urgentMs
    ? [...units, { value: String(seconds % 60).padStart(2, '0'), label: 'сек' }]
    : units;
};

const createTile = ({ value, label }) => {
  const digits = h('span', { class: 'tile__value' }, value);
  const caption = h('span', { class: 'tile__label' }, label);
  const element = h('span', { class: 'tile' }, digits, caption);
  const update = (next) => {
    caption.textContent = next.label;
    if (digits.textContent === next.value) {
      return;
    }
    digits.textContent = next.value;
    animate(
      digits,
      [
        { transform: 'translateY(-60%)', opacity: 0 },
        { transform: 'none', opacity: 1 },
      ],
      { duration: rollDurationMs, easing: springEasing(), fill: 'none' },
    );
  };
  return { element, update };
};

export const createCountdown = (deadline) => {
  const leftMs = () => new Date(deadline).getTime() - Date.now();
  if (leftMs() <= 0) {
    return {
      element: h(
        'p',
        { class: 'countdown__passed' },
        `Приём заявок завершён ${dateTime(deadline)}`,
      ),
      stop: () => undefined,
    };
  }
  let tiles = unitsOf(leftMs()).map(createTile);
  const row = h(
    'div',
    { class: 'countdown__tiles', 'aria-hidden': 'true' },
    tiles.map((tile) => tile.element),
  );
  const element = h(
    'div',
    { class: leftMs() < urgentMs ? 'countdown countdown--urgent' : 'countdown' },
    row,
    h('p', { class: 'countdown__until' }, `Подача до ${dateTime(deadline)}`),
  );
  const timer = setInterval(() => {
    const units = unitsOf(leftMs());
    if (units.length !== tiles.length) {
      tiles = units.map(createTile);
      row.replaceChildren(...tiles.map((tile) => tile.element));
      element.classList.add('countdown--urgent');
      return;
    }
    units.forEach((unit, index) => tiles[index].update(unit));
  }, 1000);
  return { element, stop: () => clearInterval(timer) };
};
