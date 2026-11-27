// Pieces shared by the engines that run a terminal program (Codex,
// Gemini, Antigravity): start the process, respect the time limit and the stop
// order, read its output line by line and translate the office's permissions
// into what each program understands.
import { spawn } from 'node:child_process';
import path from 'node:path';
import readline from 'node:readline';

export const EMPTY_TOKENS = () => ({ input: 0, output: 0, cache_read: 0, cache_created: 0 });

/** The shortest thing that says what a tool did: a file, a site or a command. */
export function summarizeInput(input) {
  if (!input || typeof input !== 'object') return typeof input === 'string' ? input.replace(/\s+/g, ' ').slice(0, 80) : '';
  const filePath = input.file_path ?? input.path ?? input.absolute_path ?? input.notebook_path ?? input.TargetFile ?? input.AbsolutePath;
  if (typeof filePath === 'string') return path.basename(filePath);
  if (typeof input.url === 'string') {
    try {
      return new URL(input.url).host;
    } catch {
      return input.url.slice(0, 60);
    }
  }
  for (const key of ['skill', 'command', 'CommandLine', 'query', 'pattern', 'description', 'prompt']) {
    if (typeof input[key] === 'string') return input[key].replace(/\s+/g, ' ').slice(0, 80);
  }
  const first = Object.values(input).find((v) => typeof v === 'string');
  return first ? first.replace(/\s+/g, ' ').slice(0, 80) : '';
}

// Claude models are named by family («sonnet», «opus»); with another engine
// those names do not exist and the engine's model is used.
const CLAUDE_MODEL = /^(claude|sonnet|opus|haiku|fable|mythos)\b/i;
export function modelFor(agent, engineModel) {
  const own = agent?.model;
  return own && !CLAUDE_MODEL.test(own) ? own : engineModel ?? null;
}

/** What the agent can do, in the office's terms. */
export function permissionsOf({ agent, tools = [], readOnly = false }) {
  const allowed = agent.tools ?? tools ?? [];
  const writes = !readOnly && (allowed.length === 0 || allowed.some((h) => /^(Write|Edit|MultiEdit)\b/.test(h)));
  const web = allowed.some((h) => /^(WebSearch|WebFetch)\b/.test(h));
  // Bash(grep:*) → «grep»; Bash(node build/film.cjs:*) → «node build/film.cjs».
  const commands = [...new Set(allowed.map((h) => h.match(/^Bash\((.+?)(?::\*)?\)$/)?.[1]).filter(Boolean))];
  return { allowed, writes, web, commands };
}

/** Folders where it writes and folders it only reads, without repeating the work folder. */
export function foldersOf({ cwd, extraDirs = [], readDirs = [] }) {
  const read = [...new Set(readDirs)];
  const write = [...new Set(extraDirs.filter((d) => !read.includes(d) && d !== cwd))];
  return { write, read: read.filter((d) => d !== cwd) };
}

/**
 * Runs a program with the assignment on its input and one JSON line per event on its output.
 * Resolves with { code, errorOutput } on close; rejects if it runs over time, if it is
 * stopped (AbortError with .session to resume) or if the program does not exist.
 */
export function runProcess({ binary, args, input = null, cwd, env = process.env, signal: abortSignal, minutes, name, install, onEvent, session = () => null }) {
  return new Promise((resolve, reject) => {
    let finished = false;
    let outputError = '';
    const child = spawn(binary, args, { cwd, env, stdio: [input === null ? 'ignore' : 'pipe', 'pipe', 'pipe'] });

    const finish = (fn, value) => {
      if (finished) return;
      finished = true;
      clearTimeout(limit);
      abortSignal?.removeEventListener('abort', onAbort);
      fn(value);
    };
    const kill = () => {
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 5000).unref();
    };
    const onAbort = () => {
      kill();
      const e = new Error('Cancelada');
      e.name = 'AbortError';
      e.session = session();
      finish(reject, e);
    };
    const limit = setTimeout(() => {
      kill();
      const e = new Error(`Se pasó del tiempo máximo (${minutes} min)`);
      e.session = session();
      finish(reject, e);
    }, minutes * 60_000);
    limit.unref();
    if (abortSignal?.aborted) return onAbort();
    abortSignal?.addEventListener('abort', onAbort, { once: true });

    child.on('error', (err) => {
      finish(reject, new Error(err.code === 'ENOENT' ? `No se encontró el comando "${binary}". Instala ${name} (${install}) o ajusta engine.binary en el archivo del equipo.` : `No se pudo iniciar ${name}: ${err.message}`));
    });
    child.stderr.on('data', (chunk) => {
      outputError = (outputError + chunk.toString()).slice(-4000);
    });
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      if (!line.trim() || finished) return;
      let ev;
      try {
        ev = JSON.parse(line);
      } catch {
        return;
      }
      try {
        onEvent(ev);
      } catch {}
    });
    if (child.stdin) {
      child.stdin.on('error', () => {});
      child.stdin.end(input);
    }
    child.on('close', (code) => finish(resolve, { code, outputError }));
  });
}

/** The last lines of a program's error, to say why it failed. */
export const lastLines = (text, n = 3) => String(text ?? '').trim().split('\n').filter((l) => l.trim()).slice(-n).join(' ').slice(0, 600);

/**
 * Runs the session; if there was a session to resume and it could not be resumed, starts a new one with
 * the full assignment. None of these engines resumes if the order was stop.
 */
export async function withResume({ resumeSession, signal: abortSignal, onEvent, updated, resume }) {
  if (!resumeSession) return updated();
  try {
    return await resume(resumeSession);
  } catch (err) {
    if (err?.name === 'AbortError' || abortSignal?.aborted || /tiempo máximo/.test(err?.message ?? '')) throw err;
    onEvent({ type: 'status', text: 'No se pudo retomar la sesión anterior; empieza una nueva.' });
    return updated();
  }
}
