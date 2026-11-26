// Ejecuta un encargo con Antigravity CLI («agy», de Google, el reemplazo de Gemini
// CLI para cuentas personales) en modo no interactivo y traduce sus eventos.
//
// Permisos: quien solo lee corre en el modo «default» (lo que pida aprobación se
// rechaza solo); quien escribe, en el modo automático de agy (edita su carpeta y corre
// comandos seguros; lo arriesgado se rechaza). Siempre con el aislamiento de terminal.
import { conReanudar, correrProceso, modeloPara, permisosDe, resumirEntrada, TOKENS_VACIOS, ultimasLineas } from './comun.mjs';

const NOMBRE = 'Antigravity CLI';
const INSTALAR = 'curl -fsSL https://antigravity.google/cli/install.sh | bash';
const HERRAMIENTAS = { run_command: 'Bash', view_file: 'Read', read_file: 'Read', write_to_file: 'Write', replace_file_content: 'Edit', multi_replace_file_content: 'Edit', grep_search: 'Grep', list_dir: 'LS', search_web: 'WebSearch', read_url_content: 'WebFetch' };

export function leerEventoAntigravity(ev, estado, alEvento) {
  const tipo = ev.event ?? ev.type;
  if (ev.conversation_id) estado.sesion = ev.conversation_id;
  if (tipo === 'init') {
    estado.modelo = ev.init?.model ?? estado.modelo;
    alEvento({ tipo: 'estado', texto: `Sesión iniciada${estado.modelo ? ` (${estado.modelo})` : ''}` });
  } else if (tipo === 'step_update') {
    const p = ev.step_update ?? {};
    if (p.conversation_id) estado.sesion = p.conversation_id;
    if (p.step_type === 'agent_response') {
      const clave = p.step_index ?? 'r';
      if (typeof p.text_delta === 'string') estado.respuestas.set(clave, (estado.respuestas.get(clave) ?? '') + p.text_delta);
      if (p.state === 'DONE' && estado.respuestas.get(clave)?.trim()) alEvento({ tipo: 'texto', texto: estado.respuestas.get(clave) });
      else alEvento({ tipo: 'pensando' });
    } else if (p.step_type === 'tool' && !estado.vistas.has(p.step_index)) {
      estado.vistas.add(p.step_index);
      estado.turnos += 1;
      const nombre = p.tool_name ?? p.tool_info?.name;
      const params = p.tool_info?.parameters ?? {};
      const ruta = params.TargetFile ?? params.AbsolutePath ?? params.file_path;
      alEvento({ tipo: 'herramienta', herramienta: HERRAMIENTAS[nombre] ?? nombre ?? '?', texto: resumirEntrada(params), ruta: typeof ruta === 'string' && /Write|Edit/.test(HERRAMIENTAS[nombre] ?? '') ? ruta : undefined });
    } else if (p.step_type === 'tool' && p.state === 'DONE' && p.tool_info?.error) {
      const m = p.tool_info.error.message ?? '';
      if (/permi|approv|denied|not allowed/i.test(m)) estado.negadas.push({ herramienta: HERRAMIENTAS[p.tool_name] ?? p.tool_name ?? '?', detalle: m.slice(0, 160) });
    }
  } else if (tipo === 'result') {
    const r = ev.result ?? ev;
    if (r.conversation_id) estado.sesion = r.conversation_id;
    if (typeof r.response === 'string' && r.response.trim()) estado.texto = r.response;
    else estado.texto = [...estado.respuestas.values()].filter((t) => t.trim()).at(-1) ?? '';
    const u = r.usage ?? {};
    estado.tokens.entrada += u.input_tokens ?? 0;
    estado.tokens.salida += (u.output_tokens ?? 0) + (u.thinking_tokens ?? 0);
    estado.tokens.cache_leida += u.cache_read_tokens ?? 0;
    if (r.num_turns) estado.turnos = r.num_turns;
    if (r.status && r.status !== 'SUCCESS') estado.error = r.error || r.status;
    estado.completo = true;
  }
}

export function crearMotorAntigravity(opciones) {
  const { binario = 'agy', modelo = null, tiempo_max_min: tiempoMaxMin = 30, herramientas = [] } = opciones ?? {};

  return {
    nombre: 'antigravity',
    etiqueta: NOMBRE,

    ejecutar({ agente, sistema, prompt, cwd, reanudar = null, senal, alEvento, soloLectura = false }) {
      const { escribe } = permisosDe({ agente, herramientas, soloLectura });
      const modeloAgente = modeloPara(agente, modelo);
      const minutos = agente.tiempo_max_min ?? tiempoMaxMin;
      const comunes = ['--output-format', 'stream-json', '--sandbox', '--print-timeout', `${minutos}m`];
      if (!escribe) comunes.push('--mode', 'default');
      if (modeloAgente) comunes.push('--model', modeloAgente);

      const correr = async (args) => {
        const estado = { sesion: null, texto: '', error: null, completo: false, turnos: 0, tokens: TOKENS_VACIOS(), modelo: modeloAgente, respuestas: new Map(), vistas: new Set(), negadas: [] };
        const { codigo, errorSalida } = await correrProceso({ binario, args, cwd, senal, minutos: minutos + 1, nombre: NOMBRE, instalar: INSTALAR, sesion: () => estado.sesion, alEvento: (ev) => leerEventoAntigravity(ev, estado, alEvento) });
        const uso = { sesion: estado.sesion, costo: null, turnos: estado.turnos || null, credito: null, tokens: estado.tokens, modelo: estado.modelo, denegaciones: estado.negadas.slice(0, 20) };
        if (estado.texto && !estado.error && codigo === 0) return { texto: estado.texto, ...uso };
        const motivo = estado.error ?? ultimasLineas(errorSalida);
        const e = new Error(`${NOMBRE} ${estado.completo ? 'terminó con error' : `salió sin resultado (código ${codigo})`}${motivo ? `: ${motivo}` : ''}`);
        e.uso = uso;
        throw e;
      };
      return conReanudar({
        reanudar,
        senal,
        alEvento,
        nueva: () => correr(['-p', `${sistema}\n\n---\n\n${prompt}`, ...comunes]),
        retomar: (id) => correr(['-p', prompt, '--conversation', id, ...comunes]),
      });
    },
  };
}
