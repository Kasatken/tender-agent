import { createSlidingIndicator } from './components/sliding-indicator.js';
import { mount } from './core/dom.js';
import { viewTransition } from './core/motion.js';
import { renderBot } from './views/bot.js';
import { renderCalendar } from './views/calendar.js';
import { renderFeed } from './views/feed.js';
import { renderProfile } from './views/profile.js';
import { closeTender, openTender } from './views/tender.js';
import { renderWork } from './views/work.js';

const pages = {
  feed: { order: 0, render: renderFeed, title: 'Подборка', hash: '#/' },
  work: { order: 1, render: renderWork, title: 'В работе', hash: '#/work' },
  calendar: { order: 2, render: renderCalendar, title: 'Сроки', hash: '#/calendar' },
  bot: { order: 3, render: renderBot, title: 'Telegram-бот', hash: '#/bot' },
  profile: { order: 4, render: renderProfile, title: 'Профиль компании', hash: '#/profile' },
};

const maxWaitForContentMs = 300;
const unsavedChangesQuestion = 'В профиле есть несохранённые изменения. Уйти без сохранения?';

const main = document.getElementById('main');
const navigationLinks = [...document.querySelectorAll('.rail__link')];

const state = {
  page: undefined,
  cleanup: undefined,
  hasUnsavedChanges: undefined,
};

const indicator = createSlidingIndicator({
  indicator: document.querySelector('.rail__indicator'),
  container: document.querySelector('.rail__list'),
  prefix: 'indicator',
  findActive: () => navigationLinks.find((link) => link.hasAttribute('aria-current')),
});

const parseHash = () => {
  const path = location.hash.replace(/^#/, '') || '/';
  const [, section = '', ...rest] = path.split('/');
  if (section === 'tender' && rest.length > 0) {
    return { tenderId: decodeURIComponent(rest.join('/')) };
  }
  return { page: section in pages ? section : 'feed' };
};

const markActiveLink = (page) => {
  for (const link of navigationLinks) {
    if (link.dataset.route === page) {
      link.setAttribute('aria-current', 'page');
    } else {
      link.removeAttribute('aria-current');
    }
  }
  indicator.update();
};

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

const renderPage = async (page, context) => {
  state.cleanup?.();
  state.cleanup = undefined;
  state.hasUnsavedChanges = undefined;
  mount(main);
  window.scrollTo({ top: 0 });
  const rendered = pages[page].render(main, context).then((cleanup) => {
    state.cleanup = cleanup;
  });
  await Promise.race([rendered, wait(maxWaitForContentMs)]);
};

const showPage = async (page, context) => {
  const previous = state.page;
  state.page = page;
  markActiveLink(page);
  document.title = `${pages[page].title} — Тендерный помощник`;
  if (previous === undefined) {
    await renderPage(page, context);
    return;
  }
  const direction = pages[page].order >= pages[previous].order ? 1 : -1;
  document.documentElement.style.setProperty('--nav-direction', String(direction));
  const transition = viewTransition(() => renderPage(page, context));
  await transition.updateCallbackDone;
  main.focus({ preventScroll: true });
};

const confirmLeavingProfile = () =>
  state.hasUnsavedChanges?.() !== true || window.confirm(unsavedChangesQuestion);

export const startRouter = (meta) => {
  const context = {
    meta,
    setGuard: (guard) => {
      state.hasUnsavedChanges = guard;
    },
  };

  const route = async () => {
    const { page, tenderId } = parseHash();
    if (tenderId !== undefined) {
      if (state.page === undefined) {
        await showPage('feed', context);
      }
      openTender(tenderId, {
        maxFileBytes: meta.maxFileBytes,
        onClose: () => {
          const back = pages[state.page ?? 'feed'].hash;
          if (location.hash !== back) {
            history.replaceState(null, '', back);
          }
        },
      });
      return;
    }
    closeTender();
    if (page === state.page) {
      return;
    }
    if (!confirmLeavingProfile()) {
      history.replaceState(null, '', pages[state.page].hash);
      return;
    }
    await showPage(page, context);
  };

  window.addEventListener('hashchange', route);
  window.addEventListener('beforeunload', (event) => {
    if (state.hasUnsavedChanges?.() === true) {
      event.preventDefault();
    }
  });
  route();
};
