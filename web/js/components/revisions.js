import { h } from '../core/dom.js';
import { dateShort, dateTime, money, plural, signedPercent } from '../core/format.js';
import { createCitation } from './citation.js';
import { icon } from './icons.js';

const hourMs = 3_600_000;
const changeForms = ['изменение', 'изменения', 'изменений'];

const deadlineShift = (before, after) => {
  const hours = Math.round((new Date(after) - new Date(before)) / hourMs);
  const days = Math.round(Math.abs(hours) / 24);
  const size =
    days === 0
      ? `${Math.abs(hours)} ${plural(Math.abs(hours), ['час', 'часа', 'часов'])}`
      : `${days} ${plural(days, ['день', 'дня', 'дней'])}`;
  return { text: `${hours > 0 ? '+' : '−'}${size}`, tone: hours > 0 ? 'better' : 'worse' };
};

const differenceOf = ({ kind, before, after }) => {
  if (before === null || after === null || before === 0) {
    return undefined;
  }
  return kind === 'deadline'
    ? deadlineShift(before, after)
    : { text: signedPercent((after - before) / before), tone: 'neutral' };
};

const valueText = (kind, value) => {
  if (value === null) {
    return 'не указан';
  }
  return kind === 'deadline' ? dateTime(value).replace(' МСК', '') : money(value);
};

const termRow = (term) => {
  const difference = differenceOf(term);
  return h(
    'div',
    { class: 'change' },
    h('dt', null, term.label),
    h(
      'dd',
      null,
      h(
        'del',
        null,
        h('span', { class: 'visually-hidden' }, 'Было: '),
        valueText(term.kind, term.before),
      ),
      icon('chevronRight'),
      h(
        'ins',
        null,
        h('span', { class: 'visually-hidden' }, 'Стало: '),
        valueText(term.kind, term.after),
      ),
      difference === undefined
        ? null
        : h('span', { class: `change__size change__size--${difference.tone}` }, difference.text),
    ),
  );
};

const termList = (terms) =>
  terms.length === 0 ? null : h('dl', { class: 'changes' }, terms.map(termRow));

const obligationItem = ({ source, statement, citation }, tone) =>
  h(
    'li',
    { class: `plan__item plan__item--${tone}` },
    h(
      'details',
      null,
      h(
        'summary',
        null,
        h(
          'span',
          { class: 'plan__icon', 'aria-hidden': 'true' },
          icon(tone === 'added' ? 'plus' : 'cross'),
        ),
        h(
          'span',
          null,
          h('span', { class: 'plan__statement' }, statement),
          h('span', { class: 'plan__meta' }, source === 'requirement' ? 'Требование' : 'Документ'),
        ),
        h('span', { class: 'status-pill' }, tone === 'added' ? 'Появилось' : 'Исчезло'),
        icon('chevronDown', { className: 'plan__chevron' }),
      ),
      createCitation(citation),
    ),
  );

const obligationList = ({ added, removed }) => {
  const items = [
    ...(added ?? []).map((item) => obligationItem(item, 'added')),
    ...(removed ?? []).map((item) => obligationItem(item, 'removed')),
  ];
  return items.length === 0 ? null : h('ul', { class: 'plan' }, items);
};

const obligationNote = (obligations, terms) => {
  const { added, removed } = obligations;
  if (added === null) {
    return 'Новые требования станут видны после разбора документации.';
  }
  if (removed === null) {
    return 'Прежнюю редакцию никто не разбирал, поэтому исчезнувшие требования неизвестны.';
  }
  if (added.length + removed.length > 0) {
    return null;
  }
  return terms.length === 0
    ? 'Срок, цена и требования прежние. Изменился только текст документации.'
    : 'Требования и состав заявки прежние.';
};

const earlierRevision = (revision) =>
  h(
    'div',
    { class: 'revision' },
    h(
      'p',
      { class: 'revision__date' },
      `Редакция ${revision.version} от ${dateShort(revision.publishedAt)}`,
    ),
    termList(revision.terms) ?? h('p', { class: 'hint' }, 'Срок и суммы не менялись.'),
  );

const earlierRevisions = (revisions) =>
  revisions.length === 0
    ? null
    : h(
        'details',
        { class: 'earlier' },
        h(
          'summary',
          null,
          `Ещё ${revisions.length} ${plural(revisions.length, changeForms)} раньше`,
        ),
        revisions.map(earlierRevision),
      );

export const createRevisionsSection = ({ revisions }) => {
  const [latest, ...earlier] = revisions;
  if (latest === undefined) {
    return null;
  }
  const { version, publishedAt, terms, obligations } = latest;
  const note = obligations === null ? null : obligationNote(obligations, terms);
  return h(
    'section',
    { class: 'section' },
    h(
      'h3',
      { class: 'section__title' },
      'Что изменилось',
      h('small', null, `редакция ${version} от ${dateShort(publishedAt)}`),
    ),
    termList(terms),
    obligations === null ? null : obligationList(obligations),
    note === null ? null : h('p', { class: 'hint' }, note),
    earlierRevisions(earlier),
  );
};
