import { api } from '../api.js';
import { icon } from '../components/icons.js';
import { renderTelegramHtml } from '../components/telegram-html.js';
import { h, mount } from '../core/dom.js';
import { time } from '../core/format.js';

const typingDelayMs = 650;
const pauseBetweenRepliesMs = 350;

const commands = [
  { text: '/digest', label: 'Подборка' },
  { text: '/deadlines', label: 'Сроки' },
  { text: '/site', label: 'Кабинет' },
  { text: '/help', label: 'Помощь' },
];

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

const bubbleMeta = (outgoing) =>
  h(
    'span',
    { class: 'bubble__meta' },
    time(new Date().toISOString()),
    outgoing ? icon('checks') : null,
  );

const outgoingBubble = (text) => h('div', { class: 'bubble bubble--out' }, text, bubbleMeta(true));

const incomingBubble = (html) =>
  h('div', { class: 'bubble bubble--in' }, renderTelegramHtml(html), bubbleMeta(false));

const typingBubble = () =>
  h(
    'div',
    { class: 'bubble bubble--in bubble--typing', 'aria-label': 'Бот печатает' },
    h('span'),
    h('span'),
    h('span'),
  );

const chatHeader = (status) =>
  h(
    'header',
    { class: 'chat__header' },
    h('span', { class: 'chat__avatar', 'aria-hidden': 'true' }, 'ТП'),
    h('div', null, h('div', { class: 'chat__name' }, 'Тендерный помощник'), status),
    h('span', { class: 'chat__badge' }, 'симулятор'),
  );

const sendButton = () =>
  h(
    'button',
    { class: 'send-btn', type: 'submit', 'aria-label': 'Отправить' },
    icon('slash', { className: 'send-btn__slash' }),
    icon('send', { className: 'send-btn__send' }),
  );

export const renderBot = async (container, { meta }) => {
  const status = h('div', { class: 'chat__status' }, 'бот');
  const feed = h(
    'div',
    { class: 'chat__feed', role: 'log', 'aria-live': 'polite', 'aria-label': 'Переписка с ботом' },
    h('span', { class: 'chat__date' }, 'Сегодня'),
  );
  const input = h('input', {
    class: 'input',
    type: 'text',
    placeholder: 'Сообщение или команда, например /digest',
    'aria-label': 'Сообщение боту',
    autocomplete: 'off',
    maxlength: 500,
  });
  const submit = sendButton();
  let busy = false;

  const scrollToBottom = () => feed.scrollTo({ top: feed.scrollHeight });

  const setTyping = (typing) => {
    status.textContent = typing ? 'печатает…' : 'бот';
    status.classList.toggle('chat__status--typing', typing);
  };

  const receive = async (replies) => {
    for (const [index, reply] of replies.entries()) {
      if (index > 0) {
        await wait(pauseBetweenRepliesMs);
      }
      feed.append(incomingBubble(reply));
      scrollToBottom();
    }
  };

  const send = async (text, { keepFocus = true } = {}) => {
    const message = text.trim();
    if (message === '' || busy) {
      return;
    }
    busy = true;
    input.value = '';
    submit.toggleAttribute('data-ready', false);
    feed.append(outgoingBubble(message));
    const typing = typingBubble();
    feed.append(typing);
    setTyping(true);
    scrollToBottom();
    try {
      const [{ replies }] = await Promise.all([api.simulateBot(message), wait(typingDelayMs)]);
      typing.remove();
      await receive(replies);
    } catch (error) {
      typing.remove();
      await receive([`⚠️ ${error.message}`]);
    } finally {
      setTyping(false);
      busy = false;
      if (keepFocus) {
        input.focus();
      }
    }
  };

  const composer = h(
    'form',
    {
      class: 'composer',
      onsubmit: (event) => {
        event.preventDefault();
        send(input.value);
      },
    },
    input,
    submit,
  );
  input.addEventListener('input', () => {
    submit.toggleAttribute('data-ready', input.value.trim() !== '');
  });

  const commandButtons = h(
    'div',
    { class: 'commands', role: 'group', 'aria-label': 'Команды бота' },
    commands.map((command) =>
      h(
        'button',
        { type: 'button', 'data-ripple': true, onclick: () => send(command.text) },
        command.text,
      ),
    ),
  );

  const hint = meta.botEnabled
    ? 'Настоящий бот тоже запущен: те же команды работают в Telegram.'
    : 'Это симулятор: ответы формирует тот же код, что и у настоящего бота. ' +
      'Чтобы подключить Telegram, задайте TELEGRAM_BOT_TOKEN (см. README).';

  mount(
    container,
    h(
      'div',
      { class: 'page' },
      h(
        'header',
        { class: 'page-head' },
        h(
          'div',
          null,
          h('h1', null, 'Telegram-бот'),
          h('p', null, 'Подборка и напоминания о сроках прямо в мессенджере'),
        ),
      ),
      h(
        'section',
        { class: 'chat enter', 'aria-label': 'Симулятор чата' },
        chatHeader(status),
        feed,
        h('div', { class: 'chat__composer' }, commandButtons, composer),
      ),
      h('p', { class: 'chat-hint' }, hint),
    ),
  );

  await send('/start', { keepFocus: false });
  return undefined;
};
