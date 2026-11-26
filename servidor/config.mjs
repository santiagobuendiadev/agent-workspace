// Carga y valida el archivo del equipo (equipo/equipo.json; si no existe, el
// equipo de ejemplo). Todo lo que el resto del servidor usa sale de aquí ya
// normalizado: rutas expandidas, listas de delegación resueltas y valores por
// defecto aplicados.
import { access, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { destinoApi, PROVEEDORES } from './motores/api.mjs';
import { MOTORES } from './motores/catalogo.mjs';

export function expandirRuta(ruta) {
  if (typeof ruta !== 'string' || !ruta) return ruta;
  if (ruta === '~') return os.homedir();
  if (ruta.startsWith('~/')) return path.join(os.homedir(), ruta.slice(2));
  return path.resolve(ruta);
}

/** true si `ruta` está dentro de alguna de las `raices` (o es una de ellas). */
export function dentroDeRaices(ruta, raices) {
  const destino = path.resolve(ruta);
  return raices.some((raiz) => {
    const base = path.resolve(raiz);
    const rel = path.relative(base, destino);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  });
}

const ID_VALIDO = /^[a-z0-9][a-z0-9-]{0,40}$/;

const EJEMPLOS = ['Resume las notas de la reunión', 'Revisa la ortografía de un texto', 'Propón tres ideas para un post'];

/**
 * Qué archivo de equipo usar, en orden: CONFIG, equipo/equipo.json (el tuyo, fuera de git),
 * config/agentes.json (el formato anterior) y, si no hay ninguno, el equipo de ejemplo.
 */
export async function rutaDelEquipo(raizProyecto, entorno = {}) {
  if (entorno.CONFIG) return { ruta: path.resolve(entorno.CONFIG), origen: 'variable CONFIG' };
  const candidatas = [
    [path.join(raizProyecto, 'equipo', 'equipo.json'), 'tu equipo'],
    [path.join(raizProyecto, 'config', 'agentes.json'), 'formato anterior'],
    [path.join(raizProyecto, 'config', 'equipo-ejemplo.json'), 'equipo de ejemplo'],
  ];
  for (const [ruta, origen] of candidatas) {
    if (await access(ruta).then(() => true, () => false)) return { ruta, origen };
  }
  throw new Error('No hay archivo de equipo: crea equipo/equipo.json o restaura config/equipo-ejemplo.json.');
}

export function normalizarConfig(crudo, { raizProyecto, baseRelativa = raizProyecto }) {
  const errores = [];
  const c = structuredClone(crudo ?? {});

  c.oficina = { nombre: 'Agent Workspace', empresa: '', ...(c.oficina ?? {}) };
  // Quién usa la oficina: así le hablan los agentes («los adjuntos de Ana», «pregúntale a Ana»).
  c.oficina.persona = typeof c.oficina.persona === 'string' && c.oficina.persona.trim() ? c.oficina.persona.trim().slice(0, 40) : 'quien usa la oficina';
  c.oficina.tema = typeof c.oficina.tema === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(c.oficina.tema) ? c.oficina.tema : 'oficina';
  // Ejemplos de pedidos que se ofrecen en la caja de peticiones (hasta 3).
  c.oficina.ejemplos = (Array.isArray(c.oficina.ejemplos) ? c.oficina.ejemplos : EJEMPLOS).filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim().slice(0, 80)).slice(0, 3);
  c.servidor = { puerto: 4700, host: '127.0.0.1', ...(c.servidor ?? {}) };
  // Una sola IA para toda la oficina (motor.tipo): Claude Code, Codex, Gemini, Antigravity o una API.
  const tipoMotor = c.motor?.tipo ?? 'claude-code';
  if (!MOTORES[tipoMotor]) errores.push(`motor.tipo desconocido: ${JSON.stringify(tipoMotor)}. Usa ${Object.keys(MOTORES).join(', ')}.`);
  c.motor = {
    tipo: 'claude-code',
    binario: MOTORES[tipoMotor]?.binario ?? 'claude',
    modelo: null,
    modo_permisos: 'acceptEdits',
    max_turnos: 40,
    tiempo_max_min: 30,
    herramientas: ['Read', 'Bash(grep:*)', 'Bash(ls:*)', 'Bash(wc:*)', 'Write', 'Edit', 'WebSearch', 'WebFetch', 'Skill', 'ToolSearch'],
    ...(c.motor ?? {}),
  };
  // Un equipo que pasó de Claude a otra IA puede traer todavía "binario": "claude".
  if (c.motor.tipo !== 'claude-code' && MOTORES[c.motor.tipo] && c.motor.binario === 'claude') c.motor.binario = MOTORES[c.motor.tipo].binario;
  if (c.motor.tipo === 'api') {
    // La llave nunca va en el archivo: solo el nombre de la variable de entorno que la tiene.
    if (['api_key', 'apiKey', 'llave', 'clave', 'token'].some((k) => k in c.motor)) errores.push('No escribas la llave de la API en el archivo del equipo: ponla en una variable de entorno y escribe su nombre en motor.clave_env.');
    if (c.motor.proveedor !== undefined && !PROVEEDORES[c.motor.proveedor]) errores.push(`motor.proveedor desconocido: ${JSON.stringify(c.motor.proveedor)}. Usa ${Object.keys(PROVEEDORES).join(', ')}, o escribe motor.url.`);
    if (c.motor.clave_env != null && !/^[A-Z][A-Z0-9_]{1,63}$/.test(String(c.motor.clave_env))) errores.push('motor.clave_env es el nombre de una variable de entorno (por ejemplo OPENAI_API_KEY), no la llave.');
    const destino = destinoApi(c.motor);
    if (!destino.url) errores.push('Falta motor.proveedor (openai, openrouter, deepseek, ollama, lmstudio) o motor.url.');
    else if (!/^https?:$/.test(destino.protocolo)) errores.push(`motor.url no es una dirección web: ${destino.url}`);
    // Por http la llave viajaría sin cifrar: solo se permite hacia este mismo computador.
    else if (destino.protocolo === 'http:' && !destino.local) errores.push('motor.url debe empezar con https:// (por http solo se permite un modelo en este computador, como Ollama o LM Studio).');
  }
  // Tope de gasto por día de lo que se cobra a una llave de API (lo del plan no cuenta):
  // en dólares si la IA informa el costo; si no, en tokens. 0 o null: sin tope.
  const limite = c.limite_diario && typeof c.limite_diario === 'object' ? c.limite_diario : {};
  const tope = (v, porDefecto, nombre) => {
    if (v === undefined) return porDefecto;
    if (v === null || v === 0) return null;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) {
      errores.push(`limite_diario.${nombre} debe ser un número (0 o null para no tener tope).`);
      return porDefecto;
    }
    return v;
  };
  c.limite_diario = { usd: tope(limite.usd, 5, 'usd'), tokens: tope(limite.tokens, 1_000_000, 'tokens') };
  c.concurrencia = { global: 3, ...(c.concurrencia ?? {}) };
  c.raices_permitidas = (c.raices_permitidas?.length ? c.raices_permitidas : ['~/Proyectos']).map(expandirRuta);
  c.carpeta_trabajo_base = expandirRuta(c.carpeta_trabajo_base ?? path.join(raizProyecto, 'espacios'));
  // La carpeta de trabajo de la oficina siempre está permitida, aunque el repositorio no esté en ~/Proyectos.
  if (!dentroDeRaices(c.carpeta_trabajo_base, c.raices_permitidas)) c.raices_permitidas.push(c.carpeta_trabajo_base);
  // Nombre corto → carpeta del Mac. Las skills escritas para Claude en la app
  // las nombran como $HOME/mnt/<nombre>; el prompt les dice cuál es cuál.
  c.carpetas_conocidas = Object.fromEntries(
    Object.entries(c.carpetas_conocidas && typeof c.carpetas_conocidas === 'object' ? c.carpetas_conocidas : {})
      .filter(([k, v]) => /^[\w.-]+$/.test(k) && typeof v === 'string')
      .map(([k, v]) => [k, expandirRuta(v)]),
  );

  const areas = Array.isArray(c.areas) ? c.areas : [];
  const idsArea = new Set();
  for (const a of areas) {
    if (!ID_VALIDO.test(a.id ?? '')) errores.push(`Área con id inválido: ${JSON.stringify(a.id)}`);
    if (idsArea.has(a.id)) errores.push(`Área repetida: ${a.id}`);
    idsArea.add(a.id);
    a.nombre ??= a.id;
    a.color ??= '#888888';
    a.tipo = ['departamento', 'direccion', 'operaciones'].includes(a.tipo) ? a.tipo : 'departamento';
  }

  const agentes = Array.isArray(c.agentes) ? c.agentes : [];
  const idsAgente = new Set();
  for (const ag of agentes) {
    if (!ID_VALIDO.test(ag.id ?? '')) errores.push(`Agente con id inválido: ${JSON.stringify(ag.id)}`);
    if (idsAgente.has(ag.id)) errores.push(`Agente repetido: ${ag.id}`);
    idsAgente.add(ag.id);
    if (!idsArea.has(ag.area)) errores.push(`El agente ${ag.id} apunta a un área que no existe: ${ag.area}`);
    ag.nombre ??= ag.id;
    ag.rol ??= '';
    ag.descripcion ??= '';
    ag.skill ??= null;
    ag.tipo = ag.tipo === 'automata' ? 'automata' : 'ia';
    ag.coordinador = ag.tipo === 'ia' && Boolean(ag.coordinador);
    ag.carpeta = expandirRuta(ag.carpeta ?? path.join(c.carpeta_trabajo_base, ag.area));
    ag.instrucciones = typeof ag.instrucciones === 'string' ? ag.instrucciones.trim() : '';
    // Modelo propio (por ejemplo "sonnet" u "opus" con Claude, o "gpt-5.1" con Codex); sin él usa el de motor.modelo o el del motor.
    ag.modelo = typeof ag.modelo === 'string' && /^[\w.:/-]+$/.test(ag.modelo.trim()) ? ag.modelo.trim() : null;
    // Turnos propios (una auditoría necesita más que un brief); sin ellos usa motor.max_turnos.
    const turnos = Number(ag.max_turnos);
    ag.max_turnos = Number.isInteger(turnos) && turnos >= 5 && turnos <= 400 ? turnos : null;
    // Tiempo propio (una tarea larga tarda más que un resumen); sin él usa motor.tiempo_max_min.
    const minutos = Number(ag.tiempo_max_min);
    ag.tiempo_max_min = Number.isFinite(minutos) && minutos >= 5 && minutos <= 180 ? minutos : null;
    // Manual del agente en un archivo (por ejemplo, la definición de un agente de un
    // repositorio): se lee en cada sesión, así los cambios que se le hagan llegan solos.
    // Una ruta relativa se toma desde la carpeta del archivo del equipo (equipo/manuales/…).
    ag.definicion = typeof ag.definicion === 'string' && ag.definicion.trim() ? ag.definicion.trim() : null;
    if (ag.definicion && !ag.definicion.startsWith('~') && !path.isAbsolute(ag.definicion)) ag.definicion = path.resolve(baseRelativa, ag.definicion);
    // Navegador: la sesión se abre con --chrome (Claude in Chrome, el Chrome de la persona con sus sesiones).
    ag.navegador = ag.navegador === true;
    // Verificadores de solo lectura que el agente puede correr también en un ensayo.
    ag.ensayo_permite = Array.isArray(ag.ensayo_permite) ? ag.ensayo_permite.filter((h) => typeof h === 'string' && h.trim()) : [];
    ag.apariencia = normalizarApariencia(ag.apariencia);
    // Carpetas adicionales: de solo lectura salvo que digan { "ruta": "…", "escritura": true }.
    const extras = (Array.isArray(ag.carpetas_extra) ? ag.carpetas_extra : [])
      .map((x) => (typeof x === 'string' ? { ruta: x, escritura: false } : x && typeof x.ruta === 'string' ? { ruta: x.ruta, escritura: x.escritura === true } : null))
      .filter(Boolean)
      .map((x) => ({ ...x, ruta: expandirRuta(x.ruta) }));
    ag.carpetas_extra = extras.map((x) => x.ruta);
    ag.carpetas_escritura = extras.filter((x) => x.escritura).map((x) => x.ruta);
    // Lectura libre: sin el cerco que impide leer fuera de sus carpetas (solo si de verdad lo necesita).
    ag.lectura_libre = ag.lectura_libre === true;
    for (const extra of ag.carpetas_extra) {
      if (!dentroDeRaices(extra, c.raices_permitidas)) errores.push(`La carpeta adicional de ${ag.id} (${extra}) está fuera de raices_permitidas`);
    }
    if (ag.herramientas !== undefined && !(Array.isArray(ag.herramientas) && ag.herramientas.every((h) => typeof h === 'string'))) {
      errores.push(`Las herramientas de ${ag.id} deben ser una lista de nombres`);
    }
    if (!dentroDeRaices(ag.carpeta, c.raices_permitidas)) {
      errores.push(`La carpeta de ${ag.id} (${ag.carpeta}) está fuera de raices_permitidas`);
    }
  }

  // Resolver a quién puede delegar cada coordinador.
  for (const ag of agentes) {
    if (!ag.coordinador) {
      ag.delega_a = [];
      continue;
    }
    const esIa = (id) => agentes.find((x) => x.id === id)?.tipo === 'ia';
    if (ag.delega_a === '*') {
      ag.delega_a = agentes.map((x) => x.id).filter((id) => id !== ag.id && esIa(id));
    } else {
      ag.delega_a = (Array.isArray(ag.delega_a) ? ag.delega_a : []).filter((id) => {
        if (!idsAgente.has(id)) errores.push(`${ag.id} delega a un agente que no existe: ${id}`);
        else if (!esIa(id)) errores.push(`${ag.id} no puede delegar a ${id}: es un autómata sin IA`);
        return idsAgente.has(id) && id !== ag.id && esIa(id);
      });
    }
  }

  const coordinadorPorDefecto = c.coordinador_por_defecto ?? agentes.find((a) => a.coordinador)?.id ?? agentes.find((a) => a.tipo === 'ia')?.id;
  if (!idsAgente.has(coordinadorPorDefecto) || agentes.find((a) => a.id === coordinadorPorDefecto)?.tipo !== 'ia') {
    errores.push('No hay ningún agente con IA que pueda recibir peticiones');
  }
  c.coordinador_por_defecto = coordinadorPorDefecto;

  // Catálogo de comandos: solo se pueden ejecutar los que estén aquí.
  c.comandos = (Array.isArray(c.comandos) ? c.comandos : []).map((cmd) => {
    if (!ID_VALIDO.test(cmd.id ?? '')) errores.push(`Comando con id inválido: ${JSON.stringify(cmd.id)}`);
    if (!Array.isArray(cmd.comando) || !cmd.comando.length || !cmd.comando.every((x) => typeof x === 'string' && x.length)) {
      errores.push(`El comando ${cmd.id} debe ser una lista de textos, por ejemplo ["git", "status"]`);
    }
    const carpeta = expandirRuta(cmd.carpeta ?? c.carpeta_trabajo_base);
    if (!dentroDeRaices(carpeta, c.raices_permitidas)) errores.push(`La carpeta del comando ${cmd.id} está fuera de raices_permitidas`);
    return {
      id: cmd.id,
      nombre: cmd.nombre ?? cmd.id,
      descripcion: cmd.descripcion ?? '',
      comando: cmd.comando,
      carpeta,
      tiempo_max_seg: Math.min(3600, Math.max(1, Number(cmd.tiempo_max_seg) || 60)),
    };
  });
  c.programaciones = Array.isArray(c.programaciones) ? c.programaciones : [];
  c.historial = { archivar_dias: 7, ...(c.historial ?? {}) };
  c.historial.archivar_dias = Math.max(0, Number(c.historial.archivar_dias) || 0);
  c.automata_por_defecto = agentes.find((a) => a.tipo === 'automata')?.id ?? null;

  delete c.publicaciones; // las publicaciones automáticas se retiraron: las hace una tarea programada de Claude
  if (errores.length) {
    const err = new Error(`La configuración tiene errores:\n - ${errores.join('\n - ')}`);
    err.errores = errores;
    throw err;
  }
  c.areas = areas;
  c.agentes = agentes;
  return c;
}

export async function cargarConfig(archivo, opciones) {
  const texto = await readFile(archivo, 'utf8');
  let crudo;
  try {
    crudo = JSON.parse(texto);
  } catch (e) {
    throw new Error(`No se pudo leer ${archivo}: ${e.message}`);
  }
  return normalizarConfig(crudo, { baseRelativa: path.dirname(path.resolve(archivo)), ...opciones });
}

// Cómo se ve cada agente en la oficina. Lo que no sea válido se ignora y la
// oficina elige un valor fijo a partir del id.
const HEX = /^#[0-9a-f]{6}$/i;
export const PEINADOS = ['corto', 'copete', 'flequillo', 'rizado', 'largo', 'coleta', 'mono'];
export const PRENDAS = ['saco', 'sueter', 'camisa'];
export const ACCESORIOS = ['ninguno', 'lentes', 'audifonos', 'corbata', 'gafete', 'barba'];
function normalizarApariencia(a) {
  if (!a || typeof a !== 'object') return null;
  const r = {};
  for (const k of ['piel', 'pelo', 'ropa', 'camisa', 'pantalon']) if (HEX.test(a[k] ?? '')) r[k] = a[k];
  if (PEINADOS.includes(a.peinado)) r.peinado = a.peinado;
  if (PRENDAS.includes(a.prenda)) r.prenda = a.prenda;
  if (ACCESORIOS.includes(a.accesorio)) r.accesorio = a.accesorio;
  return Object.keys(r).length ? r : null;
}
