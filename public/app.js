const messagesEl = document.querySelector('#messages');
const formEl = document.querySelector('#form');
const inputEl = document.querySelector('#input');
const sendEl = document.querySelector('#send');
const clearEl = document.querySelector('#clear');
const errorEl = document.querySelector('#error');
const hintEl = document.querySelector('#hint');

let history = [];
let busy = false;

function addBubble(role, text) {
  hintEl?.remove();
  const el = document.createElement('div');
  el.className = `bubble ${role}`;
  el.textContent = text;
  messagesEl.appendChild(el);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  return el;
}

function autoSize() {
  inputEl.style.height = 'auto';
  inputEl.style.height = `${Math.min(inputEl.scrollHeight, 160)}px`;
}

async function send(text) {
  busy = true;
  sendEl.disabled = true;
  errorEl.textContent = '';
  const userMsg = { role: 'user', content: text };
  history.push(userMsg);
  addBubble('user', text);
  const pending = addBubble('assistant pending', 'Thinking...');

  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: history }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed with status ${res.status}.`);
    }
    pending.classList.remove('pending');
    pending.textContent = data.reply;
    history.push({ role: 'assistant', content: data.reply });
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

clearEl.addEventListener('click', () => {
  if (busy) {
    return;
  }
  history = [];
  messagesEl.textContent = '';
  errorEl.textContent = '';
  const hint = document.createElement('p');
  hint.className = 'hint';
  hint.textContent = 'Ask me anything.';
  messagesEl.appendChild(hint);
  inputEl.focus();
});
