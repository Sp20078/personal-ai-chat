export const DEFAULT_SYSTEM_PROMPT = 'You are a friendly personal helper. Give clear and short answers.';
export const MAX_HISTORY = 20;

export function cleanMessages(messages) {
  if (!Array.isArray(messages)) {
    return [];
  }
  return messages
    .filter((item) => item && (item.role === 'user' || item.role === 'assistant'))
    .filter((item) => typeof item.content === 'string' && item.content.trim() !== '')
    .map((item) => ({ role: item.role, content: item.content.trim() }));
}

export function cleanHistory(messages) {
  return cleanMessages(messages).slice(-MAX_HISTORY);
}

export function buildPayload(messages, config) {
  const system = String(config.systemPrompt || '').trim();
  const history = cleanHistory(messages);
  const list = system ? [{ role: 'system', content: system }, ...history] : history;
  return { model: config.model, messages: list };
}

function chatRequest(messages, config, fetchImpl, stream, signal) {
  if (!config.apiKey) {
    const error = new Error('No API key. Set AI_API_KEY in your .env file.');
    error.status = 503;
    return Promise.reject(error);
  }
  const payload = { ...buildPayload(messages, config), ...(stream ? { stream: true } : {}) };
  return fetchImpl(`${config.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify(payload),
    ...(signal ? { signal } : {}),
  }).then((response) => {
    if (!response.ok) {
      const error = new Error(`The AI service returned status ${response.status}.`);
      error.status = 502;
      throw error;
    }
    return response;
  });
}

export async function askModel(messages, config, fetchImpl = fetch) {
  const response = await chatRequest(messages, config, fetchImpl, false);
  const data = await response.json();
  const reply = String(data?.choices?.[0]?.message?.content ?? '').trim();
  if (!reply) {
    const error = new Error('The AI service sent an empty reply.');
    error.status = 502;
    throw error;
  }
  return reply;
}

export async function askModelStream(messages, config, fetchImpl = fetch, onDelta = () => {}, signal) {
  const response = await chatRequest(messages, config, fetchImpl, true, signal);
  const type = response.headers?.get?.('content-type') || '';
  let reply = '';
  if (type.includes('text/event-stream') && response.body) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const takeLine = (line) => {
      const text = line.trim();
      if (!text.startsWith('data:')) {
        return;
      }
      const data = text.slice(5).trim();
      if (!data || data === '[DONE]') {
        return;
      }
      let parsed;
      try {
        parsed = JSON.parse(data);
      } catch {
        return;
      }
      const piece = parsed?.choices?.[0]?.delta?.content;
      if (typeof piece === 'string' && piece) {
        reply += piece;
        onDelta(piece);
      }
    };
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        takeLine(buffer.slice(0, index));
        buffer = buffer.slice(index + 1);
      }
    }
    takeLine(buffer);
  } else {
    const data = await response.json();
    reply = String(data?.choices?.[0]?.message?.content ?? '');
    if (reply) {
      onDelta(reply);
    }
  }
  const clean = reply.trim();
  if (!clean) {
    const error = new Error('The AI service sent an empty reply.');
    error.status = 502;
    throw error;
  }
  return clean;
}
