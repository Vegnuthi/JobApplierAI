// llm.js — one small adapter over three LLM providers.
// Every provider takes the same input ({ system, prompt, json }) and returns plain text,
// so the rest of the app never needs to know which API it is talking to.

export const PROVIDERS = {
  gemini: {
    label: 'Google Gemini (free tier available)',
    defaultModel: 'gemini-flash-latest',
    keyUrl: 'https://aistudio.google.com/apikey',
  },
  openai: {
    label: 'OpenAI',
    defaultModel: 'gpt-4o-mini',
    keyUrl: 'https://platform.openai.com/api-keys',
  },
  anthropic: {
    label: 'Anthropic Claude',
    defaultModel: 'claude-sonnet-5-5',
    keyUrl: 'https://console.anthropic.com/settings/keys',
  },
};

export async function callLLM({ provider, apiKey, model, system, prompt, json = false, temperature = 0.4 }) {
  if (!PROVIDERS[provider]) throw new Error(`Unknown provider: ${provider}`);
  if (!apiKey) throw new Error('Add your API key in Settings first.');
  const m = (model || '').trim() || PROVIDERS[provider].defaultModel;

  switch (provider) {
    case 'gemini': {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`;
      const data = await post(url, { 'x-goog-api-key': apiKey }, {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature, ...(json ? { responseMimeType: 'application/json' } : {}) },
      });
      const parts = data?.candidates?.[0]?.content?.parts || [];
      const text = parts.map((p) => p.text || '').join('');
      if (!text) throw new Error(`Gemini returned no text (finish reason: ${data?.candidates?.[0]?.finishReason || 'unknown'}).`);
      return text;
    }

    case 'openai': {
      const data = await post('https://api.openai.com/v1/chat/completions', { Authorization: `Bearer ${apiKey}` }, {
        model: m,
        temperature,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: prompt },
        ],
        ...(json ? { response_format: { type: 'json_object' } } : {}),
      });
      const text = data?.choices?.[0]?.message?.content;
      if (!text) throw new Error('OpenAI returned no text.');
      return text;
    }

    case 'anthropic': {
      const data = await post('https://api.anthropic.com/v1/messages', {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        // Required for calling the API straight from a browser (bring-your-own-key apps).
        'anthropic-dangerous-direct-browser-access': 'true',
      }, {
        model: m,
        max_tokens: 4096,
        system: json ? `${system}\n\nRespond with a single valid JSON object and nothing else.` : system,
        messages: [{ role: 'user', content: prompt }],
      });
      const text = (data?.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
      if (!text) throw new Error('Claude returned no text.');
      return text;
    }
  }
}

// Overloaded / temporary server errors are retried automatically with backoff.
const RETRYABLE = new Set([500, 502, 503, 504, 529]);
const RETRY_DELAYS = [2000, 5000, 10000];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function post(url, headers, body) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await postOnce(url, headers, body);
    } catch (err) {
      if (!RETRYABLE.has(err.status) || attempt >= RETRY_DELAYS.length) {
        if (RETRYABLE.has(err.status)) {
          err.message = `The AI provider is overloaded right now (${err.status}). Wait a minute and try again, or switch to a lighter model in Settings (e.g. gemini-flash-lite-latest).`;
        }
        throw err;
      }
      onRetry?.(attempt + 1, RETRY_DELAYS.length);
      await sleep(RETRY_DELAYS[attempt]);
    }
  }
}

let onRetry = null;
export function setRetryListener(fn) { onRetry = fn; }

async function postOnce(url, headers, body) {
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  } catch (err) {
    throw new Error(`Network error — check your connection. (${err.message})`);
  }
  const raw = await res.text();
  let data = null;
  try { data = JSON.parse(raw); } catch { /* non-JSON error page */ }
  if (!res.ok) {
    const msg = data?.error?.message || data?.message || raw.slice(0, 200) || res.statusText;
    const fail = (text) => Object.assign(new Error(text), { status: res.status });
    if (res.status === 401 || res.status === 403) throw fail(`API key rejected (${res.status}): ${msg}`);
    if (res.status === 429) throw fail(`Rate limit or quota reached (429): ${msg}`);
    if (res.status === 404) throw fail(`Model not found (404) — check the model name in Settings. ${msg}`);
    throw fail(`API error ${res.status}: ${msg}`);
  }
  return data;
}

// Models sometimes wrap JSON in ```json fences or add a sentence around it.
export function parseJSON(text) {
  const cleaned = String(text).replace(/```(?:json)?/gi, '').trim();
  try { return JSON.parse(cleaned); } catch { /* fall through */ }
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try { return JSON.parse(cleaned.slice(start, end + 1)); } catch { /* fall through */ }
  }
  throw new Error('The model returned malformed JSON. Try again or switch model.');
}
