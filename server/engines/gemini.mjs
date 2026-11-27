// Runs an assignment with Gemini CLI (Google) in non-interactive mode
// («gemini -p … --output-format stream-json») and translates its events.
//
// Permissions: whoever only reads runs in «default» mode (anything that asks for approval is
// rejected); whoever writes, in «auto_edit» (edits without asking inside its
// folders). The commands it may run are the Bash(…) in its list.
import { foldersOf, withResume, runProcess, modelFor, permissionsOf, summarizeInput, EMPTY_TOKENS, lastLines } from './common.mjs';

const NAME = 'Gemini CLI';
const INSTALL = 'npm install -g @google/gemini-cli';
// Office names for Gemini's tools, so the scene shows the same thing.
const TOOLS = { run_shell_command: 'Bash', read_file: 'Read', read_many_files: 'Read', write_file: 'Write', replace: 'Edit', glob: 'Glob', search_file_content: 'Grep', list_directory: 'LS', google_web_search: 'WebSearch', web_fetch: 'WebFetch' };
export const START_GEMINI = 'Sigue las instrucciones y el encargo que llegan por la entrada.';

export function readEventGemini(ev, status, onEvent) {
  const flush = () => {
    if (status.partial.trim()) {
      status.text = status.partial;
      onEvent({ type: 'text', text: status.partial });
    }
    status.partial = '';
  };
  if (ev.type === 'init') {
    status.session = ev.session_id ?? status.session;
    status.model = ev.model ?? status.model;
    onEvent({ type: 'status', text: `Sesión iniciada${status.model ? ` (${status.model})` : ''}` });
  } else if (ev.type === 'message' && ev.role === 'assistant') {
    const chunk = typeof ev.content === 'string' ? ev.content : '';
    status.partial = ev.delta ? status.partial + chunk : chunk;
  } else if (ev.type === 'tool_use') {
    flush();
    status.turns += 1;
    const p = ev.parameters ?? {};
    const filePath = p.file_path ?? p.absolute_path ?? p.path;
    status.lastTool = TOOLS[ev.tool_name] ?? ev.tool_name;
    onEvent({ type: 'tool', tool: TOOLS[ev.tool_name] ?? ev.tool_name ?? '?', text: summarizeInput(p), path: typeof filePath === 'string' && /Write|Edit/.test(TOOLS[ev.tool_name] ?? '') ? filePath : undefined });
  } else if (ev.type === 'tool_result') {
    const output = String(ev.output ?? ev.error?.message ?? ev.error ?? '');
    if (ev.status && ev.status !== 'success' && /permi|approv|denied|not allowed|rechaz/i.test(output)) status.denied.push({ tool: status.lastTool ?? '?', detail: output.slice(0, 160) });
    onEvent({ type: 'thinking' });
  } else if (ev.type === 'error') {
    status.error = ev.message ?? 'error';
  } else if (ev.type === 'result') {
    flush();
    const s = ev.stats ?? {};
    status.tokens.input += s.input_tokens ?? s.prompt_tokens ?? 0;
    status.tokens.output += s.output_tokens ?? s.candidates_tokens ?? 0;
    status.tokens.cache_read += s.cached_tokens ?? s.cached_input_tokens ?? 0;
    if (typeof s.total_cost_usd === 'number') status.cost = s.total_cost_usd;
    if (ev.status && ev.status !== 'success') status.error ??= ev.error?.message ?? ev.status;
    status.full = true;
  }
}

export function createGeminiEngine(options) {
  const { binary = 'gemini', model = null, max_minutes: maxMinutes = 30, tools = [] } = options ?? {};

  return {
    name: 'gemini',
    label: NAME,

    execute({ agent, system, prompt, cwd, extraDirs = [], readDirs = [], resumeSession = null, signal: abortSignal, onEvent, readOnly = false }) {
      const { writes, web, commands } = permissionsOf({ agent, tools, readOnly });
      const { write, read } = foldersOf({ cwd, extraDirs, readDirs });
      const agentModel = modelFor(agent, model);
      const common = ['--output-format', 'stream-json', '--approval-mode', writes ? 'auto_edit' : 'default'];
      const allowed = [...commands.map((c) => `run_shell_command(${c})`), ...(web ? ['google_web_search', 'web_fetch'] : [])];
      if (allowed.length) common.push('--allowed-tools', allowed.join(','));
      const extra = [...write, ...read];
      if (extra.length) common.push('--include-directories', extra.join(','));
      if (agentModel) common.push('-m', agentModel);
      const minutes = agent.max_minutes ?? maxMinutes;

      const run = async (args, input) => {
        const status = { session: null, text: '', partial: '', error: null, full: false, turns: 0, tokens: EMPTY_TOKENS(), model: agentModel, cost: null, denied: [] };
        const { code, outputError } = await runProcess({ binary, args, input, cwd, signal: abortSignal, minutes, name: NAME, install: INSTALL, session: () => status.session, onEvent: (ev) => readEventGemini(ev, status, onEvent) });
        const usage = { session: status.session, cost: status.cost, turns: status.turns || null, billing: process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY ? 'api' : null, tokens: status.tokens, model: status.model, denials: status.denied.slice(0, 20) };
        if (status.text && !status.error && code === 0) return { text: status.text, ...usage };
        // 53: the session ran out of turns.
        const reason = code === 53 ? 'llegó al límite de turnos' : status.error ?? lastLines(outputError);
        const e = new Error(`${NAME} ${status.text || status.full ? 'terminó con error' : `salió sin resultado (código ${code})`}${reason ? `: ${reason}` : ''}`);
        e.usage = usage;
        throw e;
      };
      return withResume({
        resumeSession,
        signal: abortSignal,
        onEvent,
        // The instructions go through the input: on the command line they have a length limit.
        updated: () => run([...common, '-p', START_GEMINI], `${system}\n\n---\n\n${prompt}`),
        resume: (id) => run([...common, '--resume', id, '-p', START_GEMINI], prompt),
      });
    },
  };
}
