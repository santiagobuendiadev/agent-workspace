#!/usr/bin/env node
// Imita la salida JSON de Codex CLI, Gemini CLI y Antigravity CLI para probar
// los motores sin ellos. Cuál imita lo dice IA_FALSA (codex, gemini, agy).
// Según el encargo:
//   contiene "FALLA"     → termina con error
//   contiene "LENTO"     → no termina (para probar el tiempo y la orden de detener)
//   lo demás             → usa una herramienta y responde con los argumentos que recibió
// Al retomar una sesión que no existe ("--resume perdida"…) sale con error.
const tipo = process.env.IA_FALSA ?? 'codex';
const args = process.argv.slice(2);
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);

function responder(entrada) {
  const texto = `Hecho. Recibí ${entrada.length} caracteres. Args: ${args.join(' ')}`;
  const pedido = `${entrada} ${args.join(' ')}`;
  if (pedido.includes('LENTO')) return setTimeout(() => {}, 60_000);
  if (args.includes('perdida')) {
    process.stderr.write('No se encontró la sesión perdida\n');
    process.exit(1);
  }
  if (tipo === 'codex') {
    out({ type: 'thread.started', thread_id: 'hilo-falso' });
    out({ type: 'turn.started' });
    if (pedido.includes('FALLA')) {
      out({ type: 'turn.failed', error: { message: 'algo salió mal' } });
      process.exit(1);
    }
    out({ type: 'item.completed', item: { id: 'i0', type: 'reasoning', text: 'pienso' } });
    out({ type: 'item.started', item: { id: 'i1', type: 'command_execution', command: 'bash -lc ls', status: 'in_progress' } });
    out({ type: 'item.completed', item: { id: 'i1', type: 'command_execution', command: 'bash -lc ls', status: 'completed' } });
    out({ type: 'item.completed', item: { id: 'i2', type: 'file_change', changes: [{ path: '/tmp/nota.md', kind: 'add' }] } });
    out({ type: 'item.completed', item: { id: 'i3', type: 'agent_message', text: texto } });
    out({ type: 'turn.completed', usage: { input_tokens: 100, cached_input_tokens: 40, output_tokens: 20, reasoning_output_tokens: 5 } });
    return;
  }
  if (tipo === 'gemini') {
    out({ type: 'init', session_id: 'sesion-gemini', model: 'gemini-falso' });
    if (pedido.includes('FALLA')) {
      out({ type: 'error', message: 'API key invalid' });
      process.exit(1);
    }
    out({ type: 'message', role: 'user', content: entrada.slice(0, 20) });
    out({ type: 'message', role: 'assistant', content: 'Voy a leer.', delta: true });
    out({ type: 'tool_use', tool_name: 'read_file', tool_id: 't1', parameters: { absolute_path: '/tmp/brief.md' } });
    out({ type: 'tool_result', tool_id: 't1', status: 'success', output: 'ok' });
    out({ type: 'message', role: 'assistant', content: texto.slice(0, 10), delta: true });
    out({ type: 'message', role: 'assistant', content: texto.slice(10), delta: true });
    out({ type: 'result', status: 'success', stats: { input_tokens: 70, output_tokens: 30 } });
    return;
  }
  // agy
  out({ event: 'init', conversation_id: 'conv-falsa', init: { cwd: process.cwd(), model: 'agy-falso', tools: ['run_command'], permission_mode: 'request-review' } });
  if (pedido.includes('FALLA')) {
    out({ event: 'result', result: { conversation_id: 'conv-falsa', status: 'ERROR', error: 'algo salió mal', num_turns: 1 } });
    process.exit(1);
  }
  out({ event: 'step_update', step_update: { step_index: 1, state: 'ACTIVE', step_type: 'tool', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: { CommandLine: 'ls -la' } } } });
  out({ event: 'step_update', step_update: { step_index: 1, state: 'DONE', step_type: 'tool', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: { CommandLine: 'ls -la' }, output: 'x' } } });
  out({ event: 'step_update', step_update: { step_index: 2, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'Hecho.' } });
  out({ event: 'step_update', step_update: { step_index: 2, state: 'DONE', step_type: 'agent_response' } });
  out({ event: 'result', result: { conversation_id: 'conv-falsa', status: 'SUCCESS', response: texto, num_turns: 2, usage: { input_tokens: 50, output_tokens: 10, thinking_tokens: 4, cache_read_tokens: 8 } } });
}

if (process.stdin.isTTY || tipo === 'agy') {
  // agy recibe el encargo en -p; los demás, por la entrada.
  responder(args[args.indexOf('-p') + 1] ?? '');
} else {
  let entrada = '';
  process.stdin.on('data', (d) => (entrada += d));
  process.stdin.on('end', () => responder(entrada));
}
