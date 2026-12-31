import { renderMarkdown } from './markdown.js';

const messagesEl = document.querySelector('#messages');
const formEl = document.querySelector('#form');
const inputEl = document.querySelector('#input');
const sendEl = document.querySelector('#send');
const stopEl = document.querySelector('#stop');
const errorEl = document.querySelector('#error');
const chatListEl = document.querySelector('#chat-list');
const chatEmptyEl = document.querySelector('#chat-empty');
const newChatEl = document.querySelector('#new-chat');

let history = [];
let chatId = null;
let chats = [];
let busy = false;
let controller = null;

function addBubble(role, text) {
  messagesEl.querySelector('.hint')?.remove();
  const el = document.createElement('div');
  el.className = `bubble ${role}`;
  if (role === 'assistant') {
    el.innerHTML = renderMarkdown(text);
  } else {
    el.textContent = text;
  }
  messagesEl.appendChild(el);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  return el;
}

function showHint(text) {
  messagesEl.textContent = '';
  const hint = document.createElement('p');
  hint.className = 'hint';
  hint.textContent = text;
  messagesEl.appendChild(hint);
}

function autoSize() {
  inputEl.style.height = 'auto';
  inputEl.style.height = `${Math.min(inputEl.scrollHeight, 160)}px`;
}

function renderChatList() {
  chatListEl.textContent = '';
  chatEmptyEl.hidden = chats.length > 0;
  for (const chat of chats) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = chat.id === chatId ? 'chat-item active' : 'chat-item';
    btn.textContent = chat.title || 'New chat';
    btn.title = chat.title || 'New chat';
    btn.addEventListener('click', () => openChat(chat.id));
    li.appendChild(btn);
    chatListEl.appendChild(li);
  }
}

async function refreshChats() {
  try {
    const res = await fetch('/api/chats');
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Could not load chats.');
    }
    chats = data.chats || [];
    renderChatList();
  } catch (error) {
    errorEl.textContent = error.message;
  }
}

async function openChat(id) {
  if (busy) {
    return;
  }
  errorEl.textContent = '';
  try {
    const res = await fetch(`/api/chats/${encodeURIComponent(id)}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Could not open the chat.');
    }
    chatId = data.chat.id;
    history = Array.isArray(data.chat.messages) ? data.chat.messages.slice() : [];
    showHint('Ask me anything.');
    for (const msg of history) {
      addBubble(msg.role, msg.content);
    }
    renderChatList();
    inputEl.focus();
  } catch (error) {
    errorEl.textContent = error.message;
  }
}

function startNewChat() {
  if (busy) {
    return;
  }
  chatId = null;
  history = [];
  errorEl.textContent = '';
  showHint('Ask me anything.');
  renderChatList();
  inputEl.focus();
}

async function send(text) {
  busy = true;
  sendEl.disabled = true;
  stopEl.hidden = false;
  controller = new AbortController();
  errorEl.textContent = '';
  history.push({ role: 'user', content: text });
  addBubble('user', text);
  const pending = addBubble('assistant pending', 'Thinking...');

  try {
    const res = await fetch('/api/chat/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: history, chatId }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Request failed with status ${res.status}.`);
    }
    pending.classList.remove('pending');
    pending.textContent = '';
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let shown = '';
    let final = null;
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      let at;
      while ((at = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, at).trim();
        buffer = buffer.slice(at + 1);
        if (!line) {
          continue;
        }
        const msg = JSON.parse(line);
        if (msg.delta) {
          shown += msg.delta;
          pending.innerHTML = renderMarkdown(shown);
          messagesEl.scrollTop = messagesEl.scrollHeight;
        } else if (msg.error) {
          throw new Error(msg.error);
        } else if (msg.done) {
          final = msg;
        }
      }
    }
    if (!final) {
      throw new Error('The reply stopped early.');
    }
    pending.innerHTML = renderMarkdown(final.reply);
    history.push({ role: 'assistant', content: final.reply });
    if (final.chatId) {
      chatId = final.chatId;
    }
    await refreshChats();
  } catch (error) {
    pending.remove();
    history.pop();
    if (controller.signal.aborted) {
      if (!inputEl.value.trim()) {
        inputEl.value = text;
        autoSize();
      }
      errorEl.textContent = 'Reply stopped.';
    } else {
      errorEl.textContent = error.message;
    }
  } finally {
    busy = false;
    controller = null;
    sendEl.disabled = false;
    stopEl.hidden = true;
    inputEl.focus();
  }
}

stopEl.addEventListener('click', () => {
  if (controller) {
    controller.abort();
  }
});

formEl.addEventListener('submit', (event) => {
  event.preventDefault();
  const text = inputEl.value.trim();
  if (!text || busy) {
    return;
  }
  inputEl.value = '';
  autoSize();
  send(text);
});

inputEl.addEventListener('input', autoSize);
inputEl.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    formEl.requestSubmit();
  }
});

newChatEl.addEventListener('click', startNewChat);

(async () => {
  await refreshChats();
  if (chats.length > 0) {
    await openChat(chats[0].id);
  }
  inputEl.focus();
})();
