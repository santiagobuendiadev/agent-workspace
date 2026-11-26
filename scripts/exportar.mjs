#!/usr/bin/env node
// npm run exportar -- <carpeta>: arma una copia pública y limpia del proyecto.
//
// Copia solo lo que es del proyecto (nunca equipo/, datos/ ni espacios/), busca
// secretos y datos privados (tokens, llaves, rutas de tu computador y los nombres
// de tu equipo), corre las pruebas en la copia y, si todo está bien, hace el
// primer commit. No sube nada: eso lo haces tú cuando la revises.
import { spawnSync } from 'node:child_process';
import { copyFile, cp, mkdir, readdir, readFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PUBLICO = ['servidor', 'web', 'temas', 'scripts', 'docs', 'pruebas', 'config/equipo-ejemplo.json', 'README.md', 'README.en.md', 'LICENSE', 'SECURITY.md', 'CONTRIBUTING.md', 'CHANGELOG.md', 'package.json', '.gitignore'];
const NUNCA = /(^|\/)(equipo|datos|espacios|node_modules|_to_delete|\.git)(\/|$)|\.DS_Store$|\.log$/;
const TEXTO = /\.(mjs|js|json|md|html|css|svg|yml|yaml|txt)$|^(LICENSE|\.gitignore)$/;

// Lo que nunca debe salir, esté donde esté.
const PATRONES = [
  [/sk-ant-[a-z0-9]{3,}-[\w-]{10,}/i, 'un token de Anthropic'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'una llave privada'],
  [/\b(ghp|gho|github_pat)_[A-Za-z0-9_]{20,}/, 'un token de GitHub'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'una llave de AWS'],
  [/\/(Users|home)\/(?!ana\b|alice\b|usuario\b)[a-z][\w.-]+\//, 'una ruta de un computador'],
];

/** Palabras privadas: nombres de tu equipo y tu oficina, y lo que pongas en equipo/privado.txt. */
export async function palabrasPrivadas(raiz = RAIZ) {
  const palabras = new Set();
  const equipo = await readFile(path.join(raiz, 'equipo', 'equipo.json'), 'utf8').then(JSON.parse, () => null);
  if (equipo) {
    for (const a of equipo.agentes ?? []) if (a.nombre && a.nombre.length > 3) palabras.add(a.nombre);
    for (const k of ['nombre', 'empresa', 'persona']) {
      const v = equipo.oficina?.[k];
      if (v && v.length > 3 && v !== 'Agent Workspace') palabras.add(v);
    }
  }
  const extra = await readFile(path.join(raiz, 'equipo', 'privado.txt'), 'utf8').catch(() => '');
  for (const l of extra.split('\n').map((x) => x.trim())) if (l && !l.startsWith('#')) palabras.add(l);
  return [...palabras];
}

async function* recorrer(dir, base = dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const ruta = path.join(dir, e.name);
    const rel = path.relative(base, ruta).split(path.sep).join('/');
    if (NUNCA.test(rel)) continue;
    if (e.isDirectory()) yield* recorrer(ruta, base);
    else yield rel;
  }
}

/** Busca en la copia lo que no debería estar. Devuelve [{ archivo, linea, que }]. */
export async function revisarCopia(destino, palabras = []) {
  const hallazgos = [];
  const exp = palabras.map((p) => [new RegExp(`(^|[^\\p{L}])${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\p{L}]|$)`, 'iu'), `«${p}» (de tu equipo)`]);
  for await (const rel of recorrer(destino)) {
    if (/(^|\/)(equipo|datos|espacios)\//.test(rel)) hallazgos.push({ archivo: rel, linea: 0, que: 'una carpeta privada' });
    if (!TEXTO.test(path.basename(rel)) && !TEXTO.test(rel)) continue;
    const lineas = (await readFile(path.join(destino, rel), 'utf8')).split('\n');
    lineas.forEach((l, i) => {
      // La autoría es pública a propósito: la línea de copyright de LICENSE y el autor de package.json.
      const autoria = (rel === 'LICENSE' && /^Copyright \(c\)/.test(l)) || (rel === 'package.json' && /^\s*"author":/.test(l));
      for (const [re, que] of [...PATRONES, ...(autoria ? [] : exp)]) if (re.test(l)) hallazgos.push({ archivo: rel, linea: i + 1, que });
    });
  }
  return hallazgos;
}

/** «Nombre <correo>» → { nombre, correo }, para firmar el commit de la copia pública. */
export function leerAutor(texto) {
  const m = /^\s*([^<>]+?)\s*<([^<>\s@]+@[^<>\s@]+\.[^<>\s@]+)>\s*$/.exec(String(texto ?? ''));
  if (!m) throw new Error('El autor va así: --autor "Tu Nombre <correo@ejemplo.com>"');
  return { nombre: m[1], correo: m[2] };
}

export async function exportar(destino, { raiz = RAIZ, conPruebas = true, conGit = true, autor = null, registrar = console.log } = {}) {
  destino = path.resolve(destino.replace(/^~(?=\/|$)/, os.homedir()));
  if (path.relative(raiz, destino) === '' || !path.relative(raiz, destino).startsWith('..')) throw new Error('La copia debe ir fuera de la carpeta del proyecto.');
  const existentes = await readdir(destino).catch(() => null);
  if (existentes?.length) throw new Error(`${destino} ya tiene archivos. Elige una carpeta nueva o vacía.`);
  await mkdir(destino, { recursive: true });
  for (const p of PUBLICO) {
    const origen = path.join(raiz, p);
    if (!(await stat(origen).catch(() => null))) continue;
    await cp(origen, path.join(destino, p), { recursive: true, filter: (o) => !NUNCA.test(path.relative(raiz, o).split(path.sep).join('/')) });
  }
  // Las pruebas automáticas de GitHub: la plantilla vive en scripts/ci/ y se instala en la copia.
  if (await stat(path.join(raiz, 'scripts', 'ci', 'pruebas.yml')).catch(() => null)) {
    await mkdir(path.join(destino, '.github', 'workflows'), { recursive: true });
    await copyFile(path.join(raiz, 'scripts', 'ci', 'pruebas.yml'), path.join(destino, '.github', 'workflows', 'pruebas.yml'));
  }
  registrar(`  Copia en ${destino}`);

  const hallazgos = await revisarCopia(destino, await palabrasPrivadas(raiz));
  if (hallazgos.length) {
    const e = new Error(`Encontré ${hallazgos.length} ${hallazgos.length === 1 ? 'cosa que no debe publicarse' : 'cosas que no deben publicarse'}:\n${hallazgos.slice(0, 30).map((h) => `   - ${h.archivo}${h.linea ? `:${h.linea}` : ''}: ${h.que}`).join('\n')}\n  Arréglalas en el proyecto y vuelve a exportar a una carpeta nueva.`);
    e.hallazgos = hallazgos;
    throw e;
  }
  registrar('  Revisión: sin secretos, rutas personales ni nombres de tu equipo.');

  if (conPruebas) {
    const r = spawnSync(process.execPath, ['scripts/pruebas.mjs'], { cwd: destino, encoding: 'utf8' });
    const resumen = /# pass (\d+)[\s\S]*# fail (\d+)/.exec(r.stdout ?? '');
    if (r.status !== 0) throw new Error(`Las pruebas fallan en la copia:\n${(r.stdout ?? '').split('\n').filter((l) => /^not ok/.test(l)).join('\n')}`);
    registrar(`  Pruebas en la copia: ${resumen?.[1] ?? '?'} pasan.`);
  }

  if (conGit) {
    const git = (...a) => spawnSync('git', a, { cwd: destino, encoding: 'utf8' });
    if (git('--version').status !== 0) registrar('  Git no está instalado: la copia quedó lista, sin commit.');
    else {
      git('init', '-b', 'main');
      // La copia pública firma con la cuenta donde se publica, no con la identidad global de git
      // (que puede ser la del trabajo): queda guardado solo en esta copia.
      if (autor) {
        git('config', 'user.name', autor.nombre);
        git('config', 'user.email', autor.correo);
      }
      git('add', '-A');
      const version = JSON.parse(await readFile(path.join(destino, 'package.json'), 'utf8')).version;
      const c = git('commit', '-m', `Agent Workspace ${version}`);
      const firma = git('log', '-1', '--format=%an <%ae>').stdout.trim();
      registrar(c.status === 0 ? `  Primer commit hecho en la rama main, a nombre de ${firma}.` : `  No se pudo hacer el commit (${(c.stderr || c.stdout).trim().split('\n')[0]}). Vuelve a exportar con --autor "Tu Nombre <correo>".`);
      if (c.status === 0 && !autor) registrar('  Ese nombre y correo quedan públicos en el historial. Si no son los de la cuenta donde publicas, exporta de nuevo con --autor "Tu Nombre <correo>".');
    }
  }
  return destino;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const iAutor = args.indexOf('--autor');
  const destino = args.find((a, i) => !a.startsWith('--') && i !== iAutor + 1);
  if (!destino) {
    console.log('\n  Uso: npm run exportar -- <carpeta nueva> [--autor "Tu Nombre <correo>"]   (por ejemplo ~/agent-workspace-publico)\n');
    process.exit(1);
  }
  let autor = null;
  try {
    autor = iAutor >= 0 ? leerAutor(args[iAutor + 1]) : null;
  } catch (e) {
    console.error(`\n  ${e.message}\n`);
    process.exit(1);
  }
  console.log('');
  exportar(destino, { conPruebas: !args.includes('--sin-pruebas'), conGit: !args.includes('--sin-git'), autor })
    .then((d) => {
      console.log(`\n  Listo. Revisa ${d} y, cuando quieras publicarla, entra con la cuenta donde la publicas y:`);
      console.log(`   - Con GitHub Desktop: File → Add local repository → ${d} → Publish repository (desmarca «Keep this code private»).`);
      console.log(`   - Con la terminal: cd ${d} && gh repo create agent-workspace --public --source=. --remote=origin --push\n`);
    })
    .catch((e) => {
      console.error(`\n  No se exportó: ${e.message}\n`);
      process.exit(1);
    });
}
