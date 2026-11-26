#!/usr/bin/env node
// npm run init: arma tu equipo en equipo/equipo.json a partir de una plantilla.
//
//   npm run init                         preguntas en la terminal
//   npm run init -- --equipo software --proyecto ~/codigo/app --nombre "Mi estudio" --persona Ana --si
//   npm run init -- --motor codex        con otra IA (claude-code, codex, gemini, antigravity o api)
//   npm run init -- --motor api --proveedor ollama --modelo llama3.2
//
// No pisa un equipo que ya existe salvo con --de-nuevo (y entonces guarda una copia).
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { expandirRuta, normalizarConfig } from '../servidor/config.mjs';
import { PLANTILLAS } from '../servidor/equipo.mjs';
import { exigirRequisitos } from '../servidor/requisitos.mjs';
import { PROVEEDORES } from '../servidor/motores/api.mjs';
import { detectarMotores, MOTORES, textoDeteccion } from '../servidor/motores/catalogo.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const P = (id) => [...PLANTILLAS[id].herramientas];
const GIT_LECTURA = (ruta) => ['log', 'diff', 'status', 'show'].map((s) => `Bash(git -C ${ruta} ${s}:*)`);
const ASISTENTE = { id: 'asistente', nombre: 'Asistente', rol: 'Tareas programadas sin IA', area: 'operaciones', tipo: 'automata', descripcion: 'Corre los recordatorios, revisiones de webs y comandos del catálogo. No usa IA.' };
const COORDINA = { id: 'coordinacion', nombre: 'Ana', rol: 'Coordinadora', area: 'direccion', coordinador: true, delega_a: '*', modelo: 'sonnet', descripcion: 'Recibe las peticiones y las reparte con los menos pasos posibles.', instrucciones: 'Si basta una persona del equipo, encárgaselo directo. Reparte entre varias solo cuando haga falta, y al consolidar sé breve.' };

export const TIPOS = {
  minimo: { nombre: 'Mínimo', descripcion: 'Una coordinadora y un asistente que investiga y redacta. Para probar.' },
  contenido: { nombre: 'Contenido', descripcion: 'Coordinadora, investigador, redactora y revisor. Para textos, resúmenes e investigación.' },
  software: { nombre: 'Software', descripcion: 'Coordinadora, desarrolladora, revisor y probador que intenta romper tu proyecto. Necesita la carpeta del proyecto.' },
};

/** El equipo de cada tipo, listo para escribir. */
export async function equipoDe(tipo, { nombre = 'Mi oficina', persona = '', proyecto = null } = {}) {
  const base = JSON.parse(await readFile(path.join(RAIZ, 'config', 'equipo-ejemplo.json'), 'utf8'));
  const c = { ...base, oficina: { ...base.oficina, nombre, persona } };
  if (tipo === 'contenido') return c;
  if (tipo === 'minimo') {
    c.areas = base.areas;
    c.agentes = [
      COORDINA,
      { id: 'ayudante', nombre: 'Bruno', rol: 'Asistente', area: 'contenido', descripcion: 'Investiga en la web y redacta lo que le pidan.', herramientas: P('web') },
      ASISTENTE,
    ];
    c.oficina.ejemplos = ['Resume las notas de la reunión', 'Busca tres ideas para un post', 'Escribe un correo de seguimiento'];
    return c;
  }
  if (tipo === 'software') {
    if (!proyecto) throw new Error('El equipo de software necesita la carpeta de tu proyecto (--proyecto).');
    const ruta = expandirRuta(proyecto);
    const corta = ruta.startsWith(os.homedir()) ? `~${ruta.slice(os.homedir().length)}` : ruta;
    c.raices_permitidas = [corta];
    c.areas = [
      { id: 'direccion', nombre: 'Coordinación', color: '#5B6CFF', tipo: 'direccion' },
      { id: 'desarrollo', nombre: 'Desarrollo', color: '#2BA36B', tipo: 'departamento' },
      { id: 'operaciones', nombre: 'Operaciones', color: '#7A869A', tipo: 'operaciones' },
    ];
    c.agentes = [
      COORDINA,
      { id: 'desarrollo', nombre: 'Carla', rol: 'Desarrolladora', area: 'desarrollo', carpeta: corta, descripcion: 'Hace cambios en el código del proyecto y explica qué tocó.', herramientas: [...P('escritura'), ...GIT_LECTURA(ruta)], instrucciones: 'Antes de cambiar algo, lee el código cercano y sigue su estilo. No hagas commit ni push: deja los cambios en la carpeta y explica cada uno.' },
      { id: 'revision', nombre: 'Diego', rol: 'Revisor de código', area: 'desarrollo', carpeta: corta, descripcion: 'Revisa cambios y código: errores, riesgos y claridad. Solo lee.', herramientas: [...P('lectura'), ...GIT_LECTURA(ruta)] },
      { id: 'pruebas', nombre: 'Elena', rol: 'Probadora adversarial', area: 'desarrollo', carpeta: corta, descripcion: 'Intenta romper el proyecto: casos raros, entradas malas, permisos. Solo informa.', herramientas: [...P('lectura'), ...GIT_LECTURA(ruta)], instrucciones: 'Busca dónde se rompe, dónde miente y dónde deja hacer lo que no debería. Cada hallazgo con cómo reproducirlo. No cambias archivos.' },
      ASISTENTE,
    ];
    c.oficina.ejemplos = ['Revisa los cambios sin commit', 'Busca casos que rompan el login', 'Explica cómo está organizado el código'];
    c.comandos = [{ id: 'cambios', nombre: 'Cambios sin guardar', descripcion: 'git status del proyecto.', comando: ['git', 'status', '--short', '--branch'], carpeta: corta, tiempo_max_seg: 30 }];
    return c;
  }
  throw new Error(`Tipo de equipo desconocido: ${tipo}. Usa ${Object.keys(TIPOS).join(', ')}.`);
}

/** El bloque motor del equipo para la IA elegida. */
export function motorDe(base = {}, { motor = 'claude-code', proveedor = null, modelo = null } = {}) {
  if (!MOTORES[motor]) throw new Error(`IA desconocida: ${motor}. Usa ${Object.keys(MOTORES).join(', ')}.`);
  if (motor === 'claude-code') return { ...base, tipo: 'claude-code' };
  const { binario, modo_permisos, max_turnos, ...resto } = base;
  if (motor === 'api') {
    if (!PROVEEDORES[proveedor]) throw new Error(`Con la API, elige el proveedor (--proveedor ${Object.keys(PROVEEDORES).join('|')}).`);
    if (!modelo) throw new Error('Con la API, escribe el modelo (--modelo), por ejemplo llama3.2 en Ollama o gpt-5.1 en OpenAI.');
    return { tipo: 'api', proveedor, modelo, tiempo_max_min: resto.tiempo_max_min ?? 30 };
  }
  return { ...resto, tipo: motor, binario: MOTORES[motor].binario, ...(modelo ? { modelo } : {}) };
}

/** Valida y escribe equipo/equipo.json. Devuelve la ruta escrita. */
export async function crearEquipo({ raiz = RAIZ, tipo, nombre, persona, proyecto, deNuevo = false, motor = 'claude-code', proveedor = null, modelo = null }) {
  const destino = path.join(raiz, 'equipo', 'equipo.json');
  const existe = await stat(destino).then(() => true, () => false);
  if (existe && !deNuevo) throw new Error('Ya tienes un equipo en equipo/equipo.json. Cámbialo desde la oficina (Configuración → Equipo) o empieza de cero con «npm run init -- --de-nuevo».');
  if (proyecto && !(await stat(expandirRuta(proyecto)).then((s) => s.isDirectory(), () => false))) throw new Error(`No existe la carpeta ${proyecto}.`);
  const equipo = await equipoDe(tipo, { nombre, persona, proyecto });
  equipo.motor = motorDe(equipo.motor, { motor, proveedor, modelo });
  normalizarConfig(structuredClone(equipo), { raizProyecto: raiz, baseRelativa: path.dirname(destino) });
  await mkdir(path.join(raiz, 'equipo', 'versiones'), { recursive: true });
  if (existe) await copyFile(destino, path.join(raiz, 'equipo', 'versiones', `equipo-antes-de-init-${Date.now()}.json`));
  await writeFile(destino, `${JSON.stringify(equipo, null, 2)}\n`);
  return destino;
}

// Qué IA usa la oficina: se muestran las que hay en este computador y se propone
// la primera instalada. Con --motor no se pregunta.
async function elegirMotor(args, preguntar) {
  const dada = opcion(args, 'motor');
  if (dada) return { motor: dada, proveedor: opcion(args, 'proveedor') ?? null, modelo: opcion(args, 'modelo') ?? null };
  const lista = await detectarMotores();
  console.log('\n  IA en este computador (✓ instalada, · no está):');
  console.log(textoDeteccion(lista).join('\n'));
  const tipos = lista.map((m) => m.tipo);
  const sugerida = lista.find((m) => m.instalado && m.tipo !== 'api') ?? lista.find((m) => m.instalado) ?? lista[0];
  console.log('\n  ¿Con cuál trabaja la oficina? (una para todos los agentes; la cambias luego en equipo/equipo.json)');
  lista.forEach((m, i) => console.log(`   ${i + 1}. ${m.nombre}${m.instalado ? '' : ' (no está instalada)'}`));
  const r = await preguntar(`Elige de 1 a ${lista.length}`, String(tipos.indexOf(sugerida.tipo) + 1));
  const motor = tipos[Number(r) - 1] ?? (MOTORES[r] ? r : sugerida.tipo);
  const elegida = lista.find((m) => m.tipo === motor);
  if (motor !== 'api') {
    if (!elegida.instalado) console.log(`\n  ${elegida.nombre} no está instalado. Instálalo con: ${elegida.instalar}\n  ${elegida.entrar}`);
    return { motor };
  }
  const hallada = elegida.apis[0];
  const proveedores = Object.keys(PROVEEDORES);
  const proveedor = opcion(args, 'proveedor') ?? (await preguntar(`Proveedor (${proveedores.join(', ')})`, hallada?.proveedor ?? 'ollama'));
  const modelo = opcion(args, 'modelo') ?? (await preguntar('Modelo', hallada?.proveedor === proveedor ? hallada.modelos[0] ?? '' : ''));
  const p = PROVEEDORES[proveedor];
  if (p?.clave_env && !process.env[p.clave_env]) console.log(`\n  Antes de abrir la oficina, define la llave en tu terminal: export ${p.clave_env}=…  (no la escribas en el archivo del equipo)`);
  return { motor, proveedor, modelo };
}

function opcion(args, nombre) {
  const i = args.indexOf(`--${nombre}`);
  return i >= 0 ? args[i + 1] : undefined;
}

async function principal(args = process.argv.slice(2)) {
  const sinPreguntas = args.includes('--si') || !process.stdin.isTTY;
  const rl = sinPreguntas ? null : createInterface({ input: process.stdin, output: process.stdout });
  const preguntar = async (texto, porDefecto = '') => (rl ? (await rl.question(`  ${texto}${porDefecto ? ` [${porDefecto}]` : ''}: `)).trim() || porDefecto : porDefecto);
  try {
    console.log('\n  Armemos tu oficina. Enter acepta lo que va entre corchetes.\n');
    const nombre = opcion(args, 'nombre') ?? (await preguntar('Nombre de la oficina', 'Mi oficina'));
    const persona = opcion(args, 'persona') ?? (await preguntar('Tu nombre (así te llamarán los agentes)'));
    let tipo = opcion(args, 'equipo');
    if (!tipo) {
      console.log('\n  Tipos de equipo:');
      Object.entries(TIPOS).forEach(([id, t], i) => console.log(`   ${i + 1}. ${t.nombre}: ${t.descripcion}`));
      const r = await preguntar('Elige 1, 2 o 3', '2');
      tipo = Object.keys(TIPOS)[Number(r) - 1] ?? (TIPOS[r] ? r : 'contenido');
    }
    const proyecto = tipo === 'software' ? (opcion(args, 'proyecto') ?? (await preguntar('Carpeta de tu proyecto (por ejemplo ~/codigo/mi-app)'))) : null;
    const eleccion = await elegirMotor(args, preguntar);
    const ruta = await crearEquipo({ tipo, nombre, persona, proyecto, deNuevo: args.includes('--de-nuevo'), ...eleccion });
    const info = MOTORES[eleccion.motor];
    console.log(`\n  Listo: ${path.relative(RAIZ, ruta)} (equipo ${TIPOS[tipo].nombre.toLowerCase()}, con ${info.nombre}).`);
    console.log('  Siguiente:');
    console.log(`   1. npm run doctor   revisa que ${eleccion.motor === 'api' ? 'la API responda' : `${info.nombre} esté instalado`} y las carpetas estén bien`);
    console.log('   2. npm start        abre la oficina con tus agentes');
    console.log('   Para practicar sin gastar uso: npm run simulado\n');
  } finally {
    rl?.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  exigirRequisitos();
  principal().catch((e) => {
    console.error(`\n  No se pudo crear el equipo: ${e.message}\n`);
    process.exit(1);
  });
}
