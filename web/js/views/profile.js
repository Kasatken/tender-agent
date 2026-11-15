import { api, ApiError } from '../api.js';
import { createChipsInput } from '../components/chips-input.js';
import { burstConfetti } from '../components/confetti.js';
import { icon } from '../components/icons.js';
import { showToast } from '../components/toast.js';
import { h, mount } from '../core/dom.js';
import { plural } from '../core/format.js';
import { animate, easeIn, springEasing } from '../core/motion.js';

const okpd2Pattern = /^\d{2}(?:\.\d{1,2}(?:\.\d{1,2}(?:\.\d{1,3})?)?)?$/;
const regionPattern = /^\d{2}$/;
const expiryWarningDays = 30;

const clone = (value) => structuredClone(value);

const messagesFor = (errors, field) =>
  errors
    .filter((error) => error.field === field || error.field.startsWith(`${field}.`))
    .map((error) => error.message);

const errorList = (id, messages) => {
  if (messages.length === 0) {
    return null;
  }
  return h(
    'div',
    { id, class: 'field__error', role: 'alert' },
    messages.map((message) => h('div', null, message)),
  );
};

const validityOf = (validUntil) => {
  if (!validUntil) {
    return { text: 'Бессрочно', tone: '' };
  }
  const endOfDay = new Date(`${validUntil}T23:59:59+03:00`).getTime();
  const daysLeft = Math.ceil((endOfDay - Date.now()) / 86_400_000);
  if (daysLeft < 0) {
    return { text: 'Срок действия истёк — в заявке такой документ не засчитают', tone: 'bad' };
  }
  const left = `${daysLeft} ${plural(daysLeft, ['день', 'дня', 'дней'])}`;
  if (daysLeft <= expiryWarningDays) {
    return { text: `Истекает через ${left}. Проверьте сроки подачи в подборке`, tone: 'warn' };
  }
  return { text: `Действует ещё ${left}`, tone: '' };
};

const formCard = (id, title, description, ...content) =>
  h(
    'section',
    { class: 'form-card', 'aria-labelledby': id },
    h('div', { class: 'form-card__head' }, h('h2', { id }, title), h('p', null, description)),
    content,
  );

const field = (labelFor, labelText, ...content) =>
  h(
    'div',
    { class: 'field' },
    h('label', { class: 'field__label', for: labelFor }, labelText),
    content,
  );

const hint = (id, text) => h('span', { id, class: 'field__hint' }, text);

const describeImpact = (before, after) => {
  if (before === undefined || after === undefined) {
    return { message: 'Профиль сохранён, подборка пересчитана', celebrate: false };
  }
  const changes = [];
  if (after.relevant !== before.relevant) {
    changes.push(`подходят ${before.relevant} → ${after.relevant}`);
  }
  if (after.ready !== before.ready) {
    changes.push(`готовы к подаче ${before.ready} → ${after.ready}`);
  }
  const summary = changes.length === 0 ? 'подборка не изменилась' : changes.join(', ');
  return { message: `Профиль сохранён: ${summary}`, celebrate: after.ready > before.ready };
};

const fetchStats = () =>
  api
    .overview({ limit: 1 })
    .then((overview) => overview.stats)
    .catch(() => undefined);

export const renderProfile = async (container, { setGuard }) => {
  const page = h(
    'div',
    { class: 'page' },
    h('div', { class: 'skeleton', style: { height: '520px' } }),
  );
  mount(container, page);

  let loaded;
  let statsBefore;
  try {
    [loaded, statsBefore] = await Promise.all([api.profile(), fetchStats()]);
  } catch (error) {
    mount(
      page,
      h(
        'div',
        { class: 'empty', role: 'alert' },
        h('h2', null, 'Не удалось загрузить профиль'),
        h('p', null, error.message),
      ),
    );
    return undefined;
  }

  const options = loaded.options;
  const knownRegions = new Set(options.regions.map((region) => region.value));
  let saved = clone(loaded.profile);
  let draft = clone(saved);
  let errors = [];
  let saving = false;
  let savebar = null;

  const form = h('form', {
    id: 'profile-form',
    class: 'form',
    novalidate: true,
    onsubmit: (event) => {
      event.preventDefault();
      save();
    },
  });

  const isDirty = () => JSON.stringify(draft) !== JSON.stringify(saved);
  setGuard(isDirty);

  const showSavebar = () => {
    savebar = h(
      'div',
      { class: 'savebar', role: 'region', 'aria-label': 'Несохранённые изменения' },
      h('span', null, 'Есть несохранённые изменения'),
      h('button', { class: 'btn btn--ghost', type: 'button', onclick: () => reset() }, 'Отменить'),
      h(
        'button',
        { class: 'btn btn--save', type: 'submit', form: 'profile-form', 'data-ripple': true },
        'Сохранить',
      ),
    );
    page.append(savebar);
    animate(
      savebar,
      [
        { translate: '0 32px', opacity: 0 },
        { translate: '0 0', opacity: 1 },
      ],
      {
        duration: 460,
        easing: springEasing(),
        fill: 'none',
      },
    );
  };

  const hideSavebar = async () => {
    const leaving = savebar;
    savebar = null;
    await animate(
      leaving,
      [
        { translate: '0 0', opacity: 1 },
        { translate: '0 32px', opacity: 0 },
      ],
      {
        duration: 200,
        easing: easeIn,
      },
    );
    leaving.remove();
  };

  const refreshSavebar = () => {
    if (isDirty() && savebar === null) {
      showSavebar();
    } else if (!isDirty() && savebar !== null) {
      hideSavebar();
    }
    savebar?.querySelectorAll('button').forEach((button) => {
      button.disabled = saving;
    });
    const saveButton = savebar?.querySelector('.btn--save');
    if (saveButton) {
      saveButton.textContent = saving ? 'Сохраняем…' : 'Сохранить';
    }
  };

  const update = (mutate) => {
    mutate(draft);
    refreshSavebar();
  };

  const supplySection = () => {
    const okpd2Errors = messagesFor(errors, 'okpd2');
    const okpd2 = createChipsInput({
      id: 'okpd2',
      label: 'ОКПД2',
      values: draft.okpd2,
      placeholder: '26.20 и Enter',
      validate: (value) => okpd2Pattern.test(value),
      invalid: okpd2Errors.length > 0,
      describedBy: 'okpd2-hint',
      onChange: (values) =>
        update((profile) => {
          profile.okpd2 = values;
        }),
    });
    const keywords = createChipsInput({
      id: 'keywords',
      label: 'Ключевые слова',
      values: draft.keywords,
      placeholder: 'ноутбук, сервер…',
      describedBy: 'keywords-hint',
      onChange: (values) =>
        update((profile) => {
          profile.keywords = values;
        }),
    });
    const ktru = createChipsInput({
      id: 'ktru',
      label: 'КТРУ',
      values: draft.ktru,
      placeholder: 'Необязательно',
      onChange: (values) =>
        update((profile) => {
          profile.ktru = values;
        }),
    });
    return formCard(
      'supply-title',
      'Что вы поставляете',
      'По этим кодам и словам помощник отбирает закупки. Нужен хотя бы один критерий.',
      errorList('criteria-error', messagesFor(errors, 'criteria')),
      field(
        'okpd2',
        'Коды ОКПД2',
        okpd2,
        hint('okpd2-hint', 'Можно указывать верхние уровни: 26.20 покрывает все коды 26.20.xx.'),
        errorList('okpd2-error', okpd2Errors),
      ),
      field(
        'keywords',
        'Ключевые слова',
        keywords,
        hint('keywords-hint', 'Ищем в названии закупки и в документации. Регистр и «ё» не важны.'),
      ),
      field('ktru', 'Коды КТРУ', ktru),
    );
  };

  const regionToggle = (region) =>
    h(
      'button',
      {
        type: 'button',
        'aria-pressed': String(draft.regions.includes(region.value)),
        onclick: (event) => {
          const button = event.currentTarget;
          update((profile) => {
            const selected = profile.regions.includes(region.value);
            profile.regions = selected
              ? profile.regions.filter((value) => value !== region.value)
              : [...profile.regions, region.value];
          });
          button.setAttribute('aria-pressed', String(draft.regions.includes(region.value)));
        },
      },
      region.label,
    );

  const geographySection = () => {
    const regionErrors = messagesFor(errors, 'regions');
    const otherRegions = createChipsInput({
      id: 'regions-other',
      label: 'Другие регионы',
      values: draft.regions.filter((region) => !knownRegions.has(region)),
      placeholder: 'Например, 74',
      validate: (value) => regionPattern.test(value),
      invalid: regionErrors.length > 0,
      onChange: (values) =>
        update((profile) => {
          const known = profile.regions.filter((region) => knownRegions.has(region));
          profile.regions = [...known, ...values];
        }),
    });
    return formCard(
      'geo-title',
      'География',
      'Регионы заказчика или поставки. Если ничего не выбрано, подходят все регионы.',
      h(
        'div',
        { class: 'toggle-chips', role: 'group', 'aria-labelledby': 'geo-title' },
        options.regions.map(regionToggle),
      ),
      field(
        'regions-other',
        'Другие регионы по коду',
        otherRegions,
        errorList('regions-error', regionErrors),
      ),
    );
  };

  const moneyInput = (id, key, invalid) =>
    h('input', {
      id,
      class: 'input',
      inputmode: 'decimal',
      autocomplete: 'off',
      placeholder: 'Без ограничений',
      value: draft[key] ?? '',
      'aria-invalid': invalid ? 'true' : undefined,
      oninput: (event) =>
        update((profile) => {
          const value = event.target.value.trim();
          profile[key] = value === '' ? null : value;
        }),
    });

  const priceSection = () => {
    const minErrors = messagesFor(errors, 'nmckMin');
    const maxErrors = messagesFor(errors, 'nmckMax');
    const rangeErrors = messagesFor(errors, 'nmck');
    const rangeInvalid = rangeErrors.length > 0;
    return formCard(
      'price-title',
      'Диапазон НМЦК',
      'Начальная (максимальная) цена контракта в рублях. Закупки вне диапазона попадут в «Не подходят».',
      h(
        'div',
        { class: 'field-row' },
        field(
          'nmck-min',
          'От, ₽',
          moneyInput('nmck-min', 'nmckMinRubles', minErrors.length > 0 || rangeInvalid),
          errorList('nmck-min-error', minErrors),
        ),
        field(
          'nmck-max',
          'До, ₽',
          moneyInput('nmck-max', 'nmckMaxRubles', maxErrors.length > 0 || rangeInvalid),
          errorList('nmck-max-error', maxErrors),
        ),
      ),
      errorList('nmck-error', rangeErrors),
    );
  };

  const credentialRow = (credential, index) => {
    const baseId = `credential-${index}`;
    const rowErrors = [
      ...messagesFor(errors, `credentials.${index}`),
      ...messagesFor(errors, `credentials.${credential.id}`),
    ];
    const validity = h('p', { class: 'validity' });
    const refreshValidity = () => {
      const { text, tone } = validityOf(credential.validUntil);
      validity.textContent = text;
      validity.className = tone === '' ? 'validity' : `validity validity--${tone}`;
    };
    refreshValidity();

    const kindSelect = h(
      'select',
      {
        id: `${baseId}-kind`,
        class: 'select',
        onchange: (event) =>
          update(() => {
            credential.kind = event.target.value;
          }),
      },
      options.credentialKinds.map((kind) =>
        h('option', { value: kind.value, selected: kind.value === credential.kind }, kind.label),
      ),
    );
    const titleInput = h('input', {
      id: `${baseId}-title`,
      class: 'input',
      value: credential.title,
      required: true,
      'aria-invalid': rowErrors.length > 0 ? 'true' : undefined,
      oninput: (event) =>
        update(() => {
          credential.title = event.target.value;
        }),
    });
    const termsInput = h('input', {
      id: `${baseId}-terms`,
      class: 'input',
      value: credential.matchTerms.join(', '),
      placeholder: 'Слова через запятую',
      oninput: (event) =>
        update(() => {
          credential.matchTerms = event.target.value
            .split(',')
            .map((term) => term.trim())
            .filter((term) => term !== '');
        }),
    });
    const validUntilInput = h('input', {
      id: `${baseId}-valid`,
      class: 'input',
      type: 'date',
      value: credential.validUntil ?? '',
      oninput: (event) =>
        update(() => {
          credential.validUntil = event.target.value === '' ? null : event.target.value;
          refreshValidity();
        }),
    });
    const removeButton = h(
      'button',
      {
        class: 'icon-btn',
        type: 'button',
        'aria-label': `Удалить «${credential.title || 'документ'}»`,
        onclick: () => removeCredential(index),
      },
      icon('trash'),
    );

    return h(
      'li',
      { class: 'credential', style: { '--index': String(index) } },
      field(`${baseId}-kind`, 'Тип', kindSelect),
      field(`${baseId}-title`, 'Название', titleInput),
      field(`${baseId}-terms`, 'Как ищем в требованиях', termsInput),
      field(`${baseId}-valid`, 'Действует до', validUntilInput),
      removeButton,
      validity,
      errorList(`${baseId}-error`, rowErrors),
    );
  };

  const credentialsSection = () =>
    formCard(
      'cred-title',
      'Документы и лицензии',
      'По ним строится чек-лист готовности: что уже есть, что истекает до срока подачи, чего не хватает.',
      h('ul', { class: 'credential-list' }, draft.credentials.map(credentialRow)),
      h(
        'div',
        null,
        h(
          'button',
          {
            class: 'btn btn--ghost',
            type: 'button',
            'data-ripple': true,
            onclick: () => addCredential(),
          },
          icon('plus'),
          'Добавить документ',
        ),
      ),
    );

  const renderForm = () => {
    mount(form, supplySection(), geographySection(), priceSection(), credentialsSection());
  };

  const addCredential = () => {
    draft.credentials.push({
      id: `new-${Date.now()}`,
      kind: 'document',
      title: '',
      matchTerms: [],
      validUntil: null,
    });
    renderForm();
    refreshSavebar();
    form.querySelector(`#credential-${draft.credentials.length - 1}-title`)?.focus();
  };

  const removeCredential = async (index) => {
    const row = form.querySelectorAll('.credential')[index];
    if (row !== undefined) {
      await animate(
        row,
        [
          { opacity: 1, transform: 'none' },
          { opacity: 0, transform: 'scale(0.96)' },
        ],
        {
          duration: 180,
          easing: easeIn,
        },
      );
    }
    draft.credentials.splice(index, 1);
    renderForm();
    refreshSavebar();
  };

  const reset = () => {
    draft = clone(saved);
    errors = [];
    renderForm();
    refreshSavebar();
  };

  const focusFirstError = () => {
    form
      .querySelector('[aria-invalid="true"], [role="alert"]')
      ?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  const save = async () => {
    if (saving) {
      return;
    }
    saving = true;
    refreshSavebar();
    try {
      const result = await api.saveProfile(draft);
      saved = clone(result.profile);
      draft = clone(result.profile);
      errors = [];
      const statsAfter = await fetchStats();
      const impact = describeImpact(statsBefore, statsAfter);
      statsBefore = statsAfter;
      showToast(impact.message, 'success');
      if (impact.celebrate) {
        burstConfetti();
      }
    } catch (error) {
      if (error instanceof ApiError && error.fields.length > 0) {
        errors = error.fields;
        const count = error.fields.length;
        const noun = plural(count, ['ошибка', 'ошибки', 'ошибок']);
        showToast(`${error.message}: ${count} ${noun}`, 'error');
      } else {
        showToast(error.message, 'error');
      }
    } finally {
      saving = false;
      renderForm();
      refreshSavebar();
      focusFirstError();
    }
  };

  const header = h(
    'header',
    { class: 'page-head' },
    h(
      'div',
      null,
      h('h1', null, 'Профиль компании'),
      h('p', null, 'Подборка, чек-листы и напоминания строятся по этим данным'),
    ),
  );
  mount(page, header, form);
  renderForm();
  return () => setGuard(undefined);
};
