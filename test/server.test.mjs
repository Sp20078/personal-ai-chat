import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { askModel, buildPayload, cleanHistory, createAppServer, createChatStore, MAX_HISTORY, parseEnv, readConfig } from '../server.mjs';

const config = {
  apiKey: 'test-key',
  baseUrl: 'https://example.test/v1',
  model: 'test-model',
  systemPrompt: 'Be kind.',
};

function fakeFetch(reply, capture = {}) {
  return async (url, init) => {
    capture.url = url;
    capture.init = init;
    capture.body = JSON.parse(init.body);
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: reply } }] }) };
  };
}

async function startApp(appConfig, fetchImpl) {
  const dir = mkdtempSync(join(tmpdir(), 'aichat-test-'));
  const server = createAppServer({ config: appConfig, fetchImpl, store: createChatStore(dir) });
  server.on('close', () => rmSync(dir, { recursive: true, force: true }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { server, base };
}

test('parseEnv reads keys, skips comments and strips quotes', () => {
  const env = parseEnv('# note\nAI_MODEL=my-model\nAI_API_KEY="abc"\nSYSTEM_PROMPT=\'Be nice\'\n');
  assert.deepEqual(env, { AI_MODEL: 'my-model', AI_API_KEY: 'abc', SYSTEM_PROMPT: 'Be nice' });
});

test('readConfig uses defaults and trims a trailing slash', () => {
  assert.deepEqual(readConfig({}), {
    apiKey: '',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    systemPrompt: 'You are a friendly personal helper. Give clear and short answers.',
  });
  const custom = readConfig({ AI_API_KEY: 'k', AI_BASE_URL: 'https://x.test/v1/', AI_MODEL: 'm', SYSTEM_PROMPT: 'S' });
  assert.equal(custom.apiKey, 'k');
  assert.equal(custom.baseUrl, 'https://x.test/v1');
  assert.equal(custom.model, 'm');
  assert.equal(custom.systemPrompt, 'S');
});

test('cleanHistory drops bad items, trims text and keeps the newest messages', () => {
  const list = [
    { role: 'system', content: 'drop me' },
    { role: 'user', content: '  hello  ' },
    null,
    { role: 'assistant', content: '   ' },
    { role: 'user', content: 42 },
    { role: 'assistant', content: 'hi' },
  ];
  assert.deepEqual(cleanHistory(list), [
    { role: 'user', content: 'hello' },
    { role: 'assistant', content: 'hi' },
  ]);
  assert.deepEqual(cleanHistory('nope'), []);
  const many = Array.from({ length: MAX_HISTORY + 5 }, (_, i) => ({ role: 'user', content: `m${i}` }));
  const kept = cleanHistory(many);
  assert.equal(kept.length, MAX_HISTORY);
  assert.equal(kept[0].content, 'm5');
});

test('buildPayload puts the system prompt first and leaves it out when empty', () => {
  const payload = buildPayload([{ role: 'user', content: 'Hi' }], config);
  assert.equal(payload.model, 'test-model');
  assert.deepEqual(payload.messages, [
    { role: 'system', content: 'Be kind.' },
    { role: 'user', content: 'Hi' },
  ]);
  const noSystem = buildPayload([{ role: 'user', content: 'Hi' }], { ...config, systemPrompt: '' });
  assert.deepEqual(noSystem.messages, [{ role: 'user', content: 'Hi' }]);
});

test('askModel sends the key and the payload, then returns the reply', async () => {
  const capture = {};
  const reply = await askModel([{ role: 'user', content: 'Hello' }], config, fakeFetch('Hi there', capture));
  assert.equal(reply, 'Hi there');
  assert.equal(capture.url, 'https://example.test/v1/chat/completions');
  assert.equal(capture.init.headers.Authorization, 'Bearer test-key');
  assert.equal(capture.body.model, 'test-model');
  assert.equal(capture.body.messages.length, 2);
});

test('askModel gives clear errors for a missing key, a bad status and an empty reply', async () => {
  await assert.rejects(askModel([{ role: 'user', content: 'Hi' }], { ...config, apiKey: '' }), (error) => error.status === 503);
  const failed = async () => ({ ok: false, status: 429, json: async () => ({}) });
  await assert.rejects(askModel([{ role: 'user', content: 'Hi' }], config, failed), (error) => error.status === 502 && /429/.test(error.message));
  const empty = async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '  ' } }] }) });
  await assert.rejects(askModel([{ role: 'user', content: 'Hi' }], config, empty), (error) => error.status === 502 && /empty/.test(error.message));
});

test('the server serves the page, the script and the styles', async (t) => {
  const { server, base } = await startApp(config, fakeFetch('hi'));
  t.after(() => server.close());
  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.match(await page.text(), /Personal chat/);
  const script = await fetch(`${base}/app.js`);
  assert.equal(script.status, 200);
  assert.match(script.headers.get('content-type'), /javascript/);
  const md = await fetch(`${base}/markdown.js`);
  assert.equal(md.status, 200);
  assert.match(md.headers.get('content-type'), /javascript/);
  const css = await fetch(`${base}/style.css`);
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type'), /text\/css/);
  assert.equal((await fetch(`${base}/nope`)).status, 404);
});

test('POST /api/chat sends the history to the model and returns the reply', async (t) => {
  const capture = {};
  const { server, base } = await startApp(config, fakeFetch('Hello back', capture));
  t.after(() => server.close());
  const res = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messages: [
        { role: 'user', content: 'Hi' },
        { role: 'assistant', content: 'Hello' },
        { role: 'user', content: 'How are you?' },
      ],
    }),
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.reply, 'Hello back');
  assert.match(data.chatId, /^c-[a-z0-9-]+$/);
  assert.deepEqual(capture.body.messages.map((m) => m.role), ['system', 'user', 'assistant', 'user']);
});

test('POST /api/chat rejects bad input and reports a missing key', async (t) => {
  const { server, base } = await startApp(config, fakeFetch('hi'));
  t.after(() => server.close());
  const badJson = await fetch(`${base}/api/chat`, { method: 'POST', body: 'not json' });
  assert.equal(badJson.status, 400);
  const noMessages = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: [] }),
  });
  assert.equal(noMessages.status, 400);
  const lastIsBot = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'assistant', content: 'Hi' }] }),
  });
  assert.equal(lastIsBot.status, 400);

  const noKey = await startApp({ ...config, apiKey: '' }, fakeFetch('hi'));
  t.after(() => noKey.server.close());
  const res = await fetch(`${noKey.base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', content: 'Hi' }] }),
  });
  assert.equal(res.status, 503);
  assert.match((await res.json()).error, /AI_API_KEY/);
});
