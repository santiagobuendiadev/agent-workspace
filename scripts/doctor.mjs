#!/usr/bin/env node
// npm run doctor: revisa que todo esté listo y dice cómo arreglar lo que no.
// No cambia nada ni gasta uso de ninguna IA.
import { access, readFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cargarConfig, rutaDelEquipo } from '../servidor/config.mjs';
import { detectarMotores, MOTORES, nombreDelMotor, textoDeteccion } from '../servidor/motores/catalogo.mjs';
import { revisarRequisitos, NODE_MINIMO } from '../servidor/requisitos.mjs';
import { revisar } from '../servidor/revision.mjs';
import { cargarTema } from '../servidor/temas.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const existe = (r) => access(r).then(() => true, () => false);

function puertoLibre(puerto) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.listen(puerto, '127.0.0.1', () => s.close(() => resolve(true)));
  });
}

/** Lista de revisiones: { estado: 'bien' | 'aviso' | 'falla', titulo, detalle? } */
export async function diagnosticar({ raiz = RAIZ, entorno = process.env, version = process.versions.node, plataforma = process.platform, conClaude = true, detectar = detectarMotores } = {}) {
  const r = [];
  r.motores = null;
  const anotar = (estado, titulo, detalle) => r.push({ estado, titulo, detalle });

  const requisitos = revisarRequisitos({ version, plataforma });
  if (!requisitos.some((x) => x.grave)) anotar('bien', `Node ${version}`);
  else anotar('falla', `Node ${version} es muy viejo`, `Instala Node ${NODE_MINIMO.replace(/\.0$/, '')} o más reciente desde https://nodejs.org.`);
  for (const x of requisitos.filter((x) => !x.grave)) anotar('aviso', 'Sistema sin soporte directo', x.texto);

  let config = null;
  let origen = null;
  try {
    const hallado = await rutaDelEquipo(raiz, entorno);
    origen = hallado.origen;
    config = await cargarConfig(hallado.ruta, { raizProyecto: raiz });
    const ia = config.agentes.filter((a) => a.tipo === 'ia').length;
    if (origen === 'equipo de ejemplo') anotar('aviso', 'Usas el equipo de ejemplo', 'La oficina arranca en modo simulado. Arma el tuyo con «npm run init» o desde Configuración → Equipo, en la oficina.');
    else anotar('bien', `Equipo: ${path.relative(raiz, hallado.ruta)} (${ia} agentes con IA)`);
    if (origen === 'formato anterior') anotar('aviso', 'El equipo está en config/agentes.json', 'Muévelo a equipo/equipo.json para que quede fuera de git y separado del código.');
  } catch (e) {
    anotar('falla', 'El archivo del equipo tiene errores', e.message);
  }

  if (config) {
    try {
      const t = await cargarTema(path.join(raiz, 'temas'), config.oficina.tema);
      anotar('bien', `Tema: ${t.nombre}`);
    } catch (e) {
      anotar('falla', 'El tema no se pudo cargar', e.message);
    }

    const tipo = config.motor.tipo;
    const nombre = nombreDelMotor(config.motor);
    const info = MOTORES[tipo];
    const informe = await revisar(config, { conMotor: conClaude });
    if (conClaude) {
      // Qué IA hay en este computador, para saber cuál usar o qué instalar.
      r.motores = await detectar({ entorno, binarios: { [tipo]: config.motor.binario } });
      r.motorActivo = tipo;
      const activa = r.motores.find((m) => m.tipo === tipo);
      if (tipo === 'api') {
        const sinLlave = informe.avisos.find((a) => /Falta la llave|Falta motor.modelo/.test(a));
        if (sinLlave) anotar('falla', `IA de la oficina: ${nombre}`, sinLlave);
        else anotar('bien', `IA de la oficina: ${nombre}${config.motor.modelo ? ` (${config.motor.modelo})` : ''}`);
      } else if (informe.version) {
        const cuenta = activa?.cuenta;
        anotar(cuenta?.estado === 'no' ? 'falla' : 'bien', `IA de la oficina: ${nombre} ${informe.version}`, cuenta ? `Cuenta: ${cuenta.texto}.` : undefined);
      } else anotar(origen === 'equipo de ejemplo' ? 'aviso' : 'falla', `No se encontró ${nombre}`, `Instálalo con «${info.instalar}». ${info.entrar} El modo simulado funciona sin él.`);
    }
    for (const a of informe.avisos) if (!/No se encontró el comando|Falta la llave|Falta motor.modelo/.test(a)) anotar(/no existe su carpeta de trabajo|anterior a 2\.1\.290/.test(a) ? 'falla' : 'aviso', a);

    if (tipo === 'claude-code' && entorno.ANTHROPIC_API_KEY) anotar('aviso', 'Hay una ANTHROPIC_API_KEY en el entorno', 'Claude Code la usará y cada tarea se cobra aparte de tu plan. Para usar tu plan, quítala (unset ANTHROPIC_API_KEY) y entra con /login.');

    const conChrome = config.agentes.filter((a) => a.navegador);
    if (tipo === 'claude-code' && conChrome.length) anotar('aviso', `${conChrome.map((a) => a.nombre).join(', ')} usa${conChrome.length > 1 ? 'n' : ''} tu Chrome`, 'Necesita la extensión Claude in Chrome en la misma cuenta y, en la extensión, permiso solo para los sitios que debe abrir.');

    const puerto = Number(entorno.PUERTO ?? config.servidor.puerto);
    if (await puertoLibre(puerto)) anotar('bien', `Puerto ${puerto} libre`);
    else anotar('aviso', `El puerto ${puerto} está ocupado`, 'Puede ser la oficina ya abierta. Si no, arráncala con otro: PUERTO=4701 npm start.');
  }

  if (await existe(path.join(raiz, '.git'))) {
    const ignora = await readFile(path.join(raiz, '.gitignore'), 'utf8').catch(() => '');
    if (['equipo/', 'datos/'].every((x) => ignora.includes(x))) anotar('bien', 'Git: equipo/ y datos/ quedan fuera del repositorio');
    else anotar('falla', 'Git podría subir tus datos', 'Agrega equipo/ y datos/ a .gitignore.');
  } else anotar('aviso', 'El proyecto no está en git', 'Para tener historial y poder volver atrás: git init && git add . && git commit -m "Inicio" (equipo/ y datos/ no se suben).');
  return r;
}

const MARCA = { bien: '✓', aviso: '!', falla: '✗' };

async function principal() {
  console.log('\n  Revisión de Agent Workspace\n');
  const r = await diagnosticar();
  for (const x of r) {
    console.log(`  ${MARCA[x.estado]} ${x.titulo}`);
    if (x.detalle) console.log(`      ${x.detalle}`);
  }
  if (r.motores) {
    console.log('\n  IA en este computador (› la de la oficina, ✓ instalada, · no está):');
    console.log(textoDeteccion(r.motores, r.motorActivo).join('\n'));
    console.log('  Para cambiar de IA: escribe motor.tipo en equipo/equipo.json (claude-code, codex, gemini, antigravity o api). Guía: docs/motores.md');
  }
  const fallas = r.filter((x) => x.estado === 'falla').length;
  const avisos = r.filter((x) => x.estado === 'aviso').length;
  console.log(`\n  ${fallas ? `${fallas} ${fallas === 1 ? 'cosa por arreglar' : 'cosas por arreglar'}` : 'Todo listo'}${avisos ? `, ${avisos} ${avisos === 1 ? 'aviso' : 'avisos'}` : ''}.\n`);
  process.exitCode = fallas ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) principal();
