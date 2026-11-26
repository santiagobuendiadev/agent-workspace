// Ejecuta un encargo con Gemini CLI (Google) en modo no interactivo
// («gemini -p … --output-format stream-json») y traduce sus eventos.
//
// Permisos: quien solo lee corre en el modo «default» (lo que pida aprobación se
// rechaza solo); quien escribe, en «auto_edit» (edita sin preguntar dentro de sus
// carpetas). Los comandos que puede correr son los Bash(…) de su lista.
import { carpetasDe, conReanudar, correrProceso, modeloPara, permisosDe, resumirEntrada, TOKENS_VACIOS, ultimasLineas } from './comun.mjs';

const NOMBRE = 'Gemini CLI';
const INSTALAR = 'npm install -g @google/gemini-cli';
// Nombres de la oficina para las herramientas de Gemini, así la escena muestra lo mismo.
const HERRAMIENTAS = { run_shell_command: 'Bash', read_file: 'Read', read_many_files: 'Read', write_file: 'Write', replace: 'Edit', glob: 'Glob', search_file_content: 'Grep', list_directory: 'LS', google_web_search: 'WebSearch', web_fetch: 'WebFetch' };
export const INICIO_GEMINI = 'Sigue las instrucciones y el encargo que llegan por la entrada.';

export function leerEventoGemini(ev, estado, alEvento) {
  const soltar = () => {
    if (estado.parcial.trim()) {
      estado.texto = estado.parcial;
      alEvento({ tipo: 'texto', texto: estado.parcial });
    }
    estado.parcial = '';
  };
  if (ev.type === 'init') {
    estado.sesion = ev.session_id ?? estado.sesion;
    estado.modelo = ev.model ?? estado.modelo;
    alEvento({ tipo: 'estado', texto: `Sesión iniciada${estado.modelo ? ` (${estado.modelo})` : ''}` });
  } else if (ev.type === 'message' && ev.role === 'assistant') {
    const trozo = typeof ev.content === 'string' ? ev.content : '';
    estado.parcial = ev.delta ? estado.parcial + trozo : trozo;
  } else if (ev.type === 'tool_use') {
    soltar();
    estado.turnos += 1;
    const p = ev.parameters ?? {};
    const ruta = p.file_path ?? p.absolute_path ?? p.path;
    estado.ultimaHerramienta = HERRAMIENTAS[ev.tool_name] ?? ev.tool_name;
    alEvento({ tipo: 'herramienta', herramienta: HERRAMIENTAS[ev.tool_name] ?? ev.tool_name ?? '?', texto: resumirEntrada(p), ruta: typeof ruta === 'string' && /Write|Edit/.test(HERRAMIENTAS[ev.tool_name] ?? '') ? ruta : undefined });
  } else if (ev.type === 'tool_result') {
    const salida = String(ev.output ?? ev.error?.message ?? ev.error ?? '');
    if (ev.status && ev.status !== 'success' && /permi|approv|denied|not allowed|rechaz/i.test(salida)) estado.negadas.push({ herramienta: estado.ultimaHerramienta ?? '?', detalle: salida.slice(0, 160) });
    alEvento({ tipo: 'pensando' });
  } else if (ev.type === 'error') {
    estado.error = ev.message ?? 'error';
  } else if (ev.type === 'result') {
    soltar();
    const s = ev.stats ?? {};
    estado.tokens.entrada += s.input_tokens ?? s.prompt_tokens ?? 0;
    estado.tokens.salida += s.output_tokens ?? s.candidates_tokens ?? 0;
    estado.tokens.cache_leida += s.cached_tokens ?? s.cached_input_tokens ?? 0;
    if (typeof s.total_cost_usd === 'number') estado.costo = s.total_cost_usd;
    if (ev.status && ev.status !== 'success') estado.error ??= ev.error?.message ?? ev.status;
    estado.completo = true;
  }
}

export function crearMotorGemini(opciones) {
  const { binario = 'gemini', modelo = null, tiempo_max_min: tiempoMaxMin = 30, herramientas = [] } = opciones ?? {};

  return {
    nombre: 'gemini',
    etiqueta: NOMBRE,

    ejecutar({ agente, sistema, prompt, cwd, directoriosExtra = [], directoriosLectura = [], reanudar = null, senal, alEvento, soloLectura = false }) {
      const { escribe, web, comandos } = permisosDe({ agente, herramientas, soloLectura });
      const { escritura, lectura } = carpetasDe({ cwd, directoriosExtra, directoriosLectura });
      const modeloAgente = modeloPara(agente, modelo);
      const comunes = ['--output-format', 'stream-json', '--approval-mode', escribe ? 'auto_edit' : 'default'];
      const permitidas = [...comandos.map((c) => `run_shell_command(${c})`), ...(web ? ['google_web_search', 'web_fetch'] : [])];
      if (permitidas.length) comunes.push('--allowed-tools', permitidas.join(','));
      const extra = [...escritura, ...lectura];
      if (extra.length) comunes.push('--include-directories', extra.join(','));
      if (modeloAgente) comunes.push('-m', modeloAgente);
      const minutos = agente.tiempo_max_min ?? tiempoMaxMin;

      const correr = async (args, entrada) => {
        const estado = { sesion: null, texto: '', parcial: '', error: null, completo: false, turnos: 0, tokens: TOKENS_VACIOS(), modelo: modeloAgente, costo: null, negadas: [] };
        const { codigo, errorSalida } = await correrProceso({ binario, args, entrada, cwd, senal, minutos, nombre: NOMBRE, instalar: INSTALAR, sesion: () => estado.sesion, alEvento: (ev) => leerEventoGemini(ev, estado, alEvento) });
        const uso = { sesion: estado.sesion, costo: estado.costo, turnos: estado.turnos || null, credito: process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY ? 'api' : null, tokens: estado.tokens, modelo: estado.modelo, denegaciones: estado.negadas.slice(0, 20) };
        if (estado.texto && !estado.error && codigo === 0) return { texto: estado.texto, ...uso };
        // 53: se acabaron los turnos de la sesión.
        const motivo = codigo === 53 ? 'llegó al límite de turnos' : estado.error ?? ultimasLineas(errorSalida);
        const e = new Error(`${NOMBRE} ${estado.texto || estado.completo ? 'terminó con error' : `salió sin resultado (código ${codigo})`}${motivo ? `: ${motivo}` : ''}`);
        e.uso = uso;
        throw e;
      };
      return conReanudar({
        reanudar,
        senal,
        alEvento,
        // Las instrucciones van por la entrada: en la línea de comandos tienen límite de largo.
        nueva: () => correr([...comunes, '-p', INICIO_GEMINI], `${sistema}\n\n---\n\n${prompt}`),
        retomar: (id) => correr([...comunes, '--resume', id, '-p', INICIO_GEMINI], prompt),
      });
    },
  };
}
