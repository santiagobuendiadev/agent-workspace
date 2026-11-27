#!/usr/bin/env node
// Imitates the JSON output of Codex CLI, Gemini CLI and Antigravity CLI to test
// the engines without them. Which one it imitates is set by FAKE_AI (codex, gemini, agy).
// Depending on the assignment:
//   contains "FALLA"     → ends with an error
//   contains "LENTO"     → never ends (to test the time limit and the stop order)
//   anything else        → uses a tool and answers with the arguments it received
// When resuming a session that does not exist ("--resume lost"…) it exits with an error.
const type = process.env.FAKE_AI ?? 'codex';
const args = process.argv.slice(2);
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);

function reply(input) {
  const text = `Hecho. Recibí ${input.length} caracteres. Args: ${args.join(' ')}`;
  const requested = `${input} ${args.join(' ')}`;
  if (requested.includes('LENTO')) return setTimeout(() => {}, 60_000);
  if (args.includes('lost')) {
    process.stderr.write('No se encontró la sesión perdida\n');
    process.exit(1);
  }
  if (type === 'codex') {
    out({ type: 'thread.started', thread_id: 'thread-fake' });
    out({ type: 'turn.started' });
    if (requested.includes('FALLA')) {
      out({ type: 'turn.failed', error: { message: 'algo salió mal' } });
      process.exit(1);
    }
    out({ type: 'item.completed', item: { id: 'i0', type: 'reasoning', text: 'pienso' } });
    out({ type: 'item.started', item: { id: 'i1', type: 'command_execution', command: 'bash -lc ls', status: 'in_progress' } });
    out({ type: 'item.completed', item: { id: 'i1', type: 'command_execution', command: 'bash -lc ls', status: 'completed' } });
    out({ type: 'item.completed', item: { id: 'i2', type: 'file_change', changes: [{ path: '/tmp/nota.md', kind: 'add' }] } });
    out({ type: 'item.completed', item: { id: 'i3', type: 'agent_message', text: text } });
    out({ type: 'turn.completed', usage: { input_tokens: 100, cached_input_tokens: 40, output_tokens: 20, reasoning_output_tokens: 5 } });
    return;
  }
  if (type === 'gemini') {
    out({ type: 'init', session_id: 'session-gemini', model: 'gemini-fake' });
    if (requested.includes('FALLA')) {
      out({ type: 'error', message: 'API key invalid' });
      process.exit(1);
    }
    out({ type: 'message', role: 'user', content: input.slice(0, 20) });
    out({ type: 'message', role: 'assistant', content: 'Voy a leer.', delta: true });
    out({ type: 'tool_use', tool_name: 'read_file', tool_id: 't1', parameters: { absolute_path: '/tmp/brief.md' } });
    out({ type: 'tool_result', tool_id: 't1', status: 'success', output: 'ok' });
    out({ type: 'message', role: 'assistant', content: text.slice(0, 10), delta: true });
    out({ type: 'message', role: 'assistant', content: text.slice(10), delta: true });
    out({ type: 'result', status: 'success', stats: { input_tokens: 70, output_tokens: 30 } });
    return;
  }
  // agy
  out({ event: 'init', conversation_id: 'conv-fake', init: { cwd: process.cwd(), model: 'agy-fake', tools: ['run_command'], permission_mode: 'request-review' } });
  if (requested.includes('FALLA')) {
    out({ event: 'result', result: { conversation_id: 'conv-fake', status: 'ERROR', error: 'algo salió mal', num_turns: 1 } });
    process.exit(1);
  }
  out({ event: 'step_update', step_update: { step_index: 1, state: 'ACTIVE', step_type: 'tool', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: { CommandLine: 'ls -la' } } } });
  out({ event: 'step_update', step_update: { step_index: 1, state: 'DONE', step_type: 'tool', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: { CommandLine: 'ls -la' }, output: 'x' } } });
  out({ event: 'step_update', step_update: { step_index: 2, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'Hecho.' } });
  out({ event: 'step_update', step_update: { step_index: 2, state: 'DONE', step_type: 'agent_response' } });
  out({ event: 'result', result: { conversation_id: 'conv-fake', status: 'SUCCESS', response: text, num_turns: 2, usage: { input_tokens: 50, output_tokens: 10, thinking_tokens: 4, cache_read_tokens: 8 } } });
}

if (process.stdin.isTTY || type === 'agy') {
  // agy receives the assignment in -p; the others, through the input.
  reply(args[args.indexOf('-p') + 1] ?? '');
} else {
  let input = '';
  process.stdin.on('data', (d) => (input += d));
  process.stdin.on('end', () => reply(input));
}
