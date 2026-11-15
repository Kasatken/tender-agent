import { h } from '../core/dom.js';
import { createSlidingIndicator } from './sliding-indicator.js';

export const createSegmented = ({ label, options, value, onChange }) => {
  let selected = value;
  const thumb = h('span', { class: 'segmented__thumb', 'aria-hidden': 'true' });
  const buttons = options.map((option) =>
    h(
      'button',
      {
        type: 'button',
        'aria-pressed': String(option.value === selected),
        dataset: { value: option.value },
        onclick: () => select(option.value),
      },
      option.label,
    ),
  );
  const element = h(
    'div',
    { class: 'segmented', role: 'group', 'aria-label': label },
    thumb,
    buttons,
  );

  const indicator = createSlidingIndicator({
    indicator: thumb,
    container: element,
    prefix: 'thumb',
    findActive: () => buttons.find((button) => button.dataset.value === selected),
  });

  const select = (next) => {
    if (next === selected) {
      return;
    }
    selected = next;
    for (const button of buttons) {
      button.setAttribute('aria-pressed', String(button.dataset.value === selected));
    }
    indicator.update();
    onChange(selected);
  };

  return element;
};
