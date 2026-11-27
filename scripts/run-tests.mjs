#!/usr/bin/env node
// npm test: runs the office's tests (tests/) and your team's (team/tests/), if any.
// The list is built by hand because Node 20 does not expand patterns in --test.
import { spawn } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = [];
for (const dir of ['tests', path.join('team', 'tests')]) {
  const names = await readdir(path.join(ROOT, dir)).catch(() => []);
  files.push(...names.filter((n) => n.endsWith('.test.mjs')).sort().map((n) => path.join(dir, n)));
}
const child = spawn(process.execPath, ['--test', ...process.argv.slice(2), ...files], { cwd: ROOT, stdio: 'inherit' });
child.on('close', (code) => process.exit(code ?? 1));
