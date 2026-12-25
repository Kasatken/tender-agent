import { api } from '../api.js';
import { h } from '../core/dom.js';
import { pageCount, unreadPagesText } from '../core/format.js';
import { icon } from './icons.js';
import { showToast } from './toast.js';

const acceptedFiles = '.pdf,.docx';
const bytesInMegabyte = 1024 * 1024;

const documentMeta = ({ pages, isAttached }) =>
  [pages === null ? 'текст не прочитан' : pageCount(pages), isAttached ? 'добавлен вами' : '']
    .filter(Boolean)
    .join(' · ');

const removeButton = (tender, document, onChanged) => {
  const button = h(
    'button',
    {
      class: 'icon-btn',
      type: 'button',
      'aria-label': `Убрать документ: ${document.name}`,
      onclick: async () => {
        button.disabled = true;
        try {
          await api.detachDocument(tender.id, document.documentId);
          await onChanged();
          showToast('Документ убран');
        } catch (error) {
          button.disabled = false;
          showToast(error.message, 'error');
        }
      },
    },
    icon('trash'),
  );
  return button;
};

const documentRow = (tender, document, onChanged) =>
  h(
    'li',
    { class: 'document' },
    h('span', { class: 'document__icon', 'aria-hidden': 'true' }, icon('file')),
    h(
      'div',
      null,
      h('p', { class: 'document__name' }, document.name),
      h('p', { class: 'document__meta' }, documentMeta(document)),
      document.unreadPages.length === 0
        ? null
        : h('p', { class: 'document__warning' }, unreadPagesText(document.unreadPages)),
    ),
    document.isAttached ? removeButton(tender, document, onChanged) : null,
  );

const report = (added) => {
  const pages = added.reduce((sum, document) => sum + document.pages, 0);
  const unread = added.reduce((sum, document) => sum + document.unreadPages.length, 0);
  const subject =
    added.length === 1 ? 'Документ прочитан' : `Прочитано документов: ${added.length}`;
  const text = `${subject}, ${pageCount(pages)}`;
  if (unread > 0) {
    showToast(`${text}. Без текста: ${pageCount(unread)}`, 'info');
  } else {
    showToast(text, 'success');
  }
};

const uploadAll = async (tender, files, maxFileBytes) => {
  const added = [];
  for (const file of files) {
    if (file.size > maxFileBytes) {
      showToast(`${file.name}: больше ${maxFileBytes / bytesInMegabyte} МБ`, 'error');
      continue;
    }
    try {
      added.push(await api.attachDocument(tender.id, file));
    } catch (error) {
      showToast(`${file.name}: ${error.message}`, 'error');
    }
  }
  return added;
};

const uploadControl = (tender, maxFileBytes, onChanged) => {
  const label = h('span', null, 'Добавить PDF или DOCX');
  const input = h('input', {
    class: 'visually-hidden',
    type: 'file',
    accept: acceptedFiles,
    multiple: true,
  });
  const control = h(
    'label',
    { class: 'btn btn--ghost upload', 'data-ripple': true },
    icon('plus'),
    label,
    input,
  );
  input.addEventListener('change', async () => {
    const files = [...input.files];
    if (files.length === 0) {
      return;
    }
    input.disabled = true;
    control.toggleAttribute('aria-busy', true);
    label.textContent = 'Читаю документ…';
    const added = await uploadAll(tender, files, maxFileBytes);
    if (added.length > 0) {
      report(added);
      await onChanged();
      return;
    }
    input.value = '';
    input.disabled = false;
    control.toggleAttribute('aria-busy', false);
    label.textContent = 'Добавить PDF или DOCX';
  });
  return control;
};

const hintText = (tender, maxFileBytes) => {
  const size = `Файлы до ${maxFileBytes / bytesInMegabyte} МБ.`;
  return tender.analysisJob.model === null
    ? `${size} Чтобы разобрать их, подключите модель: в README сказано как.`
    : `${size} При разборе их текст уйдёт модели через OpenRouter.`;
};

export const createDocumentsSection = (tender, { maxFileBytes, onChanged }) => {
  const canAdd = tender.verdict.kind === 'relevant' && maxFileBytes !== undefined;
  if (tender.documents.length === 0 && !canAdd) {
    return null;
  }
  return h(
    'section',
    { class: 'section' },
    h('h3', { class: 'section__title' }, 'Документация'),
    h(
      'ul',
      { class: 'documents' },
      tender.documents.map((document) => documentRow(tender, document, onChanged)),
    ),
    canAdd ? uploadControl(tender, maxFileBytes, onChanged) : null,
    canAdd ? h('p', { class: 'hint' }, hintText(tender, maxFileBytes)) : null,
  );
};
