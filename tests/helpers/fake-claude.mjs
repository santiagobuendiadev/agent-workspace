#!/usr/bin/env node
// Imitates the stream-json output of `claude -p` to test the engine without Claude.
// Behavior depending on the text received on stdin:
//   contains "FALLA"   → ends with is_error
//   contains "DELEGA"  → answers with a delegate block
//   anything else      → uses a tool and answers
let input = '';
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  const args = process.argv.slice(2);
  if (input.includes('LENTO')) {
    setTimeout(() => {}, 60_000);
    return;
  }
  const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
  out({ type: 'system', subtype: 'init', session_id: 'session-fake', model: 'claude-fake', args });
  if (input.includes('SIN_TURNOS')) {
    out({ type: 'result', subtype: 'error_max_turns', is_error: true, session_id: 'session-fake', num_turns: 40, total_cost_usd: 0.5, usage: { input_tokens: 10, output_tokens: 300 } });
    return;
  }
  if (input.includes('Llegaste al límite de turnos')) {
    const text = `## Resumen\nLo que alcancé. Args: ${args.join(' ')}`;
    out({ type: 'assistant', message: { content: [{ type: 'text', text: text }] } });
    out({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: 'session-fake', num_turns: 1, total_cost_usd: 0.05, usage: { input_tokens: 5, output_tokens: 80 } });
    return;
  }
  if (input.includes('FALLA')) {
    out({ type: 'result', subtype: 'success', is_error: true, result: 'algo salió mal', session_id: 'session-fake' });
    return;
  }
  out({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: '…' }] } });
  out({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: '/tmp/brief.md' } }] } });
  out({ type: 'user', message: { content: [{ type: 'tool_result', content: 'ok' }] } });
  let text = `Hecho. Recibí ${input.length} caracteres. Args: ${args.join(' ')}`;
  if (input.includes('DELEGA')) {
    text = 'Plan:\n```delegar\n{"subtareas":[{"clave":"a","agente":"b","titulo":"Parte A","instrucciones":"Haz A"}]}\n```';
  }
  out({ type: 'assistant', message: { content: [{ type: 'text', text: text }] } });
  out({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: 'session-fake', total_cost_usd: 0.0123, num_turns: 3 });
});
