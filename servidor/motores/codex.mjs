// Ejecuta un encargo con Codex CLI (OpenAI) en modo no interactivo («codex exec
// --json») y traduce sus eventos JSONL a los de la oficina.
//
// Permisos: Codex no tiene lista de comandos permitidos. Corre en su aislamiento:
// «read-only» para quien solo lee y «workspace-write» para quien escribe (solo en su
// carpeta y sus carpetas adicionales de escritura, sin red para los comandos).
import { carpetasDe, conReanudar, correrProceso, modeloPara, permisosDe, resumirEntrada, TOKENS_VACIOS, ultimasLineas } from './comun.mjs';

const NOMBRE = 'Codex CLI';
const INSTALAR = 'npm install -g @openai/codex';

// Los nombres de antes de la versión 0.44 (item_type, assistant_message) también se leen.
const tipoDe = (item) => {
  const t = item?.type ?? item?.item_type;
  return t === 'assistant_message' ? 'agent_message' : t;
};

/** Traduce un evento de Codex; devuelve lo que cambió en el estado de la sesión. */
export function leerEventoCodex(ev, estado, alEvento) {
  if (ev.type === 'thread.started') {
    estado.sesion = ev.thread_id ?? estado.sesion;
    alEvento({ tipo: 'estado', texto: `Sesión iniciada${estado.modelo ? ` (${estado.modelo})` : ''}` });
  } else if (ev.type === 'item.started' || ev.type === 'item.completed') {
    const item = ev.item ?? {};
    const tipo = tipoDe(item);
    if (tipo === 'agent_message' && ev.type === 'item.completed' && item.text?.trim()) {
      estado.texto = item.text;
      alEvento({ tipo: 'texto', texto: item.text });
    } else if (tipo === 'reasoning') {
      alEvento({ tipo: 'pensando' });
    } else if (tipo === 'command_execution' && ev.type === 'item.started') {
      estado.turnos += 1;
      alEvento({ tipo: 'herramienta', herramienta: 'Bash', texto: resumirEntrada({ command: String(item.command ?? '').replace(/^(?:\/bin\/)?(?:ba|z)?sh -l?c /, '') }) });
    } else if (tipo === 'file_change' && ev.type === 'item.completed') {
      estado.turnos += 1;
      const ruta = item.changes?.[0]?.path;
      alEvento({ tipo: 'herramienta', herramienta: 'Edit', texto: resumirEntrada({ path: ruta }), ruta });
    } else if (tipo === 'web_search' && ev.type === 'item.started') {
      estado.turnos += 1;
      alEvento({ tipo: 'herramienta', herramienta: 'WebSearch', texto: resumirEntrada({ query: item.query }) });
    } else if (tipo === 'mcp_tool_call' && ev.type === 'item.started') {
      estado.turnos += 1;
      alEvento({ tipo: 'herramienta', herramienta: `mcp__${item.server ?? '?'}__${item.tool ?? '?'}`, texto: resumirEntrada(item.arguments) });
    }
  } else if (ev.type === 'turn.completed') {
    const u = ev.usage ?? {};
    estado.tokens.entrada += u.input_tokens ?? 0;
    estado.tokens.salida += (u.output_tokens ?? 0) + (u.reasoning_output_tokens ?? 0);
    estado.tokens.cache_leida += u.cached_input_tokens ?? 0;
    estado.completo = true;
  } else if (ev.type === 'turn.failed') {
    estado.error = ev.error?.message ?? 'el turno falló';
  } else if (ev.type === 'error') {
    estado.error = ev.message ?? ev.error?.message ?? 'error';
  }
}

export function crearMotorCodex(opciones) {
  const { binario = 'codex', modelo = null, tiempo_max_min: tiempoMaxMin = 30, herramientas = [] } = opciones ?? {};

  return {
    nombre: 'codex',
    etiqueta: NOMBRE,

    ejecutar({ agente, sistema, prompt, cwd, directoriosExtra = [], directoriosLectura = [], reanudar = null, senal, alEvento, soloLectura = false }) {
      const { escribe, web } = permisosDe({ agente, herramientas, soloLectura });
      const { escritura } = carpetasDe({ cwd, directoriosExtra, directoriosLectura });
      const modeloAgente = modeloPara(agente, modelo);
      // Las opciones de «exec»; la ruta y el aislamiento van en cada corrida, también al retomar.
      const comunes = ['--json', '--skip-git-repo-check', '-C', cwd, '--sandbox', escribe ? 'workspace-write' : 'read-only'];
      // JSON.stringify da una cadena TOML válida: así las instrucciones llegan enteras, con saltos y comillas.
      comunes.push('-c', `developer_instructions=${JSON.stringify(sistema)}`, '-c', `web_search=${web ? '"live"' : '"disabled"'}`);
      if (modeloAgente) comunes.push('-m', modeloAgente);
      if (escribe) for (const d of escritura) comunes.push('--add-dir', d);
      const minutos = agente.tiempo_max_min ?? tiempoMaxMin;
      const env = { ...process.env };
      delete env.NO_COLOR;

      const correr = async (args) => {
        const estado = { sesion: null, texto: '', error: null, completo: false, turnos: 0, tokens: TOKENS_VACIOS(), modelo: modeloAgente };
        const { codigo, errorSalida } = await correrProceso({ binario, args, entrada: prompt, cwd, env, senal, minutos, nombre: NOMBRE, instalar: INSTALAR, sesion: () => estado.sesion, alEvento: (ev) => leerEventoCodex(ev, estado, alEvento) });
        const uso = { sesion: estado.sesion, costo: null, turnos: estado.turnos || null, credito: process.env.CODEX_API_KEY || process.env.OPENAI_API_KEY ? 'api' : null, tokens: estado.tokens, modelo: estado.modelo, denegaciones: [] };
        if (estado.texto && !estado.error) return { texto: estado.texto, ...uso };
        const motivo = estado.error ?? ultimasLineas(errorSalida);
        const e = new Error(`${NOMBRE} ${estado.texto || estado.completo ? 'terminó con error' : `salió sin resultado (código ${codigo})`}${motivo ? `: ${motivo}` : ''}`);
        e.uso = uso;
        throw e;
      };
      return conReanudar({
        reanudar,
        senal,
        alEvento,
        nueva: () => correr(['exec', ...comunes, '-']),
        retomar: (id) => correr(['exec', ...comunes, 'resume', id, '-']),
      });
    },
  };
}
