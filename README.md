# Personal AI chat

A small personal AI chat app. One Node server keeps your API key, serves a simple chat page and saves your chats to files.

You need Node.js 20 or newer. The app has no dependencies to install.

## Setup

1. Copy the example file and add your key.

   ```sh
   cp .env.example .env
   ```

2. Open `.env` and set `AI_API_KEY` to your key.

3. Start the server.

   ```sh
   npm start
   ```

4. Open http://127.0.0.1:3000 in your browser.

The server reads `.env` by itself. The key stays on the server and never goes to the browser.

## Use

Write a message and press Enter, or press Send. The bot answers with your past messages as context. The answer shows as it is written, word by word.

Replies show simple Markdown: headings, lists, code blocks, inline code, bold and italic text. Other text shows as written. HTML in a reply is shown as text, not as page markup.

While the answer comes in, a Stop button shows next to Send. Press Stop to cancel the reply. The server stops the AI call, the chat is not saved, and your message goes back to the input box.

The left panel lists your saved chats, the newest first. Click a chat to open it. Press "New chat" to start a new one. The page opens your newest chat when you load it, so a refresh does not lose your talk.

## Streaming

The page calls `POST /api/chat/stream`. The server asks the AI service for a stream (`stream: true`) and sends each piece to the page as one JSON line, like `{"delta":"Hi"}`. The last line is `{"done":true,"reply":"...","chatId":"..."}` with the full answer and the chat id. If the service does not stream, the server sends the whole answer as one piece. If the connection drops in the middle, the page shows an error and the chat is not saved.

The page stops a reply by closing the connection (Stop button). The server sees the closed connection, stops the AI call with an `AbortController`, and saves nothing for that turn. An old chat keeps its last saved state.

`POST /api/chat` still works. It waits for the full answer and sends it as one JSON object.

## Saved chats

The server saves each chat as one JSON file in `data/chats/<id>.json`. The file holds the chat id, the title (the first message, cut to 40 characters), the created and updated times, and all messages. The server writes a new file on the first message and updates it after each answer. If the AI call fails, the chat does not change.

To delete a chat, remove its file from `data/chats`. The `data` folder is not in git.

## Other AI services

The server calls any service with an OpenAI-compatible chat API. Set these values in `.env` to change it:

| Name | What it does | Default |
| --- | --- | --- |
| `AI_API_KEY` | Your API key | none |
| `AI_BASE_URL` | The base URL of the service | `https://api.openai.com/v1` |
| `AI_MODEL` | The model name | `gpt-4o-mini` |
| `SYSTEM_PROMPT` | The helper's manner | A friendly personal helper |
| `PORT` | The local port | `3000` |
| `CHAT_DATA_DIR` | The folder for saved chats | `data` next to `server.mjs` |

## Files

- `server.mjs`: the HTTP server and the routes.
- `store.mjs`: the chat file store.
- `ai.mjs`: the calls to the AI service, with and without streaming.
- `public/index.html`, `public/app.js`, `public/markdown.js`, `public/style.css`: the chat page, the saved chat panel and the Markdown renderer.
- `test/server.test.mjs`, `test/chats.test.mjs`, `test/stream.test.mjs`, `test/stop.test.mjs`, `test/markdown.test.mjs`: tests with a fake AI service. They need no key.

## Test

```sh
npm test
```

## Limits

- The server sends the last 20 messages of a chat to the AI. The chat file keeps all messages.
- The chat list reads every file in `data/chats` each time. This is fine for personal use.
- The server listens on `127.0.0.1` only. It is for your own computer.

## License

MIT
