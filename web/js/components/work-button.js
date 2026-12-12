import { h } from '../core/dom.js';
import { shortlist, stages } from '../core/shortlist.js';
import { flyToWork } from './fly-to-work.js';
import { icon } from './icons.js';
import { showToast } from './toast.js';

const sync = (button) => {
  const active = shortlist.has(button.dataset.workId);
  const action = active ? 'Убрать из работы' : 'Взять в работу';
  button.setAttribute('aria-pressed', String(active));
  button.setAttribute('aria-label', `${action}: ${button.dataset.workTitle}`);
};

shortlist.subscribe(() => document.querySelectorAll('[data-work-id]').forEach(sync));

export const removeFromWork = (id) => {
  const stage = shortlist.stageOf(id);
  shortlist.set(id, undefined);
  showToast('Закупка убрана из работы', 'info', {
    label: 'Вернуть',
    onClick: () => shortlist.set(id, stage),
  });
};

const toggle = (button) => {
  const id = button.dataset.workId;
  if (shortlist.has(id)) {
    removeFromWork(id);
    return;
  }
  shortlist.set(id, stages[0].value);
  flyToWork(button);
};

const createButton = (tender, className, ...children) => {
  const button = h(
    'button',
    {
      class: className,
      type: 'button',
      'data-ripple': true,
      dataset: { workId: tender.id, workTitle: tender.title },
      onclick: () => toggle(button),
    },
    children,
  );
  sync(button);
  return button;
};

export const canTakeToWork = (tender) =>
  shortlist.has(tender.id) || tender.hoursLeft === null || tender.hoursLeft >= 0;

export const createWorkIconButton = (tender) =>
  createButton(tender, 'work-btn work-btn--icon', icon('bookmark'));

export const createWorkButton = (tender) =>
  createButton(
    tender,
    'btn btn--primary work-btn work-btn--full',
    icon('bookmark'),
    h(
      'span',
      { class: 'work-btn__labels' },
      h('span', { class: 'work-btn__idle' }, 'Взять в работу'),
      h('span', { class: 'work-btn__active' }, 'Взято в работу'),
    ),
  );
