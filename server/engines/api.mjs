// Runs an assignment against any OpenAI-compatible API
// (/chat/completions): OpenAI, OpenRouter, DeepSeek, or a local model with
// Ollama or LM Studio. Text only: the agent has no tools and neither reads nor
// writes files. Its full answer is the delivery, and the office saves it.
import { modelFor, EMPTY_TOKENS } from './common.mjs';

// Known providers: address and name of the variable holding the key.
// The key never goes in the team file: it is read from the environment when calling.
export const PROVIDERS = {
  openai: { name: 'OpenAI', url: 'https://api.openai.com/v1', api_key_env: 'OPENAI_API_KEY' },
  openrouter: { name: 'OpenRouter', url: 'https://openrouter.ai/api/v1', api_key_env: 'OPENROUTER_API_KEY' },
  deepseek: { name: 'DeepSeek', url: 'https://api.deepseek.com/v1', api_key_env: 'DEEPSEEK_API_KEY' },
  ollama: { name: 'Ollama', url: 'http://127.0.0.1:11434/v1', api_key_env: null, local: true },
  lmstudio: { name: 'LM Studio', url: 'http://127.0.0.1:1234/v1', api_key_env: null, local: true },
};

const LOCAL = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/** The address, the key variable and the provider name of an «api» engine. */
export function apiTarget(engine = {}) {
  const base = PROVIDERS[engine.provider] ?? {};
  const url = String(engine.url ?? base.url ?? '').replace(/\/+$/, '');
  const apiKeyEnv = engine.api_key_env === undefined ? base.api_key_env ?? null : engine.api_key_env;
  let host = '';
  let protocol = '';
  try {
    ({ hostname: host, protocol: protocol } = new URL(url));
  } catch {}
  return { url, apiKeyEnv, name: base.name ?? (host || 'API'), local: LOCAL.has(host), protocol };
}

export function createApiEngine(options) {
  const { model = null, max_minutes: maxMinutes = 30, max_tokens: maxTokens = null, temperature = null } = options ?? {};
  const target = apiTarget(options);
  const call = options?.fetch ?? globalThis.fetch;

  return {
    name: 'api',
    label: `API de ${target.name}`,

    async execute({ agent, system, prompt, signal: abortSignal, onEvent }) {
      const agentModel = modelFor(agent, model);
      if (!agentModel) throw new Error(`Falta el modelo: escribe engine.model en el archivo del equipo (por ejemplo, el nombre de un modelo de ${target.name}).`);
      const headers = { 'content-type': 'application/json' };
      if (target.apiKeyEnv) {
        const key = process.env[target.apiKeyEnv];
        if (!key) throw new Error(`Falta la llave de ${target.name}: define la variable ${target.apiKeyEnv} en la terminal donde abres la oficina.`);
        headers.authorization = `Bearer ${key}`;
      }
      const minutes = agent.max_minutes ?? maxMinutes;
      const time = AbortSignal.timeout(minutes * 60_000);
      const signal = abortSignal ? AbortSignal.any([abortSignal, time]) : time;
      const body = { model: agentModel, messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }], stream: false };
      if (maxTokens) body.max_tokens = maxTokens;
      if (typeof temperature === 'number') body.temperature = temperature;

      onEvent({ type: 'status', text: `Consulta a ${target.name} (${agentModel})` });
      onEvent({ type: 'thinking' });
      let answer;
      try {
        answer = await call(`${target.url}/chat/completions`, { method: 'POST', headers: headers, body: JSON.stringify(body), signal });
      } catch (err) {
        if (abortSignal?.aborted) {
          const e = new Error('Cancelada');
          e.name = 'AbortError';
          throw e;
        }
        if (time.aborted) throw new Error(`Se pasó del tiempo máximo (${minutes} min)`);
        const cause = err?.cause?.code ?? err?.code;
        throw new Error(cause === 'ECONNREFUSED' ? `No responde ${target.url}. ¿Está abierto ${target.name}?` : `No se pudo llamar a ${target.name}: ${err?.cause?.message ?? err.message}`);
      }
      const text = await answer.text();
      let data = null;
      try {
        data = JSON.parse(text);
      } catch {}
      if (!answer.ok) {
        const detail = data?.error?.message ?? data?.message ?? text.slice(0, 300);
        throw new Error(`${target.name} respondió ${answer.status}${answer.status === 401 ? ' (la llave no sirve)' : ''}: ${detail}`);
      }
      const content = data?.choices?.[0]?.message?.content;
      const output = Array.isArray(content) ? content.map((p) => p?.text ?? '').join('') : String(content ?? '');
      const u = data?.usage ?? {};
      const tokens = { ...EMPTY_TOKENS(), input: u.prompt_tokens ?? 0, output: u.completion_tokens ?? 0, cache_read: u.prompt_tokens_details?.cached_tokens ?? 0 };
      const usage = { session: null, cost: typeof u.cost === 'number' ? u.cost : null, turns: 1, billing: target.local ? null : 'api', tokens, model: data?.model ?? agentModel, denials: [] };
      if (!output.trim()) {
        const e = new Error(`${target.name} respondió vacío${data?.choices?.[0]?.finish_reason ? ` (${data.choices[0].finish_reason})` : ''}.`);
        e.usage = usage;
        throw e;
      }
      onEvent({ type: 'text', text: output });
      return { text: output, ...usage };
    },
  };
}
