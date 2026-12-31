import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAppServer, createChatStore, makeTitle, newChatId, validChatId } from '../server.mjs';

const config = { apiKey: 'k', baseUrl: 'https://x.test/v1', model: 'm', systemPrompt: 'Be kind.' };

function fakeFetch(reply) {
  return async (url, init) => {
    fakeFetch.lastBody = JSON.parse(init.body);
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: reply } }] }) };
  };
}

async function startApp(fetchImpl) {
  const dir = mkdtempSync(join(tmpdir(), 'aichat-chats-'));
  const server = createAppServer({ config, fetchImpl, store: createChatStore(dir) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const close = async () => {
    await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  };
  return { base, dir, close };
}

const postChat = (base, body) => fetch(`${base}/api/chat`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
const getJson = async (url) => (await fetch(url)).json();

test('makeTitle makes a short one-line title and ids are safe', () => {
  assert.equal(makeTitle('  Hello\n  world  '), 'Hello world');
  assert.equal(makeTitle('x'.repeat(60)).length, 40);
  assert.equal(makeTitle('   '), 'New chat');
  assert.equal(validChatId(newChatId()), true);
  for (const bad of ['../secret', 'a/b', 'abc', 42]) {
    assert.equal(validChatId(bad), false);
  }
});

test('the store saves one file per chat and lists the newest first', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aichat-store-'));
  try {
    const store = createChatStore(dir);
    assert.deepEqual(await store.list(), []);
    assert.equal(await store.get('c-missing-000'), null);
    const older = { id: 'c-older-0001', title: 'Older', createdAt: '2026-12-30T10:00:00.000Z', updatedAt: '2026-12-30T10:00:00.000Z', messages: [{ role: 'user', content: 'One' }] };
    const newer = { id: 'c-newer-0002', title: 'Newer', createdAt: '2026-12-31T10:00:00.000Z', updatedAt: '2026-12-31T10:00:00.000Z', messages: [{ role: 'user', content: 'Two' }, { role: 'assistant', content: 'Hi' }] };
    await store.save(older);
    await store.save(newer);
    const file = join(dir, 'chats', 'c-older-0001.json');
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), older);
    assert.deepEqual(await store.get('c-older-0001'), older);
    assert.deepEqual(await store.list(), [
      { id: 'c-newer-0002', title: 'Newer', updatedAt: '2026-12-31T10:00:00.000Z', count: 2 },
      { id: 'c-older-0001', title: 'Older', updatedAt: '2026-12-30T10:00:00.000Z', count: 1 },
    ]);
    // A new store on the same folder sees the same chats after a restart.
    assert.equal((await createChatStore(dir).list()).length, 2);
    // Broken files and other files in the folder do not break the list.
    writeFileSync(join(dir, 'chats', 'broken.json'), 'not json');
    writeFileSync(join(dir, 'chats', 'notes.txt'), 'hello');
    assert.equal((await store.list()).length, 2);
    await assert.rejects(store.save({ id: '../bad', messages: [] }), /Bad chat id/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a chat is saved on the first message and grows on the next one', async () => {
  const app = await startApp(fakeFetch('Hi!'));
  try {
    const first = await (await postChat(app.base, { messages: [{ role: 'user', content: '  Hello there  ' }] })).json();
    assert.equal(first.reply, 'Hi!');
    assert.equal(first.title, 'Hello there');
    assert.equal(validChatId(first.chatId), true);

    const list = await getJson(`${app.base}/api/chats`);
    assert.deepEqual(list.chats, [{ id: first.chatId, title: 'Hello there', updatedAt: list.chats[0].updatedAt, count: 2 }]);

    const file = join(app.dir, 'chats', `${first.chatId}.json`);
    assert.equal(existsSync(file), true);
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    assert.match(saved.createdAt, /^\d{4}-\d{2}-\d{2}T/);
    assert.deepEqual(saved.messages, [
      { role: 'user', content: 'Hello there' },
      { role: 'assistant', content: 'Hi!' },
    ]);

    // A refresh reads the chat back with both messages.
    const { chat } = await getJson(`${app.base}/api/chats/${first.chatId}`);
    assert.deepEqual(chat.messages, saved.messages);

    const second = await (await postChat(app.base, {
      chatId: first.chatId,
      messages: [
        { role: 'user', content: 'Hello there' },
        { role: 'assistant', content: 'Hi!' },
        { role: 'user', content: 'Again' },
      ],
    })).json();
    assert.equal(second.chatId, first.chatId);
    const after = await getJson(`${app.base}/api/chats/${first.chatId}`);
    assert.deepEqual(after.chat.messages.map((m) => m.content), ['Hello there', 'Hi!', 'Again', 'Hi!']);
    assert.equal((await getJson(`${app.base}/api/chats`)).chats.length, 1);
    assert.equal((await getJson(`${app.base}/api/chats`)).chats[0].count, 4);
  } finally {
    await app.close();
  }
});

test('saved chats keep all messages, but the model sees only the last 20', async () => {
  const app = await startApp(fakeFetch('Ok'));
  try {
    const messages = Array.from({ length: 25 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `m${i}` }));
    const data = await (await postChat(app.base, { messages })).json();
    // One system prompt plus 20 messages go to the model.
    assert.equal(fakeFetch.lastBody.messages.length, 21);
    const { chat } = await getJson(`${app.base}/api/chats/${data.chatId}`);
    assert.equal(chat.messages.length, 26);
    assert.equal(chat.messages[0].content, 'm0');
    assert.equal(chat.messages[25].content, 'Ok');
  } finally {
    await app.close();
  }
});

test('a failed model call saves nothing and bad ids give 404', async () => {
  const failing = async () => ({ ok: false, status: 500, json: async () => ({}) });
  const app = await startApp(failing);
  try {
    const res = await postChat(app.base, { messages: [{ role: 'user', content: 'Hello' }] });
    assert.equal(res.status, 502);
    assert.deepEqual(await getJson(`${app.base}/api/chats`), { chats: [] });
    assert.equal(existsSync(join(app.dir, 'chats')), false);
    assert.equal((await fetch(`${app.base}/api/chats/c-missing-0000`)).status, 404);
    assert.equal((await fetch(`${app.base}/api/chats/..%2Fsecret`)).status, 404);
    assert.equal((await fetch(`${app.base}/api/chats/not%20valid`)).status, 404);
    assert.equal(existsSync(join(app.dir, 'chats')), false);
  } finally {
    await app.close();
  }
});

test('the page has the saved chat panel', async () => {
  const app = await startApp(fakeFetch('Hi'));
  try {
    const html = await (await fetch(`${app.base}/`)).text();
    assert.match(html, /id="chat-list"/);
    assert.match(html, /id="new-chat"/);
    const script = await (await fetch(`${app.base}/app.js`)).text();
    assert.match(script, /\/api\/chats/);
  } finally {
    await app.close();
  }
});
