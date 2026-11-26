#!/usr/bin/env node
// Imita la salida stream-json de `claude -p` para probar el motor sin Claude.
// Comportamiento según el texto recibido por stdin:
//   contiene "FALLA"   → termina con is_error
//   contiene "DELEGA"  → responde con un bloque delegar
//   lo demás          → usa una herramienta y responde
let entrada = '';
process.stdin.on('data', (d) => (entrada += d));
process.stdin.on('end', () => {
  const args = process.argv.slice(2);
  if (entrada.includes('LENTO')) {
    setTimeout(() => {}, 60_000);
    return;
  }
  const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
  out({ type: 'system', subtype: 'init', session_id: 'sesion-falsa', model: 'claude-falso', args });
  if (entrada.includes('SIN_TURNOS')) {
    out({ type: 'result', subtype: 'error_max_turns', is_error: true, session_id: 'sesion-falsa', num_turns: 40, total_cost_usd: 0.5, usage: { input_tokens: 10, output_tokens: 300 } });
    return;
  }
  if (entrada.includes('Llegaste al límite de turnos')) {
    const texto = `## Resumen\nLo que alcancé. Args: ${args.join(' ')}`;
    out({ type: 'assistant', message: { content: [{ type: 'text', text: texto }] } });
    out({ type: 'result', subtype: 'success', is_error: false, result: texto, session_id: 'sesion-falsa', num_turns: 1, total_cost_usd: 0.05, usage: { input_tokens: 5, output_tokens: 80 } });
    return;
  }
  if (entrada.includes('FALLA')) {
    out({ type: 'result', subtype: 'success', is_error: true, result: 'algo salió mal', session_id: 'sesion-falsa' });
    return;
  }
  out({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: '…' }] } });
  out({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: '/tmp/brief.md' } }] } });
  out({ type: 'user', message: { content: [{ type: 'tool_result', content: 'ok' }] } });
  let texto = `Hecho. Recibí ${entrada.length} caracteres. Args: ${args.join(' ')}`;
  if (entrada.includes('DELEGA')) {
    texto = 'Plan:\n```delegar\n{"subtareas":[{"clave":"a","agente":"b","titulo":"Parte A","instrucciones":"Haz A"}]}\n```';
  }
  out({ type: 'assistant', message: { content: [{ type: 'text', text: texto }] } });
  out({ type: 'result', subtype: 'success', is_error: false, result: texto, session_id: 'sesion-falsa', total_cost_usd: 0.0123, num_turns: 3 });
});
