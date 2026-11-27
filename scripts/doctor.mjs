#!/usr/bin/env node
// npm run doctor: checks that everything is ready and says how to fix what isn't.
// Changes nothing and uses no AI.
import { access, readFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, findTeamFile } from '../server/config.mjs';
import { detectEngines, ENGINES, engineDisplayName, detectionText } from '../server/engines/catalog.mjs';
import { checkRequirements, MIN_NODE } from '../server/requirements.mjs';
import { check } from '../server/preflight.mjs';
import { loadTheme } from '../server/themes.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const exists = (r) => access(r).then(() => true, () => false);

function freePort(port) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
  });
}

/** List of checks: { status: 'ok' | 'notice' | 'failure', title, detail? } */
export async function diagnose({ root = ROOT, env = process.env, version = process.versions.node, platform = process.platform, withClaude = true, detect = detectEngines } = {}) {
  const r = [];
  r.engines = null;
  const note = (status, title, detail) => r.push({ status, title, detail });

  const requirements = checkRequirements({ version, platform });
  if (!requirements.some((x) => x.severe)) note('ok', `Node ${version}`);
  else note('failure', `Node ${version} es muy viejo`, `Instala Node ${MIN_NODE.replace(/\.0$/, '')} o más reciente desde https://nodejs.org.`);
  for (const x of requirements.filter((x) => !x.severe)) note('notice', 'Sistema sin soporte directo', x.text);

  let config = null;
  let source = null;
  try {
    const found = await findTeamFile(root, env);
    source = found.source;
    config = await loadConfig(found.path, { projectRoot: root });
    const ai = config.agents.filter((a) => a.type === 'ai').length;
    if (source === 'example') note('notice', 'Usas el equipo de ejemplo', 'La oficina arranca en modo simulado. Arma el tuyo con «npm run init» o desde Configuración → Equipo, en la oficina.');
    else note('ok', `Equipo: ${path.relative(root, found.path)} (${ai} agentes con IA)`);
    if (source === 'old-format') note('notice', 'El equipo está en config/agentes.json', 'Muévelo a team/team.json para que quede fuera de git y separado del código.');
  } catch (e) {
    note('failure', 'El archivo del equipo tiene errores', e.message);
  }

  if (config) {
    try {
      const t = await loadTheme(path.join(root, 'themes'), config.office.theme);
      note('ok', `Tema: ${t.name}`);
    } catch (e) {
      note('failure', 'El tema no se pudo cargar', e.message);
    }

    const type = config.engine.type;
    const name = engineDisplayName(config.engine);
    const info = ENGINES[type];
    const report = await check(config, { withEngine: withClaude });
    if (withClaude) {
      // Which AI is on this computer, to know which one to use or what to install.
      r.engines = await detect({ env, binaries: { [type]: config.engine.binary } });
      r.activeEngine = type;
      const active = r.engines.find((m) => m.type === type);
      if (type === 'api') {
        const withoutKey = report.notices.find((a) => /Falta la llave|Falta motor.modelo/.test(a));
        if (withoutKey) note('failure', `IA de la oficina: ${name}`, withoutKey);
        else note('ok', `IA de la oficina: ${name}${config.engine.model ? ` (${config.engine.model})` : ''}`);
      } else if (report.version) {
        const account = active?.account;
        note(account?.status === 'no' ? 'failure' : 'ok', `IA de la oficina: ${name} ${report.version}`, account ? `Cuenta: ${account.text}.` : undefined);
      } else note(source === 'example' ? 'notice' : 'failure', `No se encontró ${name}`, `Instálalo con «${info.install}». ${info.signIn} El modo simulado funciona sin él.`);
    }
    for (const a of report.notices) if (!/No se encontró el comando|Falta la llave|Falta motor.modelo/.test(a)) note(/no existe su carpeta de trabajo|anterior a 2\.1\.290/.test(a) ? 'failure' : 'notice', a);

    if (type === 'claude-code' && env.ANTHROPIC_API_KEY) note('notice', 'Hay una ANTHROPIC_API_KEY en el entorno', 'Claude Code la usará y cada tarea se cobra aparte de tu plan. Para usar tu plan, quítala (unset ANTHROPIC_API_KEY) y entra con /login.');

    const withChrome = config.agents.filter((a) => a.browser);
    if (type === 'claude-code' && withChrome.length) note('notice', `${withChrome.map((a) => a.name).join(', ')} usa${withChrome.length > 1 ? 'n' : ''} tu Chrome`, 'Necesita la extensión Claude in Chrome en la misma cuenta y, en la extensión, permiso solo para los sitios que debe abrir.');

    const port = Number(env.PORT ?? config.server.port);
    if (await freePort(port)) note('ok', `Puerto ${port} libre`);
    else note('notice', `El puerto ${port} está ocupado`, 'Puede ser la oficina ya abierta. Si no, arráncala con otro: PORT=4701 npm start.');
  }

  if (await exists(path.join(root, '.git'))) {
    const ignores = await readFile(path.join(root, '.gitignore'), 'utf8').catch(() => '');
    if (['team/', 'data/'].every((x) => ignores.includes(x))) note('ok', 'Git: team/ y data/ quedan fuera del repositorio');
    else note('failure', 'Git podría subir tus datos', 'Agrega team/ y data/ a .gitignore.');
  } else note('notice', 'El proyecto no está en git', 'Para tener historial y poder volver atrás: git init && git add . && git commit -m "Inicio" (team/ y data/ no se suben).');
  return r;
}

const MARK = { ok: '✓', notice: '!', failure: '✗' };

async function main() {
  console.log('\n  Revisión de Agent Workspace\n');
  const r = await diagnose();
  for (const x of r) {
    console.log(`  ${MARK[x.status]} ${x.title}`);
    if (x.detail) console.log(`      ${x.detail}`);
  }
  if (r.engines) {
    console.log('\n  IA en este computador (› la de la oficina, ✓ instalada, · no está):');
    console.log(detectionText(r.engines, r.activeEngine).join('\n'));
    console.log('  Para cambiar de IA: escribe engine.type en team/team.json (claude-code, codex, gemini, antigravity o api). Guía: docs/engines.md');
  }
  const failures = r.filter((x) => x.status === 'failure').length;
  const notices = r.filter((x) => x.status === 'notice').length;
  console.log(`\n  ${failures ? `${failures} ${failures === 1 ? 'cosa por arreglar' : 'cosas por arreglar'}` : 'Todo listo'}${notices ? `, ${notices} ${notices === 1 ? 'aviso' : 'avisos'}` : ''}.\n`);
  process.exitCode = failures ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
