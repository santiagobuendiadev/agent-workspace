#!/usr/bin/env node
// npm test: corre las pruebas del motor (pruebas/) y las de tu equipo (equipo/pruebas/), si existen.
// Se arma la lista a mano porque Node 20 no expande patrones en --test.
import { spawn } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const archivos = [];
for (const dir of ['pruebas', path.join('equipo', 'pruebas')]) {
  const nombres = await readdir(path.join(RAIZ, dir)).catch(() => []);
  archivos.push(...nombres.filter((n) => n.endsWith('.test.mjs')).sort().map((n) => path.join(dir, n)));
}
const hijo = spawn(process.execPath, ['--test', ...process.argv.slice(2), ...archivos], { cwd: RAIZ, stdio: 'inherit' });
hijo.on('close', (codigo) => process.exit(codigo ?? 1));
