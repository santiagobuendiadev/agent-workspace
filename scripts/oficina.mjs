#!/usr/bin/env node
// oficina: un solo comando para abrir, reiniciar y apagar la oficina, desde cualquier carpeta.
//
//   oficina              la abre (la arranca en segundo plano si hace falta) y abre el navegador
//   oficina reiniciar    reinicia sin cortar a nadie: espera a que terminen los que trabajan
//   oficina detener      la apaga (si alguien trabaja, espera; con --ya, la apaga igual)
//   oficina estado       si está abierta y quién trabaja
//   oficina registro     lo último que escribió la oficina
//   oficina simulado     la de práctica, sin usar IA
//   oficina configurar   elige la IA (la instala si falta) y arma o cambia tu equipo
//   oficina instalar     deja el comando «oficina» disponible en cualquier terminal
//   oficina actualizar   baja la versión nueva, corre las pruebas (si fallan, vuelve atrás) y reinicia
//   oficina desinstalar  quita el comando «oficina» (tu equipo y tus datos no se tocan)
import { spawn, spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, openSync, readFileSync } from 'node:fs';
import { appendFile, chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cargarConfig, rutaDelEquipo } from '../servidor/config.mjs';
import { exigirRequisitos } from '../servidor/requisitos.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATOS = path.resolve(process.env.DATOS ?? path.join(RAIZ, 'datos'));
const PID = path.join(DATOS, 'oficina.pid');
const REGISTRO = path.join(DATOS, 'oficina.log');
// Si este comando puso a descansar la oficina para reiniciarla, al volver la reanuda (y solo entonces).
const REANUDAR = path.join(DATOS, 'oficina.reanudar');
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const decir = (t = '') => console.log(t ? `  ${t}` : '');

async function puerto() {
  if (process.env.PUERTO) return Number(process.env.PUERTO);
  try {
    const { ruta } = await rutaDelEquipo(RAIZ, process.env);
    return (await cargarConfig(ruta, { raizProyecto: RAIZ })).servidor.puerto;
  } catch {
    return 4700;
  }
}
const token = () => {
  try {
    return readFileSync(path.join(DATOS, 'acceso.token'), 'utf8').trim();
  } catch {
    return null;
  }
};
const vivo = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** El proceso de la oficina: el del archivo .pid o, si la abriste a mano, el que escucha en el puerto. */
function pidDe(p) {
  const guardado = Number(existsSync(PID) ? readFileSync(PID, 'utf8') : NaN);
  if (guardado && vivo(guardado)) return guardado;
  const r = spawnSync('lsof', ['-ti', `tcp:${p}`, '-sTCP:LISTEN'], { encoding: 'utf8' });
  const pid = Number((r.stdout ?? '').trim().split('\n')[0]);
  return pid || null;
}

async function api(p, ruta, { metodo = 'GET', cuerpo } = {}) {
  const t = token();
  if (!t) return null;
  try {
    const r = await fetch(`http://127.0.0.1:${p}${ruta}`, {
      method: metodo,
      headers: { cookie: `aw_acceso=${t}`, ...(cuerpo ? { 'content-type': 'application/json', origin: `http://127.0.0.1:${p}` } : {}) },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
      signal: AbortSignal.timeout(3000),
    });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}
const abierta = async (p) => Boolean(await api(p, '/api/estado'));
const trabajando = (estado) => (estado?.tareas ?? []).filter((t) => t.estado === 'en_curso').map((t) => `${(estado.agentes ?? []).find((a) => a.id === t.agente)?.nombre ?? t.agente} (${t.folio})`);
const enlace = (p) => `http://127.0.0.1:${p}/?acceso=${token()}`;

function abrirNavegador(url) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  try {
    spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  } catch {}
}

async function arrancar(p, { simulado = false } = {}) {
  await mkdir(DATOS, { recursive: true });
  await appendFile(REGISTRO, `\n--- ${new Date().toLocaleString('es')} · arranque${simulado ? ' simulado' : ''}\n`);
  const salida = openSync(REGISTRO, 'a');
  const hijo = spawn(process.execPath, [path.join(RAIZ, 'servidor', 'index.mjs'), ...(simulado ? ['--simulado'] : [])], { cwd: RAIZ, detached: true, stdio: ['ignore', salida, salida], env: { ...process.env, NO_ABRIR: '1' } });
  hijo.unref();
  await writeFile(PID, String(hijo.pid));
  for (let i = 0; i < 60; i++) {
    await esperar(500);
    if (await abierta(p)) {
      if (existsSync(REANUDAR)) {
        await api(p, '/api/ordenes', { metodo: 'POST', cuerpo: { orden: 'reanudar', alcance: 'oficina' } });
        await rm(REANUDAR, { force: true });
      }
      return true;
    }
    if (!vivo(hijo.pid)) break;
  }
  await rm(PID, { force: true });
  decir('No arrancó. Lo último del registro:');
  console.log(ultimas(15));
  decir('Prueba «npm run doctor» para ver qué falta.');
  return false;
}

async function apagar(p, { ya = false } = {}) {
  const pid = pidDe(p);
  if (!pid) return true;
  if (!ya && !(await esperarQueTerminen(p))) return false;
  process.kill(pid, 'SIGTERM');
  for (let i = 0; i < 40 && vivo(pid); i++) await esperar(250);
  if (vivo(pid)) process.kill(pid, 'SIGKILL');
  await rm(PID, { force: true });
  return true;
}

/** Pide a la oficina que no empiece nada nuevo y espera a que los que trabajan terminen. */
async function esperarQueTerminen(p) {
  let estado = await api(p, '/api/estado');
  if (!trabajando(estado).length) return true;
  await api(p, '/api/ordenes', { metodo: 'POST', cuerpo: { orden: 'descansar', alcance: 'oficina' } });
  await writeFile(REANUDAR, String(Date.now()));
  decir(`Trabajando: ${trabajando(estado).join(', ')}.`);
  decir('Nadie empieza nada nuevo; espero a que terminen (Ctrl+C para dejarlo así).');
  while (trabajando(estado).length) {
    await esperar(10000);
    estado = await api(p, '/api/estado');
    if (!estado) return true;
  }
  decir('Terminaron.');
  return true;
}

function ultimas(n) {
  try {
    return readFileSync(REGISTRO, 'utf8').trimEnd().split('\n').slice(-n).join('\n');
  } catch {
    return '  (sin registro todavía)';
  }
}

/** Deja un comando «oficina» en una carpeta del PATH (o en ~/.local/bin y lo suma al PATH de zsh). */
async function instalar() {
  const enPath = (process.env.PATH ?? '').split(path.delimiter);
  const candidatas = [path.join(os.homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'];
  const escribible = (d) => {
    try {
      accessSync(d, constants.W_OK);
      return true;
    } catch {
      return false;
    }
  };
  let dir = candidatas.find((d) => enPath.includes(d) && escribible(d));
  let avisoPath = null;
  if (!dir) {
    dir = candidatas[0];
    await mkdir(dir, { recursive: true });
    const rc = path.join(os.homedir(), process.env.SHELL?.endsWith('bash') ? '.bashrc' : '.zshrc');
    const linea = 'export PATH="$HOME/.local/bin:$PATH"  # comando oficina (Agent Workspace)';
    const actual = await readFile(rc, 'utf8').catch(() => '');
    if (!actual.includes('.local/bin')) await appendFile(rc, `\n${linea}\n`);
    avisoPath = rc;
  }
  const destino = path.join(dir, 'oficina');
  const guion = `#!/bin/sh\n# Agent Workspace: ${RAIZ}\nNODE="$(command -v node || echo '${process.execPath}')"\nexec "$NODE" '${path.join(RAIZ, 'scripts', 'oficina.mjs')}' "$@"\n`;
  await writeFile(destino, guion);
  await chmod(destino, 0o755);
  decir(`Listo: el comando «oficina» quedó en ${destino}.`);
  if (avisoPath) decir(`Agregué ~/.local/bin al PATH en ${avisoPath}: abre una terminal nueva para usarlo.`);
  decir('Desde cualquier carpeta: «oficina» la abre, «oficina reiniciar» la reinicia sin cortar a nadie.');
}

/** Dónde quedó el comando «oficina» de esta copia (o null). */
function comandoInstalado(raiz = RAIZ) {
  for (const d of [path.join(os.homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin']) {
    const ruta = path.join(d, 'oficina');
    try {
      if (readFileSync(ruta, 'utf8').includes(`# Agent Workspace: ${raiz}`)) return ruta;
    } catch {}
  }
  return null;
}

async function desinstalar() {
  const ruta = comandoInstalado();
  if (!ruta) {
    decir('El comando «oficina» de esta copia no está instalado.');
    return 0;
  }
  if (await abierta(await puerto())) decir('La oficina sigue abierta: apágala con «oficina detener» antes de borrar la carpeta.');
  await rm(ruta);
  decir(`Listo: quité el comando «oficina» (${ruta}).`);
  decir(`Tu equipo y tus datos siguen en ${RAIZ} (equipo/, datos/ y espacios/). Para borrar todo, borra esa carpeta; guarda antes lo que quieras conservar.`);
  return 0;
}

/**
 * Baja la versión nueva del repositorio de donde se copió: solo si el código no tiene
 * cambios tuyos y avanza sin mezclar. Corre las pruebas; si fallan, vuelve a la versión
 * anterior. Tu equipo, tus datos y tus espacios no están en git y no se tocan.
 */
export async function actualizar({ raiz = RAIZ, correrPruebas = () => spawnSync(process.execPath, [path.join(raiz, 'scripts', 'pruebas.mjs')], { cwd: raiz, stdio: 'ignore' }).status === 0, alTerminar = null, hablar = decir } = {}) {
  const git = (...args) => spawnSync('git', ['-C', raiz, ...args], { encoding: 'utf8' });
  if (!existsSync(path.join(raiz, '.git'))) {
    hablar('Esta copia no está en git: descarga la versión nueva del repositorio y copia ahí tus carpetas equipo/ y datos/.');
    return 1;
  }
  if (git('--version').status !== 0) {
    hablar('No encontré git. Instálalo (en Mac: xcode-select --install) y vuelve a intentarlo.');
    return 1;
  }
  if (!git('remote').stdout.trim()) {
    hablar('Este repositorio no tiene de dónde actualizarse (no tiene remoto).');
    return 1;
  }
  const cambios = git('status', '--porcelain', '--untracked-files=no').stdout.trim();
  if (cambios) {
    hablar('Hay cambios tuyos en el código de la oficina; no actualizo para no pisarlos:');
    for (const l of cambios.split('\n').slice(0, 8)) hablar(`  ${l.trim()}`);
    hablar('Guárdalos con «git stash» (o descártalos) y vuelve a correr «oficina actualizar».');
    return 1;
  }
  const antes = git('rev-parse', 'HEAD').stdout.trim();
  hablar('Buscando la versión nueva…');
  const bajada = git('pull', '--ff-only', '--quiet');
  if (bajada.status !== 0) {
    hablar(`No se pudo bajar: ${(bajada.stderr || bajada.stdout).trim().split('\n').slice(-2).join(' ')}`);
    return 1;
  }
  const despues = git('rev-parse', 'HEAD').stdout.trim();
  if (despues === antes) {
    hablar('Ya tienes la última versión.');
    return 0;
  }
  const novedades = git('log', '--format=%s', `${antes}..${despues}`).stdout.trim().split('\n').filter(Boolean);
  hablar(`Llegaron ${novedades.length} ${novedades.length === 1 ? 'cambio' : 'cambios'}:`);
  for (const n of novedades.slice(0, 10)) hablar(`  - ${n}`);
  hablar('Corriendo las pruebas con la versión nueva…');
  if (!correrPruebas()) {
    git('reset', '--hard', '--quiet', antes);
    hablar('Las pruebas fallaron con la versión nueva: volví a la que tenías. Tu oficina sigue igual. Avisa del error en el repositorio.');
    return 1;
  }
  let version = '';
  try {
    version = JSON.parse(readFileSync(path.join(raiz, 'package.json'), 'utf8')).version;
  } catch {}
  hablar(`Actualizada${version ? ` a la versión ${version}` : ''}. Lo nuevo está en CHANGELOG.md.`);
  return alTerminar ? alTerminar() : 0;
}

async function principal([orden = 'abrir', ...resto]) {
  const p = await puerto();
  const ya = resto.includes('--ya');
  decir();
  switch (orden) {
    case 'abrir':
    case 'simulado': {
      if (await abierta(p)) decir('La oficina ya está abierta.');
      else {
        decir(orden === 'simulado' ? 'Abriendo la oficina de práctica…' : 'Abriendo la oficina…');
        if (!(await arrancar(p, { simulado: orden === 'simulado' }))) return 1;
      }
      decir(`Enlace: ${enlace(p)}`);
      abrirNavegador(enlace(p));
      if (orden === 'abrir' && (await rutaDelEquipo(RAIZ, process.env).catch(() => ({}))).origen === 'equipo de ejemplo') decir('Es la oficina de práctica: para la tuya, corre «oficina configurar».');
      break;
    }
    case 'configurar': {
      const { configurar, preguntasDeTerminal } = await import('./configurar.mjs');
      const automatico = !process.stdin.isTTY;
      const { preguntar, cerrar } = preguntasDeTerminal(automatico);
      try {
        await configurar({ preguntar, automatico });
      } finally {
        cerrar();
      }
      break;
    }
    case 'reiniciar': {
      if (!(await abierta(p))) decir('No estaba abierta; la abro.');
      else {
        decir('Reiniciando…');
        if (!(await apagar(p, { ya }))) return 1;
      }
      if (!(await arrancar(p))) return 1;
      decir(`Lista, con los últimos cambios. Recarga la página o abre: ${enlace(p)}`);
      break;
    }
    case 'detener':
    case 'apagar': {
      if (!(await abierta(p)) && !pidDe(p)) {
        decir('No estaba abierta.');
        break;
      }
      if (!(await apagar(p, { ya }))) return 1;
      decir('La oficina quedó apagada. Lo que estaba en la fila sigue ahí para la próxima vez.');
      break;
    }
    case 'estado': {
      const e = await api(p, '/api/estado');
      if (!e) {
        decir('Apagada. Ábrela con «oficina».');
        break;
      }
      const t = trabajando(e);
      decir(`Abierta en ${enlace(p)}`);
      decir(t.length ? `Trabajando: ${t.join(', ')}.` : 'Nadie trabaja ahora.');
      if (e.reinicio) decir('Hay cambios sin aplicar: «oficina reiniciar».');
      break;
    }
    case 'registro':
      console.log(ultimas(40));
      break;
    case 'enlace':
      decir(token() ? enlace(p) : 'Todavía no hay enlace: abre la oficina una vez con «oficina».');
      break;
    case 'instalar':
      await instalar();
      break;
    case 'desinstalar':
      return desinstalar();
    case 'actualizar': {
      const r = await actualizar({
        alTerminar: async () => {
          if (!(await abierta(p))) {
            decir('Ábrela con «oficina».');
            return 0;
          }
          decir('Reiniciando para usar la versión nueva (espera a que terminen los que trabajan)…');
          if (!(await apagar(p, { ya }))) return 1;
          if (!(await arrancar(p))) return 1;
          decir(`Lista. Recarga la página o abre: ${enlace(p)}`);
          return 0;
        },
      });
      if (r) return r;
      break;
    }
    default:
      decir('Uso: oficina [abrir | configurar | reiniciar | detener | estado | registro | enlace | simulado | actualizar | instalar | desinstalar]');
      decir('     reiniciar y detener esperan a que terminen los agentes; con --ya no esperan.');
      return 1;
  }
  decir();
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  exigirRequisitos();
  principal(process.argv.slice(2)).then((c) => (process.exitCode = c), (e) => {
    console.error(`\n  ${e.message}\n`);
    process.exitCode = 1;
  });
}
