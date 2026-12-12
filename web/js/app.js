import { api } from './api.js';
import { hydrateIcons } from './components/icons.js';
import { installRipple } from './components/ripple.js';
import { installThemeToggles } from './components/theme-toggle.js';
import { installWorkBadge } from './components/work-badge.js';
import { h, mount } from './core/dom.js';
import { startRouter } from './router.js';

const fallbackMeta = { demo: true, botEnabled: false, verification: { total: 0, verified: 0 } };

const renderBotCard = (meta) => {
  const card = document.getElementById('bot-status');
  const dot = h('span', {
    class: meta.botEnabled ? 'status-dot status-dot--on' : 'status-dot',
    'aria-hidden': 'true',
  });
  const title = meta.botEnabled ? 'Telegram-бот работает' : 'Telegram-бот: симулятор';
  const description = meta.botEnabled
    ? 'Команды /digest и /deadlines, напоминания за 72, 24 и 3 часа.'
    : 'Попробуйте команды прямо здесь. Для Telegram задайте токен.';
  mount(card, h('strong', null, dot, title), description);
  card.hidden = false;
};

const start = async () => {
  hydrateIcons(document);
  installRipple();
  installThemeToggles();
  installWorkBadge();
  const meta = await api.meta().catch(() => fallbackMeta);
  renderBotCard(meta);
  startRouter(meta);
};

start();
