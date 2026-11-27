// Check before working with the office's AI: is the command there? does each
// agent have its skill installed? do its folders exist? Changes nothing;
// it only reports and marks on each agent whether its skill is available.
import { spawn } from 'node:child_process';
import { access, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { apiTarget } from './engines/api.mjs';
import { findBinary, ENGINES, engineDisplayName } from './engines/catalog.mjs';

const exists = (filePath) => access(filePath).then(() => true, () => false);

// What changes when working with another AI instead of Claude Code, said once when checking.
function engineNotices(config) {
  const type = config.engine.type;
  const name = engineDisplayName(config.engine);
  const notices = [];
  const ai = config.agents.filter((a) => a.type === 'ai');
  const info = ENGINES[type];
  if (info?.permissions) notices.push(`${info.permissions}${type === 'codex' || type === 'antigravity' ? ' Úsalo con carpetas de confianza y guarda las llaves fuera de ellas.' : ''}`);
  if (info?.experimental) notices.push(`${name} todavía está en prueba en esta oficina: haz un ensayo antes de encargarle trabajo real.`);
  if (type !== 'claude-code') {
    const withChrome = ai.filter((a) => a.browser);
    if (withChrome.length) notices.push(`${withChrome.map((a) => a.name).join(', ')} usa${withChrome.length > 1 ? 'n' : ''} el navegador, que solo existe con Claude Code: con ${name} trabaja${withChrome.length > 1 ? 'n' : ''} sin él.`);
    const withModel = ai.filter((a) => a.model && /^(claude|sonnet|opus|haiku|fable|mythos)\b/i.test(a.model));
    if (withModel.length) notices.push(`${withModel.map((a) => a.name).join(', ')} tiene${withModel.length > 1 ? 'n' : ''} un modelo de Claude; con ${name} se usa el modelo del motor${config.engine.model ? ` (${config.engine.model})` : ''}.`);
  }
  return notices;
}

// Which tools a Claude Code session really sees in this team.
// Those not in the start list may be deferred (the claude.ai
// connectors and others load on demand), so those are
// looked up from the session itself with ToolSearch. Uses one short turn.
function claudeTools(binary, cwd, find) {
  return new Promise((resolve) => {
    const prompt = [
      'Revisión de herramientas. No hagas nada más.',
      `Usa ToolSearch para comprobar si existen estas herramientas o servidores: ${find.join(', ')}.`,
      'Para un servidor mcp__<nombre>, basta con que exista alguna herramienta suya.',
      'Responde solo con un objeto JSON en una línea: {"<nombre>": true|false, ...}',
    ].join('\n');
    let child;
    try {
      child = spawn(binary, ['-p', '--output-format', 'stream-json', '--verbose', '--max-turns', '8', '--allowedTools', 'ToolSearch'], { cwd, stdio: ['pipe', 'pipe', 'ignore'] });
    } catch {
      return resolve(null);
    }
    let rest = '';
    let start = null;
    let ready = false;
    const finish = (value) => {
      if (ready) return;
      ready = true;
      clearTimeout(limit);
      try {
        child.kill();
      } catch {}
      resolve(value);
    };
    const limit = setTimeout(() => finish(start ? { ...start, found: null } : null), 150_000);
    child.on('error', () => finish(null));
    child.on('close', () => finish(start ? { ...start, found: null } : null));
    child.stdout.on('data', (d) => {
      rest += d;
      const lines = rest.split('\n');
      rest = lines.pop();
      for (const l of lines) {
        let ev;
        try {
          ev = JSON.parse(l);
        } catch {
          continue;
        }
        if (ev.type === 'system' && ev.subtype === 'init') {
          start = { tools: ev.tools ?? [], servers: ev.mcp_servers ?? [], billing: ev.apiKeySource ?? null };
          if (!find.length) return finish({ ...start, found: {} });
        }
        if (ev.type === 'result') {
          const m = String(ev.result ?? '').match(/\{[\s\S]*\}/);
          let found = null;
          try {
            found = m ? JSON.parse(m[0]) : null;
          } catch {}
          return finish({ ...(start ?? { tools: [], servers: [] }), found });
        }
      }
    });
    child.stdin.end(prompt);
  });
}

// Folders where a skill can be: the personal ones, the ones Claude Code
// syncs from your claude.ai account and the agent's own folder.
async function syncedFolders(home) {
  const base = path.join(home, '.claude', 'skills', 'synced');
  const names = await readdir(base).catch(() => []);
  return names.map((n) => path.join(base, n));
}

function isInsideFolder(child, parent) {
  if (!parent) return false;
  const r = path.relative(path.resolve(parent), path.resolve(child));
  return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
}

export async function check(config, { home = os.homedir(), withEngine = true, withTools = false } = {}) {
  const type = config.engine.type ?? 'claude-code';
  const info = ENGINES[type] ?? ENGINES['claude-code'];
  const report = { engine: type, engine_name: engineDisplayName(config.engine), version: null, claude: null, binary: config.engine.binary, agents: [], notices: [] };
  if (withEngine && type === 'api') {
    const target = apiTarget(config.engine);
    report.version = target.url;
    if (target.apiKeyEnv && !process.env[target.apiKeyEnv]) report.notices.push(`Falta la llave de ${target.name}: define ${target.apiKeyEnv} en la terminal donde abres la oficina.`);
    if (!config.engine.model) report.notices.push('Falta engine.model en el archivo del equipo: el nombre del modelo que usan los agentes.');
  } else if (withEngine) {
    const found = await findBinary(config.engine.binary, { home, fallback: info.binary });
    report.version = found.version;
    if (type === 'claude-code') report.claude = found.version;
    if (found.version && found.binary !== config.engine.binary) {
      config.engine.binary = found.binary;
      report.binary = found.binary;
    }
    const v = String(found.version ?? '').match(/(\d+)\.(\d+)\.(\d+)/);
    if (type === 'claude-code' && v && Number(v[1]) * 1e6 + Number(v[2]) * 1e3 + Number(v[3]) < 2_001_290) {
      report.notices.push(`Claude Code ${v[0]} es anterior a 2.1.290: el cerco que impide a los agentes leer fuera de sus carpetas puede no aplicarse. Actualízalo con «claude update».`);
    }
    if (!found.version) report.notices.push(`No se encontró el comando "${config.engine.binary}". Instala ${info.name} (${info.install}), ${info.signIn.charAt(0).toLowerCase()}${info.signIn.slice(1)} Luego vuelve a revisar.`);
  }
  if (withEngine) report.notices.push(...engineNotices(config));
  if (withEngine && withTools && type === 'claude-code' && report.claude) {
    const requested = [...new Set(config.agents.flatMap((a) => a.tools ?? []).map((h) => h.replace(/\(.*$/, '')))];
    // Whatever is not in the start list is looked up from the session.
    const first = await claudeTools(config.engine.binary, os.tmpdir(), []);
    const missing = requested.filter((h) => !first?.tools.includes(h));
    const seen = missing.length ? await claudeTools(config.engine.binary, os.tmpdir(), missing) : first;
    report.session = seen;
    if (seen?.billing && seen.billing !== 'none') report.notices.push(`Claude Code está usando una API key (${seen.billing}): cada tarea se cobra aparte. Para usar tu plan, quita ANTHROPIC_API_KEY del entorno y entra con /login.`);
    if (seen) {
      for (const h of missing) {
        const r = seen.found?.[h];
        if (r === true) continue;
        report.notices.push(r === false ? `Claude Code no ofrece «${h}» en este equipo; los agentes que lo tienen permitido no podrán usarlo.` : `No se pudo confirmar si Claude Code ofrece «${h}».`);
      }
      report.found = seen.found ?? {};
    } else {
      report.notices.push('No se pudo abrir una sesión de prueba de Claude Code para ver sus herramientas.');
    }
  }
  const synced = await syncedFolders(home);
  for (const a of config.agents) {
    if (a.type !== 'ai') continue;
    const row = { id: a.id, name: a.name, skill: a.skill, skill_at: null, folder: a.folder, folder_exists: await exists(a.folder) };
    if (a.skill) {
      const places = [
        path.join(home, '.claude', 'skills', a.skill),
        ...synced.map((s) => path.join(s, a.skill)),
        path.join(a.folder, '.claude', 'skills', a.skill),
        ...(a.extra_folders ?? []).map((c) => path.join(c, '.claude', 'skills', a.skill)),
      ];
      for (const place of places) {
        if (await exists(path.join(place, 'SKILL.md'))) {
          row.skill_at = place;
          a.skill_dir = place; // opened read-only, in case the skill brings supporting files
          row.from_account = place.includes(`${path.sep}synced${path.sep}`);
          break;
        }
      }
      a.skill_installed = Boolean(row.skill_at);
      if (!row.skill_at) report.notices.push(`${a.name}: la skill "${a.skill}" no está en este equipo. Si usas Claude Code con tu cuenta de claude.ai, se descarga sola unos minutos después de iniciar sesión; con otra IA, copia su carpeta a ~/.claude/skills/${a.skill}. Vuelve a revisar.`);
    } else {
      a.skill_installed = null;
    }
    for (const extra of a.extra_folders ?? []) if (!(await exists(extra))) report.notices.push(`${a.name}: no existe la carpeta adicional ${extra}.`);
    if (!row.folder_exists && !isInsideFolder(a.folder, config.workspace_root)) report.notices.push(`${a.name}: no existe su carpeta de trabajo ${a.folder}; no trabajará hasta que la corrijas en el archivo del equipo.`);
    if (a.definition && !(await exists(a.definition.replace(/^~(?=\/|$)/, home)))) report.notices.push(`${a.name}: no existe su manual ${a.definition}; trabajará solo con su rol e instrucciones.`);
    report.agents.push(row);
  }
  // the office's base folder is created on its own at start
  for (const c of config.commands) if (!(await exists(c.folder)) && !isInsideFolder(c.folder, config.workspace_root)) report.notices.push(`Comando «${c.name}»: no existe la carpeta ${c.folder}.`);
  return report;
}

export function reportText(report) {
  const lines = [];
  const fallback = ENGINES[report.engine]?.binary;
  if (report.version !== null || report.notices.some((a) => a.includes('command'))) lines.push(`  ${report.engine_name ?? 'Claude Code'}: ${report.version ? `${report.version}${report.binary && report.binary !== fallback ? ` (en ${report.binary})` : ''}` : 'NO ENCONTRADO'}`);
  const withSkill = report.agents.filter((a) => a.skill);
  lines.push(`  Skills instaladas: ${withSkill.filter((a) => a.skill_at).length} de ${withSkill.length}`);
  for (const a of report.agents) {
    lines.push(`   - ${a.name.padEnd(18)} ${a.skill ? `${a.skill} ${a.skill_at ? (a.from_account ? 'OK (de tu cuenta)' : 'OK') : 'FALTA'}` : 'sin skill (usa sus instrucciones)'}${a.folder_exists ? '' : '  [su carpeta se creará]'}`);
  }
  if (report.session) {
    const connectors = report.session.servers.map((s) => `${s.name} (${s.status})`);
    if (report.session.billing) lines.push('', `  Cuenta: ${report.session.billing === 'none' ? 'tu plan de claude.ai (sin cobro por uso)' : `API key (${report.session.billing}), se cobra por uso`}`);
    lines.push('', `  Herramientas de una sesión de Claude Code: ${report.session.tools.filter((h) => !h.startsWith('mcp__')).join(', ')}`);
    lines.push(`  Conectores: ${connectors.length ? connectors.join(', ') : 'ninguno'}`);
    const found = Object.entries(report.found ?? {}).filter(([, v]) => v === true).map(([k]) => k);
    if (found.length) lines.push(`  Disponibles bajo demanda: ${found.join(', ')}`);
  }
  if (report.notices.length) lines.push('', '  Avisos:', ...report.notices.map((a) => `   - ${a}`));
  return lines.join('\n');
}
