// Runs an assignment with Claude Code in non-interactive mode and translates its
// stream-json output into office events (thinking, tool, text).
import { spawn } from 'node:child_process';
import path from 'node:path';
import readline from 'node:readline';

function summarizeInput(name, input) {
  if (!input || typeof input !== 'object') return '';
  const filePath = input.file_path ?? input.path ?? input.notebook_path;
  if (typeof filePath === 'string') return path.basename(filePath);
  if (typeof input.url === 'string') {
    try {
      return new URL(input.url).host;
    } catch {
      return input.url.slice(0, 60);
    }
  }
  for (const key of ['skill', 'command', 'query', 'pattern', 'description', 'prompt']) {
    if (typeof input[key] === 'string') return input[key].replace(/\s+/g, ' ').slice(0, 80);
  }
  const first = Object.values(input).find((v) => typeof v === 'string');
  return first ? first.replace(/\s+/g, ' ').slice(0, 80) : '';
}

// What no agent reads, wherever it is: keys, credentials and the team's secrets.
// Claude Code applies these rules to Read, Grep, Glob and to cat/head/tail in Bash (not to a
// program that opens files on its own: that is what the sandbox is for).
export const DENIED_READS = [
  '~/.ssh/**', '~/.aws/**', '~/.kaggle/**', '~/.gnupg/**', '~/.config/gh/**', '~/.docker/config.json',
  '~/.netrc', '~/.npmrc', '~/.pypirc', '~/.git-credentials', '~/.claude/.credentials.json', '~/Library/Keychains/**',
  '//**/.env', '//**/.env.local', '//**/.env.*.local', '//**/.env.production',
  '//**/*.pem', '//**/*.p12', '//**/id_rsa', '//**/id_ed25519', '//**/kaggle.json',
  '//**/.cache/machine.key', '//**/secretos.json', '//**/secrets.json', '//**/access.token', '//**/acceso.token',
];
// What the engine writes on the command line: bare Write/Edit are not «allowed»
// because they would approve writing to any path; with acceptEdits they are already accepted inside its folders.
const WRITE = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const absolute = (filePath) => `//${path.resolve(filePath).replace(/^\/+/, '')}`;
const inside = (child, parent) => {
  const r = path.relative(path.resolve(parent), path.resolve(child));
  return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
};

/**
 * Rules and settings of a session: what is allowed, what is denied and the read fence.
 * Kept apart so it can be tested without opening Claude Code.
 */
export function sessionRules({ agent, allowed = [], forbidden = [], readOnly = false, cwd, extraDirs = [], readDirs = [], root = null, data = null }) {
  const withoutWrite = allowed.length > 0 && !allowed.some((h) => /^(Write|Edit|MultiEdit)\b/.test(h));
  const approved = allowed.filter((h) => !WRITE.has(h));
  // Read-only folders: editing in them is denied, unless they contain a folder where it does write.
  const writable = [cwd, ...extraDirs.filter((d) => !readDirs.includes(d))].filter(Boolean);
  const readOnlyDirs = [...new Set(readDirs)].filter((d) => !writable.some((e) => inside(e, d)));
  const denied = [
    ...forbidden,
    ...(withoutWrite ? ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'] : []),
    ...DENIED_READS.map((r) => `Read(${r})`),
    ...(data ? [`Read(${absolute(data)}/**)`] : []),
    ...(root ? ['server', 'config', 'web', 'tools', 'agents', 'team', 'themes', 'scripts', 'docs'].map((d) => `Edit(${absolute(path.join(root, d))}/**)`) : []),
    ...readOnlyDirs.map((d) => `Edit(${absolute(d)}/**)`),
  ];
  // Read fence: files are only read inside its folder and its extra folders.
  const settings = agent.unrestricted_read ? null : { permissions: { blockReadsOutsideWorkingDirectories: true } };
  return { approved, denied: [...new Set(denied)], settings, mode: readOnly ? 'default' : null };
}

/** What Claude Code denied in the session, briefly, for the history. */
export function denialsOf(result) {
  return (Array.isArray(result?.permission_denials) ? result.permission_denials : []).slice(0, 20).map((d) => ({
    tool: d.tool_name ?? '?',
    detail: summarizeInput(d.tool_name, d.tool_input).slice(0, 160),
  }));
}

const TURN_LIMIT_CLOSING =
  'Llegaste al límite de turnos. No uses más herramientas. Entrega ahora tu respuesta final con lo que ya tienes, con el formato de siempre: tu mensaje corto y, después de «## Detalle», el resto. Di qué no alcanzaste a revisar.';

function addUsage(a = {}, b = {}) {
  const tokens = {};
  for (const k of ['input', 'output', 'cache_read', 'cache_created']) tokens[k] = (a.tokens?.[k] ?? 0) + (b.tokens?.[k] ?? 0);
  return { ...b, ...a, cost: (a.cost ?? 0) + (b.cost ?? 0) || null, turns: (a.turns ?? 0) + (b.turns ?? 0) || null, tokens, model: a.model ?? b.model, billing: a.billing ?? b.billing, denials: [...(b.denials ?? []), ...(a.denials ?? [])].slice(0, 20) };
}

export function createClaudeCodeEngine(options) {
  const {
    binary = 'claude',
    model = null,
    permission_mode: permissionMode = 'acceptEdits',
    max_turns: maxTurns = 40,
    max_minutes: maxMinutes = 30,
    tools = [],
    max_cost_usd: maxCost = null,
    root = null,
    data = null,
  } = options ?? {};

  return {
    name: 'claude-code',
    label: 'Claude Code',

    execute({ agent, system, prompt, cwd, extraDirs = [], readDirs = [], resumeSession = null, signal: abortSignal, onEvent, readOnly = false, forbidden = [] }) {
      const args = ['-p', '--output-format', 'stream-json', '--verbose', '--append-system-prompt', system];
      const allowed = agent.tools ?? tools ?? [];
      const rules = sessionRules({ agent, allowed, forbidden, readOnly, cwd, extraDirs, readDirs, root, data });
      // In read-only mode (rehearsals) edits are not accepted on their own: anything not allowed is denied.
      const mode = rules.mode ?? permissionMode;
      if (mode) args.push('--permission-mode', mode);
      if (rules.approved.length) args.push('--allowedTools', rules.approved.join(','));
      if (rules.denied.length) args.push('--disallowedTools', rules.denied.join(','));
      if (rules.settings) args.push('--settings', JSON.stringify(rules.settings));
      // Claude in Chrome: only for those who have the browser and some browser tool allowed.
      if (agent.browser && (allowed ?? []).some((h) => h.startsWith('mcp__claude-in-chrome'))) args.push('--chrome');
      const agentModel = agent.model ?? model;
      if (agentModel) args.push('--model', agentModel);
      const agentTurns = agent.max_turns ?? maxTurns;
      if (agentTurns) args.push('--max-turns', String(agentTurns));
      if (maxCost) args.push('--max-budget-usd', String(maxCost));
      for (const dir of extraDirs) args.push('--add-dir', dir);

      const run = (args, input = prompt) => new Promise((resolve, reject) => {
        let finished = false;
        let result = null;
        let lastText = '';
        let outputError = '';
        let session = null;
        let billing = null;
        let sessionModel = null;

        const child = spawn(binary, args, { cwd, env: process.env, stdio: ['pipe', 'pipe', 'pipe'] });

        const finish = (fn, value) => {
          if (finished) return;
          finished = true;
          clearTimeout(limit);
          abortSignal?.removeEventListener('abort', onAbort);
          fn(value);
        };

        const onAbort = () => {
          child.kill('SIGTERM');
          setTimeout(() => child.kill('SIGKILL'), 5000).unref();
          const e = new Error('Cancelada');
          e.name = 'AbortError';
          e.session = session; // to resume if it was a stop order
          finish(reject, e);
        };
        if (abortSignal?.aborted) return onAbort();
        abortSignal?.addEventListener('abort', onAbort, { once: true });

        const minutes = agent.max_minutes ?? maxMinutes;
        const limit = setTimeout(() => {
          child.kill('SIGTERM');
          setTimeout(() => child.kill('SIGKILL'), 5000).unref();
          finish(reject, new Error(`Se pasó del tiempo máximo (${minutes} min)`));
        }, minutes * 60_000);
        limit.unref();

        child.on('error', (err) => {
          const message =
            err.code === 'ENOENT'
              ? `No se encontró el comando "${binary}". Instala Claude Code o ajusta engine.binary en el archivo del equipo.`
              : `No se pudo iniciar Claude Code: ${err.message}`;
          finish(reject, new Error(message));
        });

        child.stderr.on('data', (chunk) => {
          outputError = (outputError + chunk.toString()).slice(-4000);
        });

        const lines = readline.createInterface({ input: child.stdout });
        lines.on('line', (line) => {
          if (!line.trim()) return;
          let ev;
          try {
            ev = JSON.parse(line);
          } catch {
            return;
          }
          if (ev.session_id) session = ev.session_id;
          if (ev.type === 'system' && ev.subtype === 'init') {
            // «none»: the session uses the claude.ai subscription; otherwise, an API key that is billed.
            if (ev.apiKeySource) billing = ev.apiKeySource === 'none' ? 'subscription' : 'api';
            if (ev.model) sessionModel = ev.model;
            onEvent({ type: 'status', text: `Sesión iniciada${ev.model ? ` (${ev.model})` : ''}` });
          } else if (ev.type === 'assistant') {
            for (const block of ev.message?.content ?? []) {
              if (block.type === 'text' && block.text?.trim()) {
                lastText = block.text;
                onEvent({ type: 'text', text: block.text });
              } else if (block.type === 'tool_use') {
                onEvent({ type: 'tool', tool: block.name, text: summarizeInput(block.name, block.input), path: typeof block.input?.file_path === 'string' ? block.input.file_path : undefined });
              } else if (block.type === 'thinking') {
                onEvent({ type: 'thinking' });
              }
            }
          } else if (ev.type === 'user') {
            onEvent({ type: 'thinking' });
          } else if (ev.type === 'result') {
            result = ev;
          }
        });

        child.stdin.on('error', () => {});
        child.stdin.end(input);

        child.on('close', (code) => {
          if (result) {
            const text = typeof result.result === 'string' && result.result.trim() ? result.result : lastText;
            const u = result.usage ?? {};
            const tokens = { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, cache_read: u.cache_read_input_tokens ?? 0, cache_created: u.cache_creation_input_tokens ?? 0 };
            const usage = { session, cost: result.total_cost_usd ?? null, turns: result.num_turns ?? null, billing, tokens, model: sessionModel, denials: denialsOf(result) };
            if (result.is_error || (result.subtype && result.subtype !== 'success')) {
              const reason = result.subtype === 'error_max_turns' ? `Llegó al máximo de ${agentTurns} turnos` : text || result.subtype;
              const e = new Error(`Claude Code terminó con error: ${reason}`);
              e.usage = usage;
              e.maxTurns = result.subtype === 'error_max_turns';
              return finish(reject, e);
            }
            return finish(resolve, { text, ...usage });
          }
          const detail = outputError.trim().split('\n').slice(-3).join(' ');
          finish(reject, new Error(`Claude Code salió sin resultado (código ${code})${detail ? `: ${detail}` : ''}`));
        });
      });
      // If it runs out of turns, what it did is not lost: the same session is resumed
      // with two more turns and the order to deliver what it has.
      const rescue = (err) => {
        if (!err?.maxTurns || !err.usage?.session || abortSignal?.aborted) throw err;
        onEvent({ type: 'status', text: 'Se le acabaron los turnos: entrega lo que alcanzó.' });
        const withoutTurns = args.filter((x, i) => x !== '--max-turns' && args[i - 1] !== '--max-turns');
        return run([...withoutTurns, '--max-turns', '2', '--resume', err.usage.session], TURN_LIMIT_CLOSING).then(
          (r) => addUsage(r, err.usage),
          (e2) => {
            throw Object.assign(err, { usage: addUsage(e2.usage ?? {}, err.usage) });
          },
        );
      };
      if (!resumeSession) return run(args).catch(rescue);
      // Resumes the previous session (an answer to a question or a round of changes); if it no longer exists, starts a new one.
      return run([...args, '--resume', resumeSession])
        .catch((err) => {
          if (err?.name === 'AbortError' || abortSignal?.aborted || err?.maxTurns) throw err;
          onEvent({ type: 'status', text: 'No se pudo retomar la sesión anterior; empieza una nueva.' });
          return run(args);
        })
        .catch(rescue);
    },
  };
}

export const _forTests = { summarizeInput };
