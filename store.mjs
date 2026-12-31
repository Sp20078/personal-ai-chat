import { randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { cleanMessages } from './ai.mjs';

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

export async function saveTurn(store, body, messages, reply) {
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
