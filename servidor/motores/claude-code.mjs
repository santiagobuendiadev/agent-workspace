// Ejecuta un encargo con Claude Code en modo no interactivo y traduce su
// salida stream-json a eventos de la oficina (pensando, herramienta, texto).
import { spawn } from 'node:child_process';
import path from 'node:path';
import readline from 'node:readline';

function resumirEntrada(nombre, entrada) {
  if (!entrada || typeof entrada !== 'object') return '';
  const ruta = entrada.file_path ?? entrada.path ?? entrada.notebook_path;
  if (typeof ruta === 'string') return path.basename(ruta);
  if (typeof entrada.url === 'string') {
    try {
      return new URL(entrada.url).host;
    } catch {
      return entrada.url.slice(0, 60);
    }
  }
  for (const clave of ['skill', 'command', 'query', 'pattern', 'description', 'prompt']) {
    if (typeof entrada[clave] === 'string') return entrada[clave].replace(/\s+/g, ' ').slice(0, 80);
  }
  const primero = Object.values(entrada).find((v) => typeof v === 'string');
  return primero ? primero.replace(/\s+/g, ' ').slice(0, 80) : '';
}

// Lo que ningún agente lee, esté donde esté: llaves, credenciales y secretos del equipo.
// Claude Code aplica estas reglas a Read, Grep, Glob y a cat/head/tail en Bash (no a un
// programa que abra archivos por su cuenta: para eso está el aislamiento).
export const LECTURA_VETADA = [
  '~/.ssh/**', '~/.aws/**', '~/.kaggle/**', '~/.gnupg/**', '~/.config/gh/**', '~/.docker/config.json',
  '~/.netrc', '~/.npmrc', '~/.pypirc', '~/.git-credentials', '~/.claude/.credentials.json', '~/Library/Keychains/**',
  '//**/.env', '//**/.env.local', '//**/.env.*.local', '//**/.env.production',
  '//**/*.pem', '//**/*.p12', '//**/id_rsa', '//**/id_ed25519', '//**/kaggle.json',
  '//**/.cache/machine.key', '//**/secretos.json', '//**/acceso.token',
];
// Lo que el motor escribe en la línea de comandos: Write/Edit sueltos no se «permiten»
// porque aprobarían escribir en cualquier ruta; con acceptEdits ya se aceptan dentro de sus carpetas.
const ESCRITURA = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const absoluta = (ruta) => `//${path.resolve(ruta).replace(/^\/+/, '')}`;
const dentro = (hija, madre) => {
  const r = path.relative(path.resolve(madre), path.resolve(hija));
  return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
};

/**
 * Reglas y ajustes de una sesión: qué se permite, qué se niega y el cerco de lectura.
 * Se separa para poder probarlo sin abrir Claude Code.
 */
export function reglasDeSesion({ agente, permitidas = [], prohibidas = [], soloLectura = false, cwd, directoriosExtra = [], directoriosLectura = [], raiz = null, datos = null }) {
  const sinEscritura = permitidas.length > 0 && !permitidas.some((h) => /^(Write|Edit|MultiEdit)\b/.test(h));
  const aprobadas = permitidas.filter((h) => !ESCRITURA.has(h));
  // Carpetas de solo lectura: se niega editar en ellas, salvo que contengan una carpeta donde sí escribe.
  const escribibles = [cwd, ...directoriosExtra.filter((d) => !directoriosLectura.includes(d))].filter(Boolean);
  const soloLeer = [...new Set(directoriosLectura)].filter((d) => !escribibles.some((e) => dentro(e, d)));
  const vetadas = [
    ...prohibidas,
    ...(sinEscritura ? ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'] : []),
    ...LECTURA_VETADA.map((r) => `Read(${r})`),
    ...(datos ? [`Read(${absoluta(datos)}/**)`] : []),
    ...(raiz ? ['servidor', 'config', 'web', 'herramientas', 'agentes', 'equipo', 'temas', 'scripts', 'docs'].map((d) => `Edit(${absoluta(path.join(raiz, d))}/**)`) : []),
    ...soloLeer.map((d) => `Edit(${absoluta(d)}/**)`),
  ];
  // Cerco de lectura: los archivos solo se leen dentro de su carpeta y las carpetas adicionales.
  const ajustes = agente.lectura_libre ? null : { permissions: { blockReadsOutsideWorkingDirectories: true } };
  return { aprobadas, vetadas: [...new Set(vetadas)], ajustes, modo: soloLectura ? 'default' : null };
}

/** Lo que Claude Code negó en la sesión, en corto, para el historial. */
export function denegacionesDe(resultado) {
  return (Array.isArray(resultado?.permission_denials) ? resultado.permission_denials : []).slice(0, 20).map((d) => ({
    herramienta: d.tool_name ?? '?',
    detalle: resumirEntrada(d.tool_name, d.tool_input).slice(0, 160),
  }));
}

const CIERRE_POR_TURNOS =
  'Llegaste al límite de turnos. No uses más herramientas. Entrega ahora tu respuesta final con lo que ya tienes, con el formato de siempre: tu mensaje corto y, después de «## Detalle», el resto. Di qué no alcanzaste a revisar.';

function sumarUso(a = {}, b = {}) {
  const tokens = {};
  for (const k of ['entrada', 'salida', 'cache_leida', 'cache_creada']) tokens[k] = (a.tokens?.[k] ?? 0) + (b.tokens?.[k] ?? 0);
  return { ...b, ...a, costo: (a.costo ?? 0) + (b.costo ?? 0) || null, turnos: (a.turnos ?? 0) + (b.turnos ?? 0) || null, tokens, modelo: a.modelo ?? b.modelo, credito: a.credito ?? b.credito, denegaciones: [...(b.denegaciones ?? []), ...(a.denegaciones ?? [])].slice(0, 20) };
}

export function crearMotorClaudeCode(opciones) {
  const {
    binario = 'claude',
    modelo = null,
    modo_permisos: modoPermisos = 'acceptEdits',
    max_turnos: maxTurnos = 40,
    tiempo_max_min: tiempoMaxMin = 30,
    herramientas = [],
    max_costo_usd: maxCosto = null,
    raiz = null,
    datos = null,
  } = opciones ?? {};

  return {
    nombre: 'claude-code',
    etiqueta: 'Claude Code',

    ejecutar({ agente, sistema, prompt, cwd, directoriosExtra = [], directoriosLectura = [], reanudar = null, senal, alEvento, soloLectura = false, prohibidas = [] }) {
      const args = ['-p', '--output-format', 'stream-json', '--verbose', '--append-system-prompt', sistema];
      const permitidas = agente.herramientas ?? herramientas ?? [];
      const reglas = reglasDeSesion({ agente, permitidas, prohibidas, soloLectura, cwd, directoriosExtra, directoriosLectura, raiz, datos });
      // En solo lectura (ensayos) no se aceptan ediciones solas: lo que no esté permitido se niega.
      const modo = reglas.modo ?? modoPermisos;
      if (modo) args.push('--permission-mode', modo);
      if (reglas.aprobadas.length) args.push('--allowedTools', reglas.aprobadas.join(','));
      if (reglas.vetadas.length) args.push('--disallowedTools', reglas.vetadas.join(','));
      if (reglas.ajustes) args.push('--settings', JSON.stringify(reglas.ajustes));
      // Claude in Chrome: solo para quien tiene navegador y alguna herramienta del navegador permitida.
      if (agente.navegador && (permitidas ?? []).some((h) => h.startsWith('mcp__claude-in-chrome'))) args.push('--chrome');
      const modeloAgente = agente.modelo ?? modelo;
      if (modeloAgente) args.push('--model', modeloAgente);
      const turnosAgente = agente.max_turnos ?? maxTurnos;
      if (turnosAgente) args.push('--max-turns', String(turnosAgente));
      if (maxCosto) args.push('--max-budget-usd', String(maxCosto));
      for (const dir of directoriosExtra) args.push('--add-dir', dir);

      const correr = (args, entrada = prompt) => new Promise((resolve, reject) => {
        let terminado = false;
        let resultado = null;
        let ultimoTexto = '';
        let errorSalida = '';
        let sesion = null;
        let credito = null;
        let modeloSesion = null;

        const hijo = spawn(binario, args, { cwd, env: process.env, stdio: ['pipe', 'pipe', 'pipe'] });

        const terminar = (fn, valor) => {
          if (terminado) return;
          terminado = true;
          clearTimeout(limite);
          senal?.removeEventListener('abort', alAbortar);
          fn(valor);
        };

        const alAbortar = () => {
          hijo.kill('SIGTERM');
          setTimeout(() => hijo.kill('SIGKILL'), 5000).unref();
          const e = new Error('Cancelada');
          e.name = 'AbortError';
          e.sesion = sesion; // para retomar si fue una orden de detener
          terminar(reject, e);
        };
        if (senal?.aborted) return alAbortar();
        senal?.addEventListener('abort', alAbortar, { once: true });

        const minutos = agente.tiempo_max_min ?? tiempoMaxMin;
        const limite = setTimeout(() => {
          hijo.kill('SIGTERM');
          terminar(reject, new Error(`Se pasó del tiempo máximo (${minutos} min)`));
        }, minutos * 60_000);
        limite.unref();

        hijo.on('error', (err) => {
          const mensaje =
            err.code === 'ENOENT'
              ? `No se encontró el comando "${binario}". Instala Claude Code o ajusta motor.binario en el archivo del equipo.`
              : `No se pudo iniciar Claude Code: ${err.message}`;
          terminar(reject, new Error(mensaje));
        });

        hijo.stderr.on('data', (trozo) => {
          errorSalida = (errorSalida + trozo.toString()).slice(-4000);
        });

        const lineas = readline.createInterface({ input: hijo.stdout });
        lineas.on('line', (linea) => {
          if (!linea.trim()) return;
          let ev;
          try {
            ev = JSON.parse(linea);
          } catch {
            return;
          }
          if (ev.session_id) sesion = ev.session_id;
          if (ev.type === 'system' && ev.subtype === 'init') {
            // «none»: la sesión usa la suscripción de claude.ai; si no, una API key que se cobra.
            if (ev.apiKeySource) credito = ev.apiKeySource === 'none' ? 'suscripcion' : 'api';
            if (ev.model) modeloSesion = ev.model;
            alEvento({ tipo: 'estado', texto: `Sesión iniciada${ev.model ? ` (${ev.model})` : ''}` });
          } else if (ev.type === 'assistant') {
            for (const bloque of ev.message?.content ?? []) {
              if (bloque.type === 'text' && bloque.text?.trim()) {
                ultimoTexto = bloque.text;
                alEvento({ tipo: 'texto', texto: bloque.text });
              } else if (bloque.type === 'tool_use') {
                alEvento({ tipo: 'herramienta', herramienta: bloque.name, texto: resumirEntrada(bloque.name, bloque.input), ruta: typeof bloque.input?.file_path === 'string' ? bloque.input.file_path : undefined });
              } else if (bloque.type === 'thinking') {
                alEvento({ tipo: 'pensando' });
              }
            }
          } else if (ev.type === 'user') {
            alEvento({ tipo: 'pensando' });
          } else if (ev.type === 'result') {
            resultado = ev;
          }
        });

        hijo.stdin.on('error', () => {});
        hijo.stdin.end(entrada);

        hijo.on('close', (codigo) => {
          if (resultado) {
            const texto = typeof resultado.result === 'string' && resultado.result.trim() ? resultado.result : ultimoTexto;
            const u = resultado.usage ?? {};
            const tokens = { entrada: u.input_tokens ?? 0, salida: u.output_tokens ?? 0, cache_leida: u.cache_read_input_tokens ?? 0, cache_creada: u.cache_creation_input_tokens ?? 0 };
            const uso = { sesion, costo: resultado.total_cost_usd ?? null, turnos: resultado.num_turns ?? null, credito, tokens, modelo: modeloSesion, denegaciones: denegacionesDe(resultado) };
            if (resultado.is_error || (resultado.subtype && resultado.subtype !== 'success')) {
              const motivo = resultado.subtype === 'error_max_turns' ? `Llegó al máximo de ${turnosAgente} turnos` : texto || resultado.subtype;
              const e = new Error(`Claude Code terminó con error: ${motivo}`);
              e.uso = uso;
              e.maxTurnos = resultado.subtype === 'error_max_turns';
              return terminar(reject, e);
            }
            return terminar(resolve, { texto, ...uso });
          }
          const detalle = errorSalida.trim().split('\n').slice(-3).join(' ');
          terminar(reject, new Error(`Claude Code salió sin resultado (código ${codigo})${detalle ? `: ${detalle}` : ''}`));
        });
      });
      // Si se le acaban los turnos, no se pierde lo que hizo: se retoma la misma
      // sesión con dos turnos más y la orden de entregar lo que tiene.
      const rescatar = (err) => {
        if (!err?.maxTurnos || !err.uso?.sesion || senal?.aborted) throw err;
        alEvento({ tipo: 'estado', texto: 'Se le acabaron los turnos: entrega lo que alcanzó.' });
        const sinTurnos = args.filter((x, i) => x !== '--max-turns' && args[i - 1] !== '--max-turns');
        return correr([...sinTurnos, '--max-turns', '2', '--resume', err.uso.sesion], CIERRE_POR_TURNOS).then(
          (r) => sumarUso(r, err.uso),
          (e2) => {
            throw Object.assign(err, { uso: sumarUso(e2.uso ?? {}, err.uso) });
          },
        );
      };
      if (!reanudar) return correr(args).catch(rescatar);
      // Retoma la sesión anterior (respuesta a una pregunta o ronda de cambios); si ya no existe, empieza una nueva.
      return correr([...args, '--resume', reanudar])
        .catch((err) => {
          if (err?.name === 'AbortError' || senal?.aborted || err?.maxTurnos) throw err;
          alEvento({ tipo: 'estado', texto: 'No se pudo retomar la sesión anterior; empieza una nueva.' });
          return correr(args);
        })
        .catch(rescatar);
    },
  };
}

export const _paraPruebas = { resumirEntrada };
