// Runs an assignment with Codex CLI (OpenAI) in non-interactive mode («codex exec
// --json») and translates its JSONL events into the office's.
//
// Permissions: Codex has no list of allowed commands. It runs in its sandbox:
// «read-only» for whoever only reads and «workspace-write» for whoever writes (only in its
// folder and its extra write folders, with no network for the commands).
import { foldersOf, withResume, runProcess, modelFor, permissionsOf, summarizeInput, EMPTY_TOKENS, lastLines } from './common.mjs';

const NAME = 'Codex CLI';
const INSTALL = 'npm install -g @openai/codex';

// Names from before version 0.44 (item_type, assistant_message) are read too.
const typeOf = (item) => {
  const t = item?.type ?? item?.item_type;
  return t === 'assistant_message' ? 'agent_message' : t;
};

/** Translates a Codex event; returns what changed in the session state. */
export function readEventCodex(ev, status, onEvent) {
  if (ev.type === 'thread.started') {
    status.session = ev.thread_id ?? status.session;
    onEvent({ type: 'status', text: `Sesión iniciada${status.model ? ` (${status.model})` : ''}` });
  } else if (ev.type === 'item.started' || ev.type === 'item.completed') {
    const item = ev.item ?? {};
    const type = typeOf(item);
    if (type === 'agent_message' && ev.type === 'item.completed' && item.text?.trim()) {
      status.text = item.text;
      onEvent({ type: 'text', text: item.text });
    } else if (type === 'reasoning') {
      onEvent({ type: 'thinking' });
    } else if (type === 'command_execution' && ev.type === 'item.started') {
      status.turns += 1;
      onEvent({ type: 'tool', tool: 'Bash', text: summarizeInput({ command: String(item.command ?? '').replace(/^(?:\/bin\/)?(?:ba|z)?sh -l?c /, '') }) });
    } else if (type === 'file_change' && ev.type === 'item.completed') {
      status.turns += 1;
      const filePath = item.changes?.[0]?.path;
      onEvent({ type: 'tool', tool: 'Edit', text: summarizeInput({ path: filePath }), path: filePath });
    } else if (type === 'web_search' && ev.type === 'item.started') {
      status.turns += 1;
      onEvent({ type: 'tool', tool: 'WebSearch', text: summarizeInput({ query: item.query }) });
    } else if (type === 'mcp_tool_call' && ev.type === 'item.started') {
      status.turns += 1;
      onEvent({ type: 'tool', tool: `mcp__${item.server ?? '?'}__${item.tool ?? '?'}`, text: summarizeInput(item.arguments) });
    }
  } else if (ev.type === 'turn.completed') {
    const u = ev.usage ?? {};
    status.tokens.input += u.input_tokens ?? 0;
    status.tokens.output += (u.output_tokens ?? 0) + (u.reasoning_output_tokens ?? 0);
    status.tokens.cache_read += u.cached_input_tokens ?? 0;
    status.full = true;
  } else if (ev.type === 'turn.failed') {
    status.error = ev.error?.message ?? 'el turno falló';
  } else if (ev.type === 'error') {
    status.error = ev.message ?? ev.error?.message ?? 'error';
  }
}

export function createCodexEngine(options) {
  const { binary = 'codex', model = null, max_minutes: maxMinutes = 30, tools = [] } = options ?? {};

  return {
    name: 'codex',
    label: NAME,

    execute({ agent, system, prompt, cwd, extraDirs = [], readDirs = [], resumeSession = null, signal: abortSignal, onEvent, readOnly = false }) {
      const { writes, web } = permissionsOf({ agent, tools, readOnly });
      const { write } = foldersOf({ cwd, extraDirs, readDirs });
      const agentModel = modelFor(agent, model);
      // The options of «exec»; the path and the sandbox go on every run, also when resuming.
      const common = ['--json', '--skip-git-repo-check', '-C', cwd, '--sandbox', writes ? 'workspace-write' : 'read-only'];
      // JSON.stringify gives a valid TOML string: so the instructions arrive whole, with line breaks and quotes.
      common.push('-c', `developer_instructions=${JSON.stringify(system)}`, '-c', `web_search=${web ? '"live"' : '"disabled"'}`);
      if (agentModel) common.push('-m', agentModel);
      if (writes) for (const d of write) common.push('--add-dir', d);
      const minutes = agent.max_minutes ?? maxMinutes;
      const env = { ...process.env };
      delete env.NO_COLOR;

      const run = async (args) => {
        const status = { session: null, text: '', error: null, full: false, turns: 0, tokens: EMPTY_TOKENS(), model: agentModel };
        const { code, outputError } = await runProcess({ binary, args, input: prompt, cwd, env, signal: abortSignal, minutes, name: NAME, install: INSTALL, session: () => status.session, onEvent: (ev) => readEventCodex(ev, status, onEvent) });
        const usage = { session: status.session, cost: null, turns: status.turns || null, billing: process.env.CODEX_API_KEY || process.env.OPENAI_API_KEY ? 'api' : null, tokens: status.tokens, model: status.model, denials: [] };
        if (status.text && !status.error) return { text: status.text, ...usage };
        const reason = status.error ?? lastLines(outputError);
        const e = new Error(`${NAME} ${status.text || status.full ? 'terminó con error' : `salió sin resultado (código ${code})`}${reason ? `: ${reason}` : ''}`);
        e.usage = usage;
        throw e;
      };
      return withResume({
        resumeSession,
        signal: abortSignal,
        onEvent,
        updated: () => run(['exec', ...common, '-']),
        resume: (id) => run(['exec', ...common, 'resume', id, '-']),
      });
    },
  };
}
