# Personal AI chat

A small personal AI chat app. One Node server keeps your API key and serves a simple chat page.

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

Write a message and press Enter, or press Send. The bot answers with your past messages as context. Press "New chat" to clear the talk.

## Other AI services

The server calls any service with an OpenAI-compatible chat API. Set these values in `.env` to change it:

| Name | What it does | Default |
| --- | --- | --- |
| `AI_API_KEY` | Your API key | none |
| `AI_BASE_URL` | The base URL of the service | `https://api.openai.com/v1` |
| `AI_MODEL` | The model name | `gpt-4o-mini` |
| `SYSTEM_PROMPT` | The helper's manner | A friendly personal helper |
| `PORT` | The local port | `3000` |

## Files

- `server.mjs`: the HTTP server and the call to the AI service.
- `public/index.html`, `public/app.js`, `public/style.css`: the chat page.
- `test/server.test.mjs`: tests with a fake AI service. They need no key.

## Test

```sh
npm test
```

## Limits

- The server keeps no chat history. Refresh the page and the chat is gone.
- The server keeps the last 20 messages and sends them with each new message.
- The server listens on `127.0.0.1` only. It is for your own computer.

## License

MIT
