import { h } from '../core/dom.js';
import { icon } from './icons.js';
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
        'aria-label': option.icon === undefined ? undefined : option.label,
        title: option.icon === undefined ? undefined : option.label,
        dataset: { value: option.value },
        onclick: () => select(option.value),
      },
      option.icon === undefined ? option.label : icon(option.icon),
    ),
  );
  const element = h(
    'div',
    {
      class: options[0].icon === undefined ? 'segmented' : 'segmented segmented--icons',
      role: 'group',
      'aria-label': label,
    },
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

  return Object.assign(element, { select });
};
