import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { askModelStream, createAppServer, createChatStore } from '../server.mjs';

const config = { apiKey: 'k', baseUrl: 'https://x.test/v1', model: 'm', systemPrompt: 'Be kind.' };
const encoder = new TextEncoder();

function sseFetch(parts, capture = {}) {
  capture.body = null;
  return async (url, init) => {
    capture.body = JSON.parse(init.body);
    const text = parts.map((p) => `data: ${JSON.stringify({ choices: [{ delta: { content: p } }] })}\n\n`).join('') + 'data: [DONE]\n\n';
    // Split the text into odd pieces so lines cross chunk borders.
    const chunks = [text.slice(0, 19), text.slice(19, 47), text.slice(47)];
    let i = 0;
    const body = new ReadableStream({
      pull(controller) {
        if (i < chunks.length) {
          controller.enqueue(encoder.encode(chunks[i++]));
        } else {
          controller.close();
        }
      },
    });
    return { ok: true, status: 200, headers: new Headers({ 'content-type': 'text/event-stream' }), body };
  };
}

async function startApp(fetchImpl, appConfig = config) {
  const dir = mkdtempSync(join(tmpdir(), 'aichat-stream-'));
  const server = createAppServer({ config: appConfig, fetchImpl, store: createChatStore(dir) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const close = async () => {
    await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  };
  return { base, dir, close };
}

const post = (base, path, body) => fetch(`${base}${path}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
const readLines = async (res) => (await res.text()).trim().split('\n').map((line) => JSON.parse(line));

test('askModelStream sends pieces as they come and returns the trimmed reply', async () => {
  const capture = {};
  const seen = [];
  const reply = await askModelStream(
    [{ role: 'user', content: 'Hi' }],
    config,
    sseFetch(['  Hel', 'lo', ' ', 'world  '], capture),
    (delta) => seen.push(delta),
  );
  assert.equal(reply, 'Hello world');
  assert.deepEqual(seen, ['  Hel', 'lo', ' ', 'world  ']);
  assert.equal(capture.body.stream, true);
  assert.equal(capture.body.model, 'm');
  assert.equal(capture.body.messages[0].role, 'system');
});

test('askModelStream works when the service sends one JSON answer instead of a stream', async () => {
  const jsonFetch = async () => ({
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => ({ choices: [{ message: { content: ' All at once ' } }] }),
  });
  const seen = [];
  const reply = await askModelStream([{ role: 'user', content: 'Hi' }], config, jsonFetch, (d) => seen.push(d));
  assert.equal(reply, 'All at once');
  assert.deepEqual(seen, [' All at once ']);
});

test('askModelStream gives clear errors for a missing key, a bad status and an empty stream', async () => {
  await assert.rejects(askModelStream([{ role: 'user', content: 'Hi' }], { ...config, apiKey: '' }), (e) => e.status === 503);
  const failed = async () => ({ ok: false, status: 429, headers: new Headers({}), json: async () => ({}) });
  await assert.rejects(askModelStream([{ role: 'user', content: 'Hi' }], config, failed), (e) => e.status === 502 && /429/.test(e.message));
  await assert.rejects(askModelStream([{ role: 'user', content: 'Hi' }], config, sseFetch(['  '])), (e) => e.status === 502 && /empty/.test(e.message));
});

test('POST /api/chat/stream sends delta lines and a done line, then saves the chat', async () => {
  const capture = {};
  const app = await startApp(sseFetch(['Hi ', 'there'], capture));
  try {
    const res = await post(app.base, '/api/chat/stream', { messages: [{ role: 'user', content: 'Hello' }] });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /ndjson/);
    const lines = await readLines(res);
    assert.deepEqual(lines.filter((l) => l.delta).map((l) => l.delta).join(''), 'Hi there');
    const done = lines.at(-1);
    assert.equal(done.done, true);
    assert.equal(done.reply, 'Hi there');
    assert.equal(done.title, 'Hello');
    assert.equal(capture.body.stream, true);

    const { chat } = await (await fetch(`${app.base}/api/chats/${done.chatId}`)).json();
    assert.deepEqual(chat.messages.map((m) => m.content), ['Hello', 'Hi there']);

    // The next turn goes into the same saved chat.
    const next = await post(app.base, '/api/chat/stream', {
      chatId: done.chatId,
      messages: [...chat.messages, { role: 'user', content: 'Again' }],
    });
    const done2 = (await readLines(next)).at(-1);
    assert.equal(done2.chatId, done.chatId);
    const after = await (await fetch(`${app.base}/api/chats/${done.chatId}`)).json();
    assert.equal(after.chat.messages.length, 4);
  } finally {
    await app.close();
  }
});

test('a missing key or bad input gives a JSON error before any stream starts', async () => {
  const app = await startApp(sseFetch(['x']), { ...config, apiKey: '' });
  try {
    const noKey = await post(app.base, '/api/chat/stream', { messages: [{ role: 'user', content: 'Hi' }] });
    assert.equal(noKey.status, 503);
    assert.match(noKey.headers.get('content-type'), /json/);
    assert.match((await noKey.json()).error, /AI_API_KEY/);
  } finally {
    await app.close();
  }
  const app2 = await startApp(sseFetch(['x']));
  try {
    assert.equal((await post(app2.base, '/api/chat/stream', { messages: [] })).status, 400);
    assert.equal((await post(app2.base, '/api/chat/stream', { messages: [{ role: 'assistant', content: 'Hey' }] })).status, 400);
    const badJson = await fetch(`${app2.base}/api/chat/stream`, { method: 'POST', body: 'not json' });
    assert.equal(badJson.status, 400);
  } finally {
    await app2.close();
  }
});

test('a break in the middle of a stream reports an error line and saves nothing', async () => {
  const brokenFetch = async () => {
    let step = 0;
    return {
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'text/event-stream' }),
      body: new ReadableStream({
        pull(controller) {
          if (step === 0) {
            step = 1;
            controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"Par"}}]}\n\n'));
          } else {
            controller.error(new Error('The connection dropped.'));
          }
        },
      }),
    };
  };
  const app = await startApp(brokenFetch);
  try {
    const res = await post(app.base, '/api/chat/stream', { messages: [{ role: 'user', content: 'Hello' }] });
    assert.equal(res.status, 200);
    const lines = await readLines(res);
    assert.deepEqual(lines[0], { delta: 'Par' });
    assert.match(lines.at(-1).error, /dropped/);
    assert.deepEqual(await (await fetch(`${app.base}/api/chats`)).json(), { chats: [] });
    assert.equal(existsSync(join(app.dir, 'chats')), false);
  } finally {
    await app.close();
  }
});

test('the page script uses the stream route', async () => {
  const app = await startApp(sseFetch(['x']));
  try {
    const script = await (await fetch(`${app.base}/app.js`)).text();
    assert.match(script, /\/api\/chat\/stream/);
    assert.match(script, /getReader\(\)/);
  } finally {
    await app.close();
  }
});

