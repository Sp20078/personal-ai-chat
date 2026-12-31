#!/usr/bin/env node
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { askModel, askModelStream, cleanHistory, cleanMessages, DEFAULT_SYSTEM_PROMPT } from './ai.mjs';

export { DEFAULT_SYSTEM_PROMPT, MAX_HISTORY, askModel, askModelStream, buildPayload, cleanHistory, cleanMessages } from './ai.mjs';

const rootDir = dirname(fileURLToPath(import.meta.url));
const publicDir = join(rootDir, 'public');
const MAX_BODY_BYTES = 100_000;

const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};

export function parseEnv(text) {
  const out = {};
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    const at = line.indexOf('=');
    if (at < 1) {
      continue;
    }
    const key = line.slice(0, at).trim();
    let value = line.slice(at + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

function loadDotEnv() {
  let text;
  try {
    text = readFileSync(join(rootDir, '.env'), 'utf8');
  } catch {
    return;
  }
  for (const [key, value] of Object.entries(parseEnv(text))) {
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

export function readConfig(env = process.env) {
  return {
    apiKey: env.AI_API_KEY || env.OPENAI_API_KEY || '',
    baseUrl: (env.AI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, ''),
    model: env.AI_MODEL || 'gpt-4o-mini',
    systemPrompt: env.SYSTEM_PROMPT || DEFAULT_SYSTEM_PROMPT,
  };
}

export function validChatId(id) {
  return typeof id === 'string' && /^[a-z0-9-]{6,64}$/.test(id);
}

export function newChatId() {
  return `c-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
}

export function makeTitle(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  return clean.slice(0, 40) || 'New chat';
}

export function createChatStore(dataDir) {
  const dir = join(resolve(dataDir), 'chats');
  const fileFor = (id) => join(dir, `${id}.json`);
  return {
    dir,
    async list() {
      let names;
      try {
        names = await readdir(dir);
      } catch (error) {
        if (error.code === 'ENOENT') {
          return [];
        }
        throw error;
      }
      const chats = [];
      for (const name of names) {
        if (!name.endsWith('.json')) {
          continue;
        }
        try {
          const chat = JSON.parse(await readFile(join(dir, name), 'utf8'));
          if (validChatId(chat.id) && Array.isArray(chat.messages)) {
            chats.push(chat);
          }
        } catch {
          // Skip files that are not valid chats.
        }
      }
      return chats
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
        .map((chat) => ({
          id: chat.id,
          title: chat.title || 'New chat',
          updatedAt: chat.updatedAt,
          count: chat.messages.length,
        }));
    },
    async get(id) {
      if (!validChatId(id)) {
        return null;
      }
      try {
        return JSON.parse(await readFile(fileFor(id), 'utf8'));
      } catch (error) {
        if (error.code === 'ENOENT') {
          return null;
        }
        throw error;
      }
    },
    async save(chat) {
      if (!validChatId(chat.id)) {
        throw new Error('Bad chat id.');
      }
      await mkdir(dir, { recursive: true });
      const file = fileFor(chat.id);
      await writeFile(`${file}.tmp`, JSON.stringify(chat, null, 2));
      await rename(`${file}.tmp`, file);
    },
  };
}

async function saveTurn(store, body, messages, reply) {
  const now = new Date().toISOString();
  let chat = typeof body?.chatId === 'string' ? await store.get(body.chatId) : null;
  if (!chat) {
    chat = {
      id: newChatId(),
      title: makeTitle(messages.find((item) => item.role === 'user')?.content),
      createdAt: now,
      messages: [],
    };
  }
  chat.messages = [...cleanMessages(body.messages), { role: 'assistant', content: reply }];
  chat.updatedAt = now;
  await store.save(chat);
  return chat;
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const error = new Error('The message is too long.');
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function serveFile(res, name) {
  try {
    const body = await readFile(join(publicDir, name));
    res.writeHead(200, { 'Content-Type': contentTypes[extname(name)] || 'text/plain; charset=utf-8' });
    res.end(body);
  } catch {
    sendJson(res, 404, { error: 'Not found.' });
  }
}

export function createAppServer({
  config,
  fetchImpl = fetch,
  store = createChatStore(process.env.CHAT_DATA_DIR || join(rootDir, 'data')),
} = {}) {
  return createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/') {
      return serveFile(res, 'index.html');
    }
    if (req.method === 'GET' && ['/app.js', '/style.css'].includes(url.pathname)) {
      return serveFile(res, url.pathname.slice(1));
    }
    if (req.method === 'GET' && url.pathname === '/api/chats') {
      try {
        return sendJson(res, 200, { chats: await store.list() });
      } catch {
        return sendJson(res, 500, { error: 'Could not read chats.' });
      }
    }
    const chatMatch = url.pathname.match(/^\/api\/chats\/([^/]+)$/);
    if (req.method === 'GET' && chatMatch) {
      let id = '';
      try {
        id = decodeURIComponent(chatMatch[1]);
      } catch {
        return sendJson(res, 400, { error: 'Bad chat id.' });
      }
      try {
        const chat = await store.get(id);
        if (!chat) {
          return sendJson(res, 404, { error: 'Chat not found.' });
        }
        return sendJson(res, 200, { chat });
      } catch {
        return sendJson(res, 500, { error: 'Could not read the chat.' });
      }
    }
    if (req.method === 'POST' && (url.pathname === '/api/chat' || url.pathname === '/api/chat/stream')) {
      let body;
      try {
        body = JSON.parse(await readBody(req));
      } catch (error) {
        return sendJson(res, error.status || 400, { error: error.status ? error.message : 'Bad JSON.' });
      }
      const messages = cleanHistory(body?.messages);
      if (messages.length === 0 || messages[messages.length - 1].role !== 'user') {
        return sendJson(res, 400, { error: 'Send a message first.' });
      }
      if (url.pathname === '/api/chat') {
        let reply;
        try {
          reply = await askModel(messages, config, fetchImpl);
        } catch (error) {
          return sendJson(res, error.status || 500, { error: error.message || 'Something went wrong.' });
        }
        try {
          const chat = await saveTurn(store, body, messages, reply);
          return sendJson(res, 200, { reply, chatId: chat.id, title: chat.title });
        } catch {
          return sendJson(res, 500, { error: 'Could not save the chat.' });
        }
      }
      // Stream the reply to the page as one JSON object per line.
      let started = false;
      const send = (obj) => {
        if (!started) {
          started = true;
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache' });
        }
        res.write(`${JSON.stringify(obj)}\n`);
      };
      try {
        const reply = await askModelStream(messages, config, fetchImpl, (delta) => send({ delta }));
        let chat;
        try {
          chat = await saveTurn(store, body, messages, reply);
        } catch {
          send({ error: 'Could not save the chat.' });
          res.end();
          return;
        }
        send({ done: true, reply, chatId: chat.id, title: chat.title });
      } catch (error) {
        if (!started) {
          return sendJson(res, error.status || 500, { error: error.message || 'Something went wrong.' });
        }
        send({ error: error.message || 'Something went wrong.' });
      }
      res.end();
      return;
    }
    sendJson(res, 404, { error: 'Not found.' });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  loadDotEnv();
  const config = readConfig();
  const server = createAppServer({ config });
  const port = Number(process.env.PORT || 3000);
  server.listen(port, '127.0.0.1', () => {
    console.log(`Personal chat is on http://127.0.0.1:${port}`);
    if (!config.apiKey) {
      console.log('No AI_API_KEY set. Copy .env.example to .env and add your key.');
    }
  });
}
