// Piezas que comparten los motores que corren un programa de terminal (Codex,
// Gemini, Antigravity): abrir el proceso, respetar el tiempo máximo y la orden
// de detener, leer su salida línea por línea y traducir los permisos de la
// oficina a lo que entiende cada programa.
import { spawn } from 'node:child_process';
import path from 'node:path';
import readline from 'node:readline';

export const TOKENS_VACIOS = () => ({ entrada: 0, salida: 0, cache_leida: 0, cache_creada: 0 });

/** Lo más corto que dice qué hizo una herramienta: un archivo, un sitio o un comando. */
export function resumirEntrada(entrada) {
  if (!entrada || typeof entrada !== 'object') return typeof entrada === 'string' ? entrada.replace(/\s+/g, ' ').slice(0, 80) : '';
  const ruta = entrada.file_path ?? entrada.path ?? entrada.absolute_path ?? entrada.notebook_path ?? entrada.TargetFile ?? entrada.AbsolutePath;
  if (typeof ruta === 'string') return path.basename(ruta);
  if (typeof entrada.url === 'string') {
    try {
      return new URL(entrada.url).host;
    } catch {
      return entrada.url.slice(0, 60);
    }
  }
  for (const clave of ['skill', 'command', 'CommandLine', 'query', 'pattern', 'description', 'prompt']) {
    if (typeof entrada[clave] === 'string') return entrada[clave].replace(/\s+/g, ' ').slice(0, 80);
  }
  const primero = Object.values(entrada).find((v) => typeof v === 'string');
  return primero ? primero.replace(/\s+/g, ' ').slice(0, 80) : '';
}

// Los modelos de Claude se nombran por familia («sonnet», «opus»); con otro motor
// esos nombres no existen y se usa el modelo del motor.
const DE_CLAUDE = /^(claude|sonnet|opus|haiku|fable|mythos)\b/i;
export function modeloPara(agente, modeloMotor) {
  const propio = agente?.modelo;
  return propio && !DE_CLAUDE.test(propio) ? propio : modeloMotor ?? null;
}

/** Qué puede hacer el agente, en los términos de la oficina. */
export function permisosDe({ agente, herramientas = [], soloLectura = false }) {
  const permitidas = agente.herramientas ?? herramientas ?? [];
  const escribe = !soloLectura && (permitidas.length === 0 || permitidas.some((h) => /^(Write|Edit|MultiEdit)\b/.test(h)));
  const web = permitidas.some((h) => /^(WebSearch|WebFetch)\b/.test(h));
  // Bash(grep:*) → «grep»; Bash(node build/film.cjs:*) → «node build/film.cjs».
  const comandos = [...new Set(permitidas.map((h) => h.match(/^Bash\((.+?)(?::\*)?\)$/)?.[1]).filter(Boolean))];
  return { permitidas, escribe, web, comandos };
}

/** Carpetas donde escribe y carpetas que solo lee, sin repetir la de trabajo. */
export function carpetasDe({ cwd, directoriosExtra = [], directoriosLectura = [] }) {
  const lectura = [...new Set(directoriosLectura)];
  const escritura = [...new Set(directoriosExtra.filter((d) => !lectura.includes(d) && d !== cwd))];
  return { escritura, lectura: lectura.filter((d) => d !== cwd) };
}

/**
 * Corre un programa con el encargo por la entrada y una línea JSON por evento a la salida.
 * Resuelve con { codigo, errorSalida } al cerrar; rechaza si se pasa del tiempo, si lo
 * detienen (AbortError con .sesion para retomar) o si el programa no existe.
 */
export function correrProceso({ binario, args, entrada = null, cwd, env = process.env, senal, minutos, nombre, instalar, alEvento, sesion = () => null }) {
  return new Promise((resolve, reject) => {
    let terminado = false;
    let errorSalida = '';
    const hijo = spawn(binario, args, { cwd, env, stdio: [entrada === null ? 'ignore' : 'pipe', 'pipe', 'pipe'] });

    const terminar = (fn, valor) => {
      if (terminado) return;
      terminado = true;
      clearTimeout(limite);
      senal?.removeEventListener('abort', alAbortar);
      fn(valor);
    };
    const matar = () => {
      hijo.kill('SIGTERM');
      setTimeout(() => hijo.kill('SIGKILL'), 5000).unref();
    };
    const alAbortar = () => {
      matar();
      const e = new Error('Cancelada');
      e.name = 'AbortError';
      e.sesion = sesion();
      terminar(reject, e);
    };
    const limite = setTimeout(() => {
      matar();
      const e = new Error(`Se pasó del tiempo máximo (${minutos} min)`);
      e.sesion = sesion();
      terminar(reject, e);
    }, minutos * 60_000);
    limite.unref();
    if (senal?.aborted) return alAbortar();
    senal?.addEventListener('abort', alAbortar, { once: true });

    hijo.on('error', (err) => {
      terminar(reject, new Error(err.code === 'ENOENT' ? `No se encontró el comando "${binario}". Instala ${nombre} (${instalar}) o ajusta motor.binario en el archivo del equipo.` : `No se pudo iniciar ${nombre}: ${err.message}`));
    });
    hijo.stderr.on('data', (trozo) => {
      errorSalida = (errorSalida + trozo.toString()).slice(-4000);
    });
    readline.createInterface({ input: hijo.stdout }).on('line', (linea) => {
      if (!linea.trim() || terminado) return;
      let ev;
      try {
        ev = JSON.parse(linea);
      } catch {
        return;
      }
      try {
        alEvento(ev);
      } catch {}
    });
    if (hijo.stdin) {
      hijo.stdin.on('error', () => {});
      hijo.stdin.end(entrada);
    }
    hijo.on('close', (codigo) => terminar(resolve, { codigo, errorSalida }));
  });
}

/** Las últimas líneas del error de un programa, para decir por qué falló. */
export const ultimasLineas = (texto, n = 3) => String(texto ?? '').trim().split('\n').filter((l) => l.trim()).slice(-n).join(' ').slice(0, 600);

/**
 * Corre la sesión; si había una sesión que retomar y no se pudo, empieza una nueva con
 * el encargo completo. Ninguno de estos motores retoma si la orden fue detener.
 */
export async function conReanudar({ reanudar, senal, alEvento, nueva, retomar }) {
  if (!reanudar) return nueva();
  try {
    return await retomar(reanudar);
  } catch (err) {
    if (err?.name === 'AbortError' || senal?.aborted || /tiempo máximo/.test(err?.message ?? '')) throw err;
    alEvento({ tipo: 'estado', texto: 'No se pudo retomar la sesión anterior; empieza una nueva.' });
    return nueva();
  }
}
