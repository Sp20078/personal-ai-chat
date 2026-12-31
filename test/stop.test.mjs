import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAppServer, createChatStore } from '../server.mjs';

const config = { apiKey: 'k', baseUrl: 'https://x.test/v1', model: 'm', systemPrompt: 'Be kind.' };
const encoder = new TextEncoder();

async function startApp(fetchImpl) {
  const dir = mkdtempSync(join(tmpdir(), 'aichat-stop-'));
  const server = createAppServer({ config, fetchImpl, store: createChatStore(dir) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const close = async () => {
    await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  };
  return { base, dir, close };
}

const pageFetch = async () => ({
  ok: true,
  status: 200,
  headers: new Headers({ 'content-type': 'application/x-ndjson; charset=utf-8' }),
  text: async () => '{"done":true,"reply":"x","chatId":"c-1","title":"x"}\n',
});

test('when the page stops a stream, the server stops the AI call and saves nothing', async () => {
  let upstreamSignal;
  let calls = 0;
  const slowFetch = async (url, init) => {
    calls += 1;
    upstreamSignal = init.signal;
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"One "}}]}\n\n'));
        const stop = () => controller.error(new Error('Stopped.'));
        if (init.signal?.aborted) {
          stop();
        } else {
          init.signal?.addEventListener('abort', stop, { once: true });
        }
      },
    });
    return { ok: true, status: 200, headers: new Headers({ 'content-type': 'text/event-stream' }), body };
  };
  const app = await startApp(slowFetch);
  try {
    const abort = new AbortController();
    const res = await fetch(`${app.base}/api/chat/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'Hello' }] }),
      signal: abort.signal,
    });
    assert.equal(res.status, 200);
    const reader = res.body.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    assert.match(first, /"delta":"One "/);

    abort.abort();
    await new Promise((r) => setTimeout(r, 100));

    assert.equal(calls, 1);
    assert.equal(upstreamSignal.aborted, true);
    assert.deepEqual(await (await fetch(`${app.base}/api/chats`)).json(), { chats: [] });
    assert.equal(existsSync(join(app.dir, 'chats')), false);
  } finally {
    await app.close();
  }
});

test('the page has a Stop button that aborts the stream request', async () => {
  const app = await startApp(pageFetch);
  try {
    const html = await (await fetch(`${app.base}/`)).text();
    assert.match(html, /id="stop"[^>]*>Stop</);
    const script = await (await fetch(`${app.base}/app.js`)).text();
    assert.match(script, /AbortController/);
    assert.match(script, /controller\.abort\(\)/);
    assert.match(script, /#stop/);
  } finally {
    await app.close();
  }
});
