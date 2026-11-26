// Ejecuta un encargo contra cualquier API compatible con la de OpenAI
// (/chat/completions): OpenAI, OpenRouter, DeepSeek, o un modelo local con
// Ollama o LM Studio. Solo texto: el agente no tiene herramientas, no lee ni
// escribe archivos. Su respuesta completa es la entrega, y la oficina la guarda.
import { modeloPara, TOKENS_VACIOS } from './comun.mjs';

// Proveedores conocidos: dirección y nombre de la variable con la llave.
// La llave nunca va en el archivo del equipo: se lee del entorno al llamar.
export const PROVEEDORES = {
  openai: { nombre: 'OpenAI', url: 'https://api.openai.com/v1', clave_env: 'OPENAI_API_KEY' },
  openrouter: { nombre: 'OpenRouter', url: 'https://openrouter.ai/api/v1', clave_env: 'OPENROUTER_API_KEY' },
  deepseek: { nombre: 'DeepSeek', url: 'https://api.deepseek.com/v1', clave_env: 'DEEPSEEK_API_KEY' },
  ollama: { nombre: 'Ollama', url: 'http://127.0.0.1:11434/v1', clave_env: null, local: true },
  lmstudio: { nombre: 'LM Studio', url: 'http://127.0.0.1:1234/v1', clave_env: null, local: true },
};

const LOCALES = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/** La dirección, la variable de la llave y el nombre del proveedor de un motor «api». */
export function destinoApi(motor = {}) {
  const base = PROVEEDORES[motor.proveedor] ?? {};
  const url = String(motor.url ?? base.url ?? '').replace(/\/+$/, '');
  const claveEnv = motor.clave_env === undefined ? base.clave_env ?? null : motor.clave_env;
  let host = '';
  let protocolo = '';
  try {
    ({ hostname: host, protocol: protocolo } = new URL(url));
  } catch {}
  return { url, claveEnv, nombre: base.nombre ?? (host || 'API'), local: LOCALES.has(host), protocolo };
}

export function crearMotorApi(opciones) {
  const { modelo = null, tiempo_max_min: tiempoMaxMin = 30, max_tokens: maxTokens = null, temperatura = null } = opciones ?? {};
  const destino = destinoApi(opciones);
  const llamar = opciones?.fetch ?? globalThis.fetch;

  return {
    nombre: 'api',
    etiqueta: `API de ${destino.nombre}`,

    async ejecutar({ agente, sistema, prompt, senal, alEvento }) {
      const modeloAgente = modeloPara(agente, modelo);
      if (!modeloAgente) throw new Error(`Falta el modelo: escribe motor.modelo en el archivo del equipo (por ejemplo, el nombre de un modelo de ${destino.nombre}).`);
      const encabezados = { 'content-type': 'application/json' };
      if (destino.claveEnv) {
        const llave = process.env[destino.claveEnv];
        if (!llave) throw new Error(`Falta la llave de ${destino.nombre}: define la variable ${destino.claveEnv} en la terminal donde abres la oficina.`);
        encabezados.authorization = `Bearer ${llave}`;
      }
      const minutos = agente.tiempo_max_min ?? tiempoMaxMin;
      const tiempo = AbortSignal.timeout(minutos * 60_000);
      const signal = senal ? AbortSignal.any([senal, tiempo]) : tiempo;
      const cuerpo = { model: modeloAgente, messages: [{ role: 'system', content: sistema }, { role: 'user', content: prompt }], stream: false };
      if (maxTokens) cuerpo.max_tokens = maxTokens;
      if (typeof temperatura === 'number') cuerpo.temperature = temperatura;

      alEvento({ tipo: 'estado', texto: `Consulta a ${destino.nombre} (${modeloAgente})` });
      alEvento({ tipo: 'pensando' });
      let respuesta;
      try {
        respuesta = await llamar(`${destino.url}/chat/completions`, { method: 'POST', headers: encabezados, body: JSON.stringify(cuerpo), signal });
      } catch (err) {
        if (senal?.aborted) {
          const e = new Error('Cancelada');
          e.name = 'AbortError';
          throw e;
        }
        if (tiempo.aborted) throw new Error(`Se pasó del tiempo máximo (${minutos} min)`);
        const causa = err?.cause?.code ?? err?.code;
        throw new Error(causa === 'ECONNREFUSED' ? `No responde ${destino.url}. ¿Está abierto ${destino.nombre}?` : `No se pudo llamar a ${destino.nombre}: ${err?.cause?.message ?? err.message}`);
      }
      const texto = await respuesta.text();
      let datos = null;
      try {
        datos = JSON.parse(texto);
      } catch {}
      if (!respuesta.ok) {
        const detalle = datos?.error?.message ?? datos?.message ?? texto.slice(0, 300);
        throw new Error(`${destino.nombre} respondió ${respuesta.status}${respuesta.status === 401 ? ' (la llave no sirve)' : ''}: ${detalle}`);
      }
      const contenido = datos?.choices?.[0]?.message?.content;
      const salida = Array.isArray(contenido) ? contenido.map((p) => p?.text ?? '').join('') : String(contenido ?? '');
      const u = datos?.usage ?? {};
      const tokens = { ...TOKENS_VACIOS(), entrada: u.prompt_tokens ?? 0, salida: u.completion_tokens ?? 0, cache_leida: u.prompt_tokens_details?.cached_tokens ?? 0 };
      const uso = { sesion: null, costo: typeof u.cost === 'number' ? u.cost : null, turnos: 1, credito: destino.local ? null : 'api', tokens, modelo: datos?.model ?? modeloAgente, denegaciones: [] };
      if (!salida.trim()) {
        const e = new Error(`${destino.nombre} respondió vacío${datos?.choices?.[0]?.finish_reason ? ` (${datos.choices[0].finish_reason})` : ''}.`);
        e.uso = uso;
        throw e;
      }
      alEvento({ tipo: 'texto', texto: salida });
      return { texto: salida, ...uso };
    },
  };
}
