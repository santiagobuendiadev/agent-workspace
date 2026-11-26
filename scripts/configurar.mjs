#!/usr/bin/env node
// npm run configurar: deja la oficina lista en un solo paso, preguntando lo mínimo.
//
//   1. Busca qué IA hay en este computador y te deja elegir una para la oficina.
//   2. Si no está instalada, la instala (con tu permiso, mostrando el comando).
//   3. Si no has entrado con tu cuenta, abre su inicio de sesión.
//   4. Arma tu equipo (o, si ya lo tienes, solo le cambia la IA, con copia).
//   5. Deja el comando «oficina» en tu terminal, revisa todo y abre la oficina.
//
// Nunca pide ni guarda llaves: si una IA necesita una, dice dónde sacarla y cómo
// definirla en tu terminal. Todo lo que instala o abre, lo pregunta antes.
import { spawn } from 'node:child_process';
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { PROVEEDORES } from '../servidor/motores/api.mjs';
import { detectarMotores, MOTORES, textoDeteccion } from '../servidor/motores/catalogo.mjs';
import { exigirRequisitos } from '../servidor/requisitos.mjs';
import { diagnosticar } from './doctor.mjs';
import { crearEquipo, motorDe, TIPOS } from './init.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODELO_LOCAL = 'llama3.2';

/** Corre un comando a la vista (instalar, entrar): la persona ve y contesta lo que pida. */
export function correrALaVista([binario, ...args], { env = process.env } = {}) {
  return new Promise((resolve) => {
    let hijo;
    try {
      hijo = spawn(binario, args, { stdio: 'inherit', env });
    } catch {
      return resolve(false);
    }
    // Ctrl+C cierra el programa que se abrió (por ejemplo agy), no este asistente.
    const ignorar = () => {};
    process.on('SIGINT', ignorar);
    const fin = (ok) => {
      process.off('SIGINT', ignorar);
      resolve(ok);
    };
    hijo.on('error', () => fin(false));
    hijo.on('close', (codigo, senal) => fin(codigo === 0 || senal === 'SIGINT'));
  });
}

const existe = (r) => stat(r).then(() => true, () => false);
const textoComando = (cmd) => (cmd[0] === 'bash' && cmd[1] === '-c' ? cmd[2] : cmd.join(' '));

/**
 * El asistente. Todo lo que toca el mundo llega como función, para poder probarlo:
 * preguntar(texto, porDefecto), correr(comando), detectar(), decir(línea).
 */
export async function configurar({ raiz = RAIZ, preguntar, correr = correrALaVista, detectar = detectarMotores, decir = (t = '') => console.log(t ? `  ${t}` : ''), entorno = process.env, diagnostico = diagnosticar, desdeInicio = false, automatico = false } = {}) {
  // Sin nadie que conteste (--si o sin terminal) no se instala ni se abre nada: solo se dice cómo.
  const si = async (texto, porDefecto = true) => {
    if (automatico) {
      decir(`${texto} → no, sin preguntar no instalo ni abro nada.`);
      return false;
    }
    const r = (await preguntar(`${texto} (${porDefecto ? 'S/n' : 's/N'})`, '')).trim().toLowerCase();
    return r === '' ? porDefecto : /^(s|si|sí|y|yes)$/.test(r);
  };
  const rutaEquipo = path.join(raiz, 'equipo', 'equipo.json');
  const equipoActual = (await existe(rutaEquipo)) ? JSON.parse(await readFile(rutaEquipo, 'utf8')) : null;
  const resultado = { motor: null, instalada: false, cuenta: null, equipo: null, cambios: [] };

  // 1. Qué IA hay y cuál usar.
  decir('Paso 1 de 4 · La IA de tu oficina');
  decir('Busco qué IA tienes en este computador…');
  let lista = await detectar({ entorno });
  decir();
  for (const l of textoDeteccion(lista, equipoActual?.motor?.tipo ?? null)) decir(l.trim());
  const tipos = lista.map((m) => m.tipo);
  const sugerida = equipoActual?.motor?.tipo ?? (lista.find((m) => m.instalado && m.tipo !== 'api') ?? lista.find((m) => m.instalado))?.tipo ?? 'claude-code';
  decir();
  decir('¿Con cuál trabaja la oficina? Una para todos los agentes; la cambias cuando quieras corriendo esto otra vez.');
  lista.forEach((m, i) => decir(`  ${i + 1}. ${m.nombre}${m.tipo === 'claude-code' ? ' (la que más permite y mejor cuida los permisos)' : ' [en prueba]'}${m.instalado ? '' : m.tipo === 'api' ? ' · Ollama, LM Studio o un servicio con llave' : ' · hay que instalarla'}`));
  // Antes de seguir con otra IA se dice qué cambia en los permisos y que está en prueba.
  let tipo = sugerida;
  for (let intento = 0; intento < 3; intento++) {
    const r = (await preguntar(`Elige de 1 a ${lista.length}`, String(tipos.indexOf(sugerida) + 1))).trim();
    tipo = tipos[Number(r) - 1] ?? (MOTORES[r] ? r : sugerida);
    const elegida = MOTORES[tipo];
    if (!elegida.permisos) break;
    decir();
    decir(`Antes de seguir con ${elegida.nombre}:`);
    decir(`- ${elegida.permisos}`);
    if (elegida.enPrueba) decir('- Está en prueba en esta oficina: haz un ensayo antes de encargarle trabajo real.');
    if (automatico || (await si(`¿Sigues con ${elegida.nombre}?`))) break;
    decir('Elige otra:');
  }
  const info = MOTORES[tipo];
  resultado.motor = tipo;
  const fila = () => lista.find((m) => m.tipo === tipo);
  let eleccion = { motor: tipo };

  // 2 y 3. Instalarla y entrar.
  decir();
  decir(`Paso 2 de 4 · ${info.nombre}: instalar y entrar`);
  if (tipo === 'api') {
    eleccion = await prepararApi({ lista, preguntar, si, correr, decir, entorno, detectar });
    resultado.instalada = Boolean(eleccion.listo);
    delete eleccion.listo;
  } else {
    if (!fila().instalado && info.comandoInstalar) {
      decir(`${info.nombre} no está instalada. Para instalarla se corre:`);
      decir(`  ${textoComando(info.comandoInstalar)}`);
      if (await si('¿La instalo ahora?')) {
        const ok = await correr(info.comandoInstalar, { env: entorno });
        lista = await detectar({ entorno });
        if (!ok || !fila().instalado) {
          decir(`No quedó instalada.${info.otraForma ? ` Prueba con «${info.otraForma}»` : ' Prueba a mano'} o mira ${info.sitio}.`);
          if (ok) decir('Si se instaló pero no la encuentro, abre una terminal nueva y corre esto otra vez.');
        }
      }
    }
    resultado.instalada = Boolean(fila().instalado);
    if (resultado.instalada) {
      decir(`✓ ${info.nombre} ${fila().version}`);
      let cuenta = fila().cuenta;
      if (info.llave && cuenta?.estado === 'no') {
        decir(`Necesita una llave: sácala en ${info.llave.donde} y agrégala a tu terminal (por ejemplo al final de ~/.zshrc):`);
        decir(`  export ${info.llave.variable}=tu-llave`);
        decir('La oficina no guarda llaves: la lee de tu terminal al trabajar.');
      } else if (info.comandoEntrar && cuenta?.estado !== 'plan' && cuenta?.estado !== 'api') {
        decir(cuenta?.estado === 'no' ? 'Todavía no has entrado con tu cuenta.' : 'No sé si ya entraste con tu cuenta.');
        if (await si(`¿Abro el inicio de sesión de ${info.nombre}? (${textoComando(info.comandoEntrar)})`, cuenta?.estado === 'no')) {
          if (info.notaEntrar) decir(info.notaEntrar);
          await correr(info.comandoEntrar, { env: entorno });
          lista = await detectar({ entorno });
          cuenta = fila().cuenta;
        }
      }
      resultado.cuenta = cuenta?.estado ?? null;
      if (cuenta) decir(`Cuenta: ${cuenta.texto}.`);
    }
  }

  // 4. El equipo: nuevo, o el de siempre con otra IA.
  decir();
  decir('Paso 3 de 4 · Tu equipo');
  if (!equipoActual) {
    const nombre = await preguntar('Nombre de la oficina', 'Mi oficina');
    const persona = await preguntar('Tu nombre (así te llamarán los agentes)', os.userInfo().username);
    decir('Tipos de equipo:');
    Object.values(TIPOS).forEach((t, i) => decir(`  ${i + 1}. ${t.nombre}: ${t.descripcion}`));
    const rt = await preguntar('Elige 1, 2 o 3', '2');
    const tipoEquipo = Object.keys(TIPOS)[Number(rt) - 1] ?? (TIPOS[rt] ? rt : 'contenido');
    const proyecto = tipoEquipo === 'software' ? await preguntar('Carpeta de tu proyecto (por ejemplo ~/codigo/mi-app)') : null;
    resultado.equipo = await crearEquipo({ raiz, tipo: tipoEquipo, nombre, persona, proyecto, ...eleccion });
    decir(`✓ Equipo ${TIPOS[tipoEquipo].nombre.toLowerCase()} en ${path.relative(raiz, resultado.equipo)}. Lo editas en la oficina, en Configuración → Equipo.`);
  } else {
    const nuevo = motorDe(equipoActual.motor ?? {}, eleccion);
    const clave = (m = {}) => [m.tipo ?? 'claude-code', m.proveedor ?? '', m.tipo === 'api' ? m.modelo ?? '' : ''].join('|');
    if (clave(equipoActual.motor) !== clave(nuevo)) {
      await mkdir(path.join(raiz, 'equipo', 'versiones'), { recursive: true });
      await copyFile(rutaEquipo, path.join(raiz, 'equipo', 'versiones', `equipo-antes-de-configurar-${Date.now()}.json`));
      await writeFile(rutaEquipo, `${JSON.stringify({ ...equipoActual, motor: nuevo }, null, 2)}\n`);
      resultado.cambios.push('motor');
      decir(`✓ Tu equipo sigue igual; ahora trabaja con ${info.nombre} (copia del anterior en equipo/versiones/).`);
    } else decir('✓ Ya tienes equipo; no lo toco.');
    resultado.equipo = rutaEquipo;
  }

  // 5. El comando «oficina», la revisión y abrirla.
  decir();
  decir('Paso 4 de 4 · Revisar y abrir');
  const instalado = await correr(['sh', '-c', 'command -v oficina >/dev/null 2>&1'], { env: entorno });
  if (!instalado && (await si('¿Dejo el comando «oficina» en tu terminal, para abrirla desde cualquier carpeta?'))) {
    await correr([process.execPath, path.join(raiz, 'scripts', 'oficina.mjs'), 'instalar'], { env: entorno });
  }
  const revision = await diagnostico({ raiz, entorno });
  const fallas = revision.filter((x) => x.estado === 'falla');
  if (fallas.length) {
    decir(`Queda ${fallas.length === 1 ? 'una cosa' : `${fallas.length} cosas`} por arreglar:`);
    for (const f of fallas) decir(`  ✗ ${f.titulo}${f.detalle ? `: ${f.detalle}` : ''}`);
    decir('La oficina abre igual; los agentes trabajan cuando esté resuelto. Revisa de nuevo con «npm run doctor».');
  } else decir('✓ Todo listo.');
  resultado.fallas = fallas.length;
  // Si la IA cambió y la oficina ya estaba abierta, hay que reiniciarla; «reiniciar» espera
  // a que terminen los que trabajan y, si no estaba abierta, la abre.
  if (!desdeInicio) {
    const orden = resultado.cambios.length ? 'reiniciar' : 'abrir';
    if (await si(orden === 'reiniciar' ? '¿Abro la oficina ahora? Si ya estaba abierta, la reinicio para usar la nueva IA, cuando terminen los que trabajan' : '¿Abro la oficina ahora?')) {
      await correr([process.execPath, path.join(raiz, 'scripts', 'oficina.mjs'), orden], { env: entorno });
      resultado.abierta = orden;
    }
  }
  return resultado;
}

// Una API: un modelo en este computador (Ollama, LM Studio) o un servicio con llave.
async function prepararApi({ lista, preguntar, si, correr, decir, entorno, detectar }) {
  const api = lista.find((m) => m.tipo === 'api');
  const ids = Object.keys(PROVEEDORES);
  const hallada = api.apis.find((a) => a.local && a.modelos.length) ?? api.apis[0];
  decir('Proveedores:');
  ids.forEach((id, i) => decir(`  ${i + 1}. ${PROVEEDORES[id].nombre}${PROVEEDORES[id].local ? ' (en este computador, gratis)' : ` (llave en ${PROVEEDORES[id].clave_env})`}`));
  const rp = (await preguntar(`Elige de 1 a ${ids.length}`, String(ids.indexOf(hallada?.proveedor ?? 'ollama') + 1))).trim();
  const proveedor = ids[Number(rp) - 1] ?? (PROVEEDORES[rp] ? rp : 'ollama');
  const p = PROVEEDORES[proveedor];
  const abierta = api.apis.find((a) => a.proveedor === proveedor);
  let modelos = abierta?.modelos ?? [];
  let listo = false;
  if (p.local && !abierta) {
    decir(`${p.nombre} no responde en este computador.`);
    decir(proveedor === 'ollama' ? 'Instálalo desde https://ollama.com y ábrelo; luego corre esto otra vez.' : 'Instálalo desde https://lmstudio.ai, carga un modelo y abre su servidor local; luego corre esto otra vez.');
  } else if (proveedor === 'ollama' && !modelos.length) {
    decir(`Ollama está abierto pero no tiene modelos. Para bajar uno se corre: ollama pull ${MODELO_LOCAL}`);
    if (await si(`¿Bajo ${MODELO_LOCAL} ahora? (unos 2 GB)`)) {
      await correr(['ollama', 'pull', MODELO_LOCAL], { env: entorno });
      modelos = (await detectar({ entorno })).find((m) => m.tipo === 'api').apis.find((a) => a.proveedor === 'ollama')?.modelos ?? [];
    }
  } else if (!p.local && !entorno[p.clave_env]) {
    decir(`Necesita tu llave de ${p.nombre}. Agrégala a tu terminal (por ejemplo al final de ~/.zshrc) y abre una terminal nueva:`);
    decir(`  export ${p.clave_env}=tu-llave`);
    decir('La oficina no guarda llaves: la lee de tu terminal al trabajar.');
  }
  if (modelos.length) decir(`Modelos disponibles: ${modelos.slice(0, 6).join(', ')}`);
  const modelo = (await preguntar('Modelo', modelos[0] ?? (proveedor === 'ollama' ? MODELO_LOCAL : ''))).trim();
  listo = Boolean(modelo) && (p.local ? modelos.includes(modelo) || modelos.some((m) => m.startsWith(`${modelo}:`)) : Boolean(entorno[p.clave_env]));
  return { motor: 'api', proveedor, modelo: modelo || MODELO_LOCAL, listo };
}

/** Preguntas en la terminal; sin terminal (o con --si), cada pregunta toma lo de los corchetes. */
export function preguntasDeTerminal(automatico = !process.stdin.isTTY) {
  const rl = automatico ? null : createInterface({ input: process.stdin, output: process.stdout });
  const preguntar = async (texto, porDefecto = '') => (rl ? (await rl.question(`  ${texto}${porDefecto ? ` [${porDefecto}]` : ''}: `)).trim() || porDefecto : porDefecto);
  return { preguntar, cerrar: () => rl?.close() };
}

async function principal(args = process.argv.slice(2)) {
  const automatico = args.includes('--si') || !process.stdin.isTTY;
  const { preguntar, cerrar } = preguntasDeTerminal(automatico);
  console.log('\n  Configuremos tu oficina. Enter acepta lo que va entre corchetes.\n');
  try {
    await configurar({ preguntar, automatico });
    console.log('');
  } finally {
    cerrar();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  exigirRequisitos();
  principal().catch((e) => {
    console.error(`\n  No se pudo terminar la configuración: ${e.message}\n`);
    process.exit(1);
  });
}
