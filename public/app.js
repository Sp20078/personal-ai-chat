const messagesEl = document.querySelector('#messages');
const formEl = document.querySelector('#form');
const inputEl = document.querySelector('#input');
const sendEl = document.querySelector('#send');
const errorEl = document.querySelector('#error');
const chatListEl = document.querySelector('#chat-list');
const chatEmptyEl = document.querySelector('#chat-empty');
const newChatEl = document.querySelector('#new-chat');

let history = [];
let chatId = null;
let chats = [];
let busy = false;

function addBubble(role, text) {
  messagesEl.querySelector('.hint')?.remove();
  const el = document.createElement('div');
  el.className = `bubble ${role}`;
  el.textContent = text;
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
  errorEl.textContent = '';
  history.push({ role: 'user', content: text });
  addBubble('user', text);
  const pending = addBubble('assistant pending', 'Thinking...');

  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: history, chatId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed with status ${res.status}.`);
    }
    pending.classList.remove('pending');
    pending.textContent = data.reply;
    history.push({ role: 'assistant', content: data.reply });
    if (data.chatId) {
      chatId = data.chatId;
    }
    await refreshChats();
  } catch (error) {
    pending.remove();
    history.pop();
    errorEl.textContent = error.message;
  } finally {
    busy = false;
    sendEl.disabled = false;
    inputEl.focus();
  }
}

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
