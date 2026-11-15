import { h } from '../core/dom.js';
import { icon } from './icons.js';

const separators = /[,;\n]/;

const splitValues = (raw) =>
  raw
    .split(separators)
    .map((part) => part.trim())
    .filter((part) => part !== '');

export const createChipsInput = ({
  id,
  label,
  values,
  placeholder,
  validate = () => true,
  invalid = false,
  describedBy,
  onChange,
}) => {
  let current = [...values];
  const input = h('input', {
    id,
    type: 'text',
    placeholder,
    autocomplete: 'off',
    'aria-describedby': describedBy,
  });
  const container = h('div', {
    class: 'chips',
    'aria-invalid': invalid ? 'true' : undefined,
    onclick: () => input.focus(),
  });

  const removeChip = (value, chip) => {
    current = current.filter((item) => item !== value);
    onChange(current);
    chip.classList.add('chip--leaving');
    chip.addEventListener('animationend', () => chip.remove(), { once: true });
    input.focus();
  };

  const createChip = (value) => {
    const chip = h('span', { class: 'chip' }, value);
    const removeButton = h(
      'button',
      {
        type: 'button',
        'aria-label': `Удалить «${value}» из списка «${label}»`,
        onclick: (event) => {
          event.stopPropagation();
          removeChip(value, chip);
        },
      },
      icon('close'),
    );
    chip.append(removeButton);
    return chip;
  };

  const addFrom = (raw) => {
    const fresh = splitValues(raw).filter((value) => !current.includes(value));
    const rejected = fresh.filter((value) => !validate(value));
    if (rejected.length > 0) {
      input.setCustomValidity(`Неверный формат: ${rejected.join(', ')}`);
      input.reportValidity();
      return;
    }
    input.value = '';
    if (fresh.length === 0) {
      return;
    }
    current = [...current, ...fresh];
    onChange(current);
    for (const value of fresh) {
      container.insertBefore(createChip(value), input);
    }
  };

  const removeLast = () => {
    const chips = container.querySelectorAll('.chip:not(.chip--leaving)');
    const last = chips[chips.length - 1];
    const lastValue = current[current.length - 1];
    if (last !== undefined && lastValue !== undefined) {
      removeChip(lastValue, last);
    }
  };

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      addFrom(input.value);
    } else if (event.key === 'Backspace' && input.value === '') {
      removeLast();
    }
  });
  input.addEventListener('input', () => input.setCustomValidity(''));
  input.addEventListener('blur', () => addFrom(input.value));
  input.addEventListener('paste', (event) => {
    const text = event.clipboardData?.getData('text') ?? '';
    if (separators.test(text)) {
      event.preventDefault();
      addFrom(text);
    }
  });

  container.append(...current.map(createChip), input);
  return container;
};
