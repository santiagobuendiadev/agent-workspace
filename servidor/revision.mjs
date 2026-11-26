// Revisión antes de trabajar con la IA de la oficina: ¿está el comando?, ¿cada
// agente tiene instalada su skill?, ¿existen sus carpetas? No cambia nada;
// solo informa y marca en cada agente si su skill está disponible.
import { spawn } from 'node:child_process';
import { access, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { destinoApi } from './motores/api.mjs';
import { buscarBinario, MOTORES, nombreDelMotor } from './motores/catalogo.mjs';

const existe = (ruta) => access(ruta).then(() => true, () => false);

// Lo que cambia al trabajar con otra IA en vez de Claude Code, dicho una vez al revisar.
function avisosDelMotor(config) {
  const tipo = config.motor.tipo;
  const nombre = nombreDelMotor(config.motor);
  const avisos = [];
  const ia = config.agentes.filter((a) => a.tipo === 'ia');
  const info = MOTORES[tipo];
  if (info?.permisos) avisos.push(`${info.permisos}${tipo === 'codex' || tipo === 'antigravity' ? ' Úsalo con carpetas de confianza y guarda las llaves fuera de ellas.' : ''}`);
  if (info?.enPrueba) avisos.push(`${nombre} todavía está en prueba en esta oficina: haz un ensayo antes de encargarle trabajo real.`);
  if (tipo !== 'claude-code') {
    const conChrome = ia.filter((a) => a.navegador);
    if (conChrome.length) avisos.push(`${conChrome.map((a) => a.nombre).join(', ')} usa${conChrome.length > 1 ? 'n' : ''} el navegador, que solo existe con Claude Code: con ${nombre} trabaja${conChrome.length > 1 ? 'n' : ''} sin él.`);
    const conModelo = ia.filter((a) => a.modelo && /^(claude|sonnet|opus|haiku|fable|mythos)\b/i.test(a.modelo));
    if (conModelo.length) avisos.push(`${conModelo.map((a) => a.nombre).join(', ')} tiene${conModelo.length > 1 ? 'n' : ''} un modelo de Claude; con ${nombre} se usa el modelo del motor${config.motor.modelo ? ` (${config.motor.modelo})` : ''}.`);
  }
  return avisos;
}

// Qué herramientas ve de verdad una sesión de Claude Code en este equipo.
// Las que no vienen en la lista de inicio pueden estar diferidas (los
// conectores de claude.ai y otras se cargan bajo demanda), así que a esas se
// las busca desde la propia sesión con ToolSearch. Gasta un turno corto.
function herramientasDeClaude(binario, cwd, buscar) {
  return new Promise((resolve) => {
    const prompt = [
      'Revisión de herramientas. No hagas nada más.',
      `Usa ToolSearch para comprobar si existen estas herramientas o servidores: ${buscar.join(', ')}.`,
      'Para un servidor mcp__<nombre>, basta con que exista alguna herramienta suya.',
      'Responde solo con un objeto JSON en una línea: {"<nombre>": true|false, ...}',
    ].join('\n');
    let hijo;
    try {
      hijo = spawn(binario, ['-p', '--output-format', 'stream-json', '--verbose', '--max-turns', '8', '--allowedTools', 'ToolSearch'], { cwd, stdio: ['pipe', 'pipe', 'ignore'] });
    } catch {
      return resolve(null);
    }
    let resto = '';
    let inicio = null;
    let listo = false;
    const terminar = (valor) => {
      if (listo) return;
      listo = true;
      clearTimeout(limite);
      try {
        hijo.kill();
      } catch {}
      resolve(valor);
    };
    const limite = setTimeout(() => terminar(inicio ? { ...inicio, encontradas: null } : null), 150_000);
    hijo.on('error', () => terminar(null));
    hijo.on('close', () => terminar(inicio ? { ...inicio, encontradas: null } : null));
    hijo.stdout.on('data', (d) => {
      resto += d;
      const lineas = resto.split('\n');
      resto = lineas.pop();
      for (const l of lineas) {
        let ev;
        try {
          ev = JSON.parse(l);
        } catch {
          continue;
        }
        if (ev.type === 'system' && ev.subtype === 'init') {
          inicio = { herramientas: ev.tools ?? [], servidores: ev.mcp_servers ?? [], credito: ev.apiKeySource ?? null };
          if (!buscar.length) return terminar({ ...inicio, encontradas: {} });
        }
        if (ev.type === 'result') {
          const m = String(ev.result ?? '').match(/\{[\s\S]*\}/);
          let encontradas = null;
          try {
            encontradas = m ? JSON.parse(m[0]) : null;
          } catch {}
          return terminar({ ...(inicio ?? { herramientas: [], servidores: [] }), encontradas });
        }
      }
    });
    hijo.stdin.end(prompt);
  });
}

// Carpetas donde puede estar una skill: las personales, las que Claude Code
// sincroniza desde tu cuenta de claude.ai y las de la carpeta del agente.
async function carpetasSincronizadas(casa) {
  const base = path.join(casa, '.claude', 'skills', 'synced');
  const nombres = await readdir(base).catch(() => []);
  return nombres.map((n) => path.join(base, n));
}

function dentroDeCarpeta(hija, madre) {
  if (!madre) return false;
  const r = path.relative(path.resolve(madre), path.resolve(hija));
  return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
}

export async function revisar(config, { casa = os.homedir(), conMotor = true, conHerramientas = false } = {}) {
  const tipo = config.motor.tipo ?? 'claude-code';
  const info = MOTORES[tipo] ?? MOTORES['claude-code'];
  const informe = { motor: tipo, motor_nombre: nombreDelMotor(config.motor), version: null, claude: null, binario: config.motor.binario, agentes: [], avisos: [] };
  if (conMotor && tipo === 'api') {
    const destino = destinoApi(config.motor);
    informe.version = destino.url;
    if (destino.claveEnv && !process.env[destino.claveEnv]) informe.avisos.push(`Falta la llave de ${destino.nombre}: define ${destino.claveEnv} en la terminal donde abres la oficina.`);
    if (!config.motor.modelo) informe.avisos.push('Falta motor.modelo en el archivo del equipo: el nombre del modelo que usan los agentes.');
  } else if (conMotor) {
    const hallado = await buscarBinario(config.motor.binario, { casa, porDefecto: info.binario });
    informe.version = hallado.version;
    if (tipo === 'claude-code') informe.claude = hallado.version;
    if (hallado.version && hallado.binario !== config.motor.binario) {
      config.motor.binario = hallado.binario;
      informe.binario = hallado.binario;
    }
    const v = String(hallado.version ?? '').match(/(\d+)\.(\d+)\.(\d+)/);
    if (tipo === 'claude-code' && v && Number(v[1]) * 1e6 + Number(v[2]) * 1e3 + Number(v[3]) < 2_001_290) {
      informe.avisos.push(`Claude Code ${v[0]} es anterior a 2.1.290: el cerco que impide a los agentes leer fuera de sus carpetas puede no aplicarse. Actualízalo con «claude update».`);
    }
    if (!hallado.version) informe.avisos.push(`No se encontró el comando "${config.motor.binario}". Instala ${info.nombre} (${info.instalar}), ${info.entrar.charAt(0).toLowerCase()}${info.entrar.slice(1)} Luego vuelve a revisar.`);
  }
  if (conMotor) informe.avisos.push(...avisosDelMotor(config));
  if (conMotor && conHerramientas && tipo === 'claude-code' && informe.claude) {
    const pedidas = [...new Set(config.agentes.flatMap((a) => a.herramientas ?? []).map((h) => h.replace(/\(.*$/, '')))];
    // Lo que no está en la lista de inicio se busca desde la sesión.
    const primera = await herramientasDeClaude(config.motor.binario, os.tmpdir(), []);
    const faltan = pedidas.filter((h) => !primera?.herramientas.includes(h));
    const visto = faltan.length ? await herramientasDeClaude(config.motor.binario, os.tmpdir(), faltan) : primera;
    informe.sesion = visto;
    if (visto?.credito && visto.credito !== 'none') informe.avisos.push(`Claude Code está usando una API key (${visto.credito}): cada tarea se cobra aparte. Para usar tu plan, quita ANTHROPIC_API_KEY del entorno y entra con /login.`);
    if (visto) {
      for (const h of faltan) {
        const r = visto.encontradas?.[h];
        if (r === true) continue;
        informe.avisos.push(r === false ? `Claude Code no ofrece «${h}» en este equipo; los agentes que lo tienen permitido no podrán usarlo.` : `No se pudo confirmar si Claude Code ofrece «${h}».`);
      }
      informe.encontradas = visto.encontradas ?? {};
    } else {
      informe.avisos.push('No se pudo abrir una sesión de prueba de Claude Code para ver sus herramientas.');
    }
  }
  const sincronizadas = await carpetasSincronizadas(casa);
  for (const a of config.agentes) {
    if (a.tipo !== 'ia') continue;
    const fila = { id: a.id, nombre: a.nombre, skill: a.skill, skill_en: null, carpeta: a.carpeta, carpeta_existe: await existe(a.carpeta) };
    if (a.skill) {
      const lugares = [
        path.join(casa, '.claude', 'skills', a.skill),
        ...sincronizadas.map((s) => path.join(s, a.skill)),
        path.join(a.carpeta, '.claude', 'skills', a.skill),
        ...(a.carpetas_extra ?? []).map((c) => path.join(c, '.claude', 'skills', a.skill)),
      ];
      for (const lugar of lugares) {
        if (await existe(path.join(lugar, 'SKILL.md'))) {
          fila.skill_en = lugar;
          a.skill_dir = lugar; // se le abre en solo lectura, por si la skill trae archivos de apoyo
          fila.de_la_cuenta = lugar.includes(`${path.sep}synced${path.sep}`);
          break;
        }
      }
      a.skill_instalada = Boolean(fila.skill_en);
      if (!fila.skill_en) informe.avisos.push(`${a.nombre}: la skill "${a.skill}" no está en este equipo. Si usas Claude Code con tu cuenta de claude.ai, se descarga sola unos minutos después de iniciar sesión; con otra IA, copia su carpeta a ~/.claude/skills/${a.skill}. Vuelve a revisar.`);
    } else {
      a.skill_instalada = null;
    }
    for (const extra of a.carpetas_extra ?? []) if (!(await existe(extra))) informe.avisos.push(`${a.nombre}: no existe la carpeta adicional ${extra}.`);
    if (!fila.carpeta_existe && !dentroDeCarpeta(a.carpeta, config.carpeta_trabajo_base)) informe.avisos.push(`${a.nombre}: no existe su carpeta de trabajo ${a.carpeta}; no trabajará hasta que la corrijas en el archivo del equipo.`);
    if (a.definicion && !(await existe(a.definicion.replace(/^~(?=\/|$)/, casa)))) informe.avisos.push(`${a.nombre}: no existe su manual ${a.definicion}; trabajará solo con su rol e instrucciones.`);
    informe.agentes.push(fila);
  }
  // la carpeta base de la oficina se crea sola al arrancar
  for (const c of config.comandos) if (!(await existe(c.carpeta)) && !dentroDeCarpeta(c.carpeta, config.carpeta_trabajo_base)) informe.avisos.push(`Comando «${c.nombre}»: no existe la carpeta ${c.carpeta}.`);
  return informe;
}

export function textoInforme(informe) {
  const lineas = [];
  const porDefecto = MOTORES[informe.motor]?.binario;
  if (informe.version !== null || informe.avisos.some((a) => a.includes('comando'))) lineas.push(`  ${informe.motor_nombre ?? 'Claude Code'}: ${informe.version ? `${informe.version}${informe.binario && informe.binario !== porDefecto ? ` (en ${informe.binario})` : ''}` : 'NO ENCONTRADO'}`);
  const conSkill = informe.agentes.filter((a) => a.skill);
  lineas.push(`  Skills instaladas: ${conSkill.filter((a) => a.skill_en).length} de ${conSkill.length}`);
  for (const a of informe.agentes) {
    lineas.push(`   - ${a.nombre.padEnd(18)} ${a.skill ? `${a.skill} ${a.skill_en ? (a.de_la_cuenta ? 'OK (de tu cuenta)' : 'OK') : 'FALTA'}` : 'sin skill (usa sus instrucciones)'}${a.carpeta_existe ? '' : '  [su carpeta se creará]'}`);
  }
  if (informe.sesion) {
    const conectores = informe.sesion.servidores.map((s) => `${s.name} (${s.status})`);
    if (informe.sesion.credito) lineas.push('', `  Cuenta: ${informe.sesion.credito === 'none' ? 'tu plan de claude.ai (sin cobro por uso)' : `API key (${informe.sesion.credito}), se cobra por uso`}`);
    lineas.push('', `  Herramientas de una sesión de Claude Code: ${informe.sesion.herramientas.filter((h) => !h.startsWith('mcp__')).join(', ')}`);
    lineas.push(`  Conectores: ${conectores.length ? conectores.join(', ') : 'ninguno'}`);
    const halladas = Object.entries(informe.encontradas ?? {}).filter(([, v]) => v === true).map(([k]) => k);
    if (halladas.length) lineas.push(`  Disponibles bajo demanda: ${halladas.join(', ')}`);
  }
  if (informe.avisos.length) lineas.push('', '  Avisos:', ...informe.avisos.map((a) => `   - ${a}`));
  return lineas.join('\n');
}
