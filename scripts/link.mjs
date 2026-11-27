#!/usr/bin/env node
// npm run link: shows the office's private link again.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, findTeamFile } from '../server/config.mjs';
import { withEnvAliases } from '../server/compat.mjs';
import { dataDir, dataFile } from '../server/migrate.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = withEnvAliases(process.env);
const data = dataDir(ROOT, env);
try {
  const token = (await readFile(dataFile(data, 'access.token'), 'utf8')).trim();
  const { path: filePath } = await findTeamFile(ROOT, env);
  const config = await loadConfig(filePath, { projectRoot: ROOT });
  const port = Number(env.PORT ?? config.server.port);
  console.log(`\n  Abre la oficina: http://127.0.0.1:${port}/?access=${token}\n  (Solo funciona mientras la oficina está abierta: npm start.)\n`);
} catch (e) {
  console.log(e.code === 'ENOENT' ? '\n  Todavía no hay enlace: arranca la oficina una vez con «npm start».\n' : `\n  No se pudo leer el enlace: ${e.message}\n`);
  process.exitCode = 1;
}
