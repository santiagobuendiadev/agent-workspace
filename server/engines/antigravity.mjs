// Runs an assignment with Antigravity CLI («agy», from Google, the replacement for Gemini
// CLI for personal accounts) in non-interactive mode and translates its events.
//
// Permissions: whoever only reads runs in «default» mode (anything that asks for approval
// is rejected); whoever writes, in agy's automatic mode (edits its folder and runs safe
// commands; anything risky is rejected). Always with the terminal sandbox.
import { withResume, runProcess, modelFor, permissionsOf, summarizeInput, EMPTY_TOKENS, lastLines } from './common.mjs';

const NAME = 'Antigravity CLI';
const INSTALL = 'curl -fsSL https://antigravity.google/cli/install.sh | bash';
const TOOLS = { run_command: 'Bash', view_file: 'Read', read_file: 'Read', write_to_file: 'Write', replace_file_content: 'Edit', multi_replace_file_content: 'Edit', grep_search: 'Grep', list_dir: 'LS', search_web: 'WebSearch', read_url_content: 'WebFetch' };

export function readEventAntigravity(ev, status, onEvent) {
  const type = ev.event ?? ev.type;
  if (ev.conversation_id) status.session = ev.conversation_id;
  if (type === 'init') {
    status.model = ev.init?.model ?? status.model;
    onEvent({ type: 'status', text: `Sesión iniciada${status.model ? ` (${status.model})` : ''}` });
  } else if (type === 'step_update') {
    const p = ev.step_update ?? {};
    if (p.conversation_id) status.session = p.conversation_id;
    if (p.step_type === 'agent_response') {
      const key = p.step_index ?? 'r';
      if (typeof p.text_delta === 'string') status.answers.set(key, (status.answers.get(key) ?? '') + p.text_delta);
      if (p.state === 'DONE' && status.answers.get(key)?.trim()) onEvent({ type: 'text', text: status.answers.get(key) });
      else onEvent({ type: 'thinking' });
    } else if (p.step_type === 'tool' && !status.views.has(p.step_index)) {
      status.views.add(p.step_index);
      status.turns += 1;
      const name = p.tool_name ?? p.tool_info?.name;
      const params = p.tool_info?.parameters ?? {};
      const filePath = params.TargetFile ?? params.AbsolutePath ?? params.file_path;
      onEvent({ type: 'tool', tool: TOOLS[name] ?? name ?? '?', text: summarizeInput(params), path: typeof filePath === 'string' && /Write|Edit/.test(TOOLS[name] ?? '') ? filePath : undefined });
    } else if (p.step_type === 'tool' && p.state === 'DONE' && p.tool_info?.error) {
      const m = p.tool_info.error.message ?? '';
      if (/permi|approv|denied|not allowed/i.test(m)) status.denied.push({ tool: TOOLS[p.tool_name] ?? p.tool_name ?? '?', detail: m.slice(0, 160) });
    }
  } else if (type === 'result') {
    const r = ev.result ?? ev;
    if (r.conversation_id) status.session = r.conversation_id;
    if (typeof r.response === 'string' && r.response.trim()) status.text = r.response;
    else status.text = [...status.answers.values()].filter((t) => t.trim()).at(-1) ?? '';
    const u = r.usage ?? {};
    status.tokens.input += u.input_tokens ?? 0;
    status.tokens.output += (u.output_tokens ?? 0) + (u.thinking_tokens ?? 0);
    status.tokens.cache_read += u.cache_read_tokens ?? 0;
    if (r.num_turns) status.turns = r.num_turns;
    if (r.status && r.status !== 'SUCCESS') status.error = r.error || r.status;
    status.full = true;
  }
}

export function createAntigravityEngine(options) {
  const { binary = 'agy', model = null, max_minutes: maxMinutes = 30, tools = [] } = options ?? {};

  return {
    name: 'antigravity',
    label: NAME,

    execute({ agent, system, prompt, cwd, resumeSession = null, signal: abortSignal, onEvent, readOnly = false }) {
      const { writes } = permissionsOf({ agent, tools, readOnly });
      const agentModel = modelFor(agent, model);
      const minutes = agent.max_minutes ?? maxMinutes;
      const common = ['--output-format', 'stream-json', '--sandbox', '--print-timeout', `${minutes}m`];
      if (!writes) common.push('--mode', 'default');
      if (agentModel) common.push('--model', agentModel);

      const run = async (args) => {
        const status = { session: null, text: '', error: null, full: false, turns: 0, tokens: EMPTY_TOKENS(), model: agentModel, answers: new Map(), views: new Set(), denied: [] };
        const { code, outputError } = await runProcess({ binary, args, cwd, signal: abortSignal, minutes: minutes + 1, name: NAME, install: INSTALL, session: () => status.session, onEvent: (ev) => readEventAntigravity(ev, status, onEvent) });
        const usage = { session: status.session, cost: null, turns: status.turns || null, billing: null, tokens: status.tokens, model: status.model, denials: status.denied.slice(0, 20) };
        if (status.text && !status.error && code === 0) return { text: status.text, ...usage };
        const reason = status.error ?? lastLines(outputError);
        const e = new Error(`${NAME} ${status.full ? 'terminó con error' : `salió sin resultado (código ${code})`}${reason ? `: ${reason}` : ''}`);
        e.usage = usage;
        throw e;
      };
      return withResume({
        resumeSession,
        signal: abortSignal,
        onEvent,
        updated: () => run(['-p', `${system}\n\n---\n\n${prompt}`, ...common]),
        resume: (id) => run(['-p', prompt, '--conversation', id, ...common]),
      });
    },
  };
}
