#!/usr/bin/env node
// Arranque de Agent Workspace.
//   node servidor/index.mjs              → agentes con la IA del equipo (motor.tipo)
//   node servidor/index.mjs --simulado   → agentes de práctica (no gasta uso)
//
// Variables opcionales: PUERTO, DATOS (carpeta de estado), CONFIG (archivo
// de agentes), SIM_VELOCIDAD (rapidez del modo simulado).
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Agenda } from './agenda.mjs';
import { Almacen } from './almacen.mjs';
import { cargarConfig, rutaDelEquipo } from './config.mjs';
import { EditorEquipo } from './equipo.mjs';
import { cargarTema } from './temas.mjs';
import { Historial } from './historial.mjs';
import { crearServidorHttp } from './http.mjs';
import { crearMotor, nombreDelMotor } from './motores/catalogo.mjs';
import { exigirRequisitos } from './requisitos.mjs';
import { crearMotorSimulado } from './motores/simulado.mjs';
import { Orquestador } from './orquestador.mjs';
import { BuzonEnsayos } from './buzon.mjs';
import { puedeDelegar } from './prompts.mjs';
import { revisar, textoInforme } from './revision.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Guion del modo simulado del equipo (equipo/simulacion.json), si existe. */
async function leerGuion(ruta) {
  try {
    return JSON.parse(await readFile(ruta, 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') console.log(`  [simulación] No se pudo leer ${ruta}: ${e.message}. Se usa el reparto general.`);
    return null;
  }
}

export async function tokenDeAcceso(directorio) {
  const archivo = path.join(directorio, 'acceso.token');
  try {
    const t = (await readFile(archivo, 'utf8')).trim();
    if (/^[a-f0-9]{48}$/.test(t)) return { token: t, nuevo: false };
  } catch {}
  const t = randomBytes(24).toString('hex');
  await writeFile(archivo, `${t}\n`, { mode: 0o600 });
  return { token: t, nuevo: true };
}

/** Abre el enlace en el navegador (solo la primera vez y si hay alguien en la terminal). */
function abrirNavegador(enlace) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [enlace]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', enlace]] : ['xdg-open', [enlace]];
  try {
    spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  } catch {}
}

export async function iniciar({ argumentos = process.argv.slice(2), entorno = process.env } = {}) {
  const { ruta: rutaConfig, origen } = await rutaDelEquipo(RAIZ, entorno);
  // Sin equipo propio, la oficina arranca de práctica: no gasta uso hasta que armes tu equipo (o pidas --real).
  const sinEquipo = origen === 'equipo de ejemplo' && !argumentos.includes('--real');
  const simulado = argumentos.includes('--simulado') || entorno.MOTOR === 'simulado' || sinEquipo;
  const config = await cargarConfig(rutaConfig, { raizProyecto: RAIZ });
  config.archivo_equipo = rutaConfig;
  // El tema decide cómo se ve y cómo habla la oficina; nunca permisos ni proceso.
  config.tema = await cargarTema(path.join(RAIZ, 'temas'), config.oficina.tema);
  const puerto = Number(entorno.PUERTO ?? config.servidor.puerto);
  const host = config.servidor.host;
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
    throw new Error('Por seguridad, esta versión solo escucha en la máquina local (servidor.host = "127.0.0.1").');
  }

  const informe = await revisar(config, { conMotor: !simulado || argumentos.includes('--revisar'), conHerramientas: argumentos.includes('--revisar') && !simulado });
  if (argumentos.includes('--revisar')) {
    console.log(`\n  Revisión de ${config.oficina.nombre}\n\n${textoInforme(informe)}\n`);
    return { informe };
  }

  const datos = path.resolve(entorno.DATOS ?? path.join(RAIZ, 'datos'));
  await mkdir(datos, { recursive: true });
  if (config.carpeta_trabajo_base) await mkdir(config.carpeta_trabajo_base, { recursive: true });
  const almacen = new Almacen(datos);
  await almacen.cargar();
  const { token, nuevo: primeraVez } = await tokenDeAcceso(datos);

  const motor = simulado
    ? crearMotorSimulado({ velocidad: Number(entorno.SIM_VELOCIDAD ?? 1), puedeDelegar, carpetaBase: config.carpeta_trabajo_base, agentes: config.agentes, guion: await leerGuion(path.join(path.dirname(rutaConfig), 'simulacion.json')) })
    : crearMotor(config.motor, { raiz: RAIZ, datos });
  const historial = new Historial(datos);
  await historial.cargar();
  const orquestador = new Orquestador({ config, almacen, motor, historial });
  orquestador.recuperar();
  // Lo que lleva cerrado más de historial.archivar_dias pasa al archivo: al arrancar y cada 6 horas.
  const archivarViejas = () => orquestador.archivarViejas().then((n) => n && console.log(`  [historial] ${n} ${n === 1 ? 'petición archivada' : 'peticiones archivadas'}.`)).catch((e) => console.error('[historial]', e.message));
  await archivarViejas();
  // --limpiar-tablero: borra para siempre todo lo cerrado del tablero (las pruebas), sin archivarlo.
  if (argumentos.includes('--limpiar-tablero')) {
    const n = await orquestador.eliminarCerradas();
    console.log(`  [tablero] Limpio: ${n} ${n === 1 ? 'petición borrada' : 'peticiones borradas'}. Los archivos de los agentes siguen en su lugar.`);
  }
  setInterval(archivarViejas, 6 * 3600_000).unref();
  const agenda = new Agenda({ config, orquestador, directorio: datos });
  await agenda.cargar();
  agenda.iniciar();

  // Ensayos que llegan como archivos a datos/ensayos-pendientes/ (siempre en solo lectura).
  const buzon = new BuzonEnsayos({ datos, orquestador, alAviso: (texto) => console.log(`  [ensayos] ${texto}`) });
  await buzon.iniciar();

  // El editor de agentes escribe en equipo/equipo.json y lo aplica en vivo.
  const editor = new EditorEquipo({ raiz: RAIZ, ruta: rutaConfig, alGuardar: async (nueva) => {
    // Cambiar de tema también se aplica en vivo: la escena y las palabras cambian en todas las pantallas.
    nueva.tema = nueva.oficina.tema === config.tema?.id ? config.tema : await cargarTema(path.join(RAIZ, 'temas'), nueva.oficina.tema);
    for (const a of nueva.agentes) {
      const previo = config.agentes.find((x) => x.id === a.id);
      if (previo && previo.skill === a.skill) Object.assign(a, { skill_instalada: previo.skill_instalada, skill_dir: previo.skill_dir });
    }
    orquestador.aplicarEquipo(nueva);
  } });
  const servidor = crearServidorHttp({ orquestador, agenda, editor, token, raizWeb: path.join(RAIZ, 'web'), puerto, nombre: config.oficina.nombre, vigilar: [path.join(RAIZ, 'servidor'), rutaConfig, path.join(RAIZ, 'temas', config.oficina.tema)] });
  await new Promise((resolve, reject) => {
    servidor.once('error', (e) =>
      reject(e.code === 'EADDRINUSE' ? new Error(`El puerto ${puerto} ya está en uso. ¿La oficina ya está abierta en otra terminal? Si quieres otra, arráncala con PUERTO=${puerto + 1} npm start.`) : e),
    );
    servidor.listen(puerto, host, resolve);
  });

  const enlace = `http://127.0.0.1:${puerto}/?acceso=${token}`;
  console.log(`\n  ${config.oficina.nombre}${config.oficina.empresa ? ` · ${config.oficina.empresa}` : ''}`);
  console.log(`  Motor: ${simulado ? 'simulado (no usa IA)' : `${nombreDelMotor(config.motor)}${config.motor.binario && config.motor.tipo !== 'api' ? ` (${config.motor.binario})` : ''}`}`);
  console.log(`  ${config.agentes.length} agentes en ${config.areas.length} áreas, ${agenda.programaciones.size} tareas programadas`);
  console.log(`  Equipo: ${path.relative(RAIZ, rutaConfig)} (${origen}) · Tema: ${config.tema.nombre}`);
  if (origen === 'formato anterior') console.log('  Mueve config/agentes.json a equipo/equipo.json: así queda fuera de git y separado del código.');
  if (!simulado && informe.avisos.length) {
    console.log(`\n  Antes de trabajar con ${nombreDelMotor(config.motor)} hay ${informe.avisos.length} ${informe.avisos.length === 1 ? 'aviso' : 'avisos'}:`);
    for (const a of informe.avisos.slice(0, 8)) console.log(`   - ${a}`);
    console.log('  Detalle completo: node servidor/index.mjs --revisar');
  }
  if (sinEquipo) {
    console.log('\n  Arrancó en modo simulado porque todavía no tienes equipo: los agentes de ejemplo no usan IA.');
    console.log('  Cuando quieras el tuyo: «npm run configurar» elige contigo la IA, la instala si falta y arma tu equipo.');
  }
  console.log(`\n  Abre la oficina: ${enlace}\n`);
  if (primeraVez && process.stdout.isTTY && !entorno.NO_ABRIR) abrirNavegador(enlace);

  let cerrando = false;
  const cerrar = async () => {
    if (cerrando) return;
    cerrando = true;
    console.log('\n  Cerrando la oficina…');
    servidor.cerrarEventos();
    servidor.close();
    buzon.detener();
    await agenda.detener();
    await orquestador.detener();
    process.exit(0);
  };
  process.on('SIGINT', cerrar);
  process.on('SIGTERM', cerrar);

  return { servidor, orquestador, agenda, enlace, token, cerrar };
}

// La primera vez, con alguien frente a la terminal: ofrecer configurar antes de abrir.
async function ofrecerConfigurar(argumentos = process.argv.slice(2), entorno = process.env) {
  if (!process.stdin.isTTY || !process.stdout.isTTY || entorno.NO_ABRIR || entorno.MOTOR === 'simulado') return;
  if (argumentos.some((a) => ['--simulado', '--real', '--revisar'].includes(a))) return;
  const { origen } = await rutaDelEquipo(RAIZ, entorno);
  if (origen !== 'equipo de ejemplo') return;
  const { configurar, preguntasDeTerminal } = await import('../scripts/configurar.mjs');
  const { preguntar, cerrar } = preguntasDeTerminal(false);
  try {
    console.log('\n  Hola. Todavía no tienes tu equipo de agentes.');
    console.log('   1. Configurarlo ahora: elijo contigo la IA, la instalo si falta y armo tu equipo (unos minutos)');
    console.log('   2. Ver primero la oficina de práctica, sin usar IA');
    if ((await preguntar('Elige 1 o 2', '1')).trim() !== '2') {
      console.log('');
      await configurar({ preguntar, desdeInicio: true });
    }
  } finally {
    cerrar();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  exigirRequisitos();
  ofrecerConfigurar().then(() => iniciar()).catch((err) => {
    console.error(`\n  No se pudo arrancar la oficina:\n  ${err.message}\n`);
    process.exit(1);
  });
}
