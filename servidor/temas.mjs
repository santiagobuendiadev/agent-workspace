// Temas: cómo se ve y cómo habla la oficina, separado del motor y del equipo.
//
// Un tema vive en temas/<id>/tema.json. El tema «oficina» trae todos los valores;
// cualquier otro tema puede dar solo lo que cambia y el resto sale de «oficina».
// Un tema nunca toca permisos, agentes ni el proceso: solo apariencia y palabras.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

export const TEMA_BASE = 'oficina';
// Lo que el dibujo de las personas sabe pintar: un tema solo puede elegir entre esto.
export const PEINADOS = ['corto', 'copete', 'flequillo', 'rizado', 'largo', 'coleta', 'mono'];
export const ACCESORIOS = ['ninguno', 'lentes', 'audifonos', 'gafete', 'barba'];
export const PRENDAS = ['saco', 'sueter', 'camisa'];
// La pieza del centro de la plaza que la escena sabe dibujar.
export const CENTROS = ['arbol', 'estandarte', 'cristal', 'holograma'];
// Los estilos de escenografía que la escena sabe dibujar (muros, pisos, muebles y exterior).
export const ESTILOS = ['oficina', 'cuartel', 'academia', 'estacion'];
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const HEX = /^#[0-9a-fA-F]{6}$/;
const SECCIONES = ['vocabulario', 'textos', 'paleta', 'personajes', 'escena'];

/** Revisa un tema ya leído. Devuelve la lista de errores (vacía si está bien). */
export function validarTema(t, { base = null } = {}) {
  const errores = [];
  if (!t || typeof t !== 'object' || Array.isArray(t)) return ['El tema debe ser un objeto JSON'];
  if (!ID.test(t.id ?? '')) errores.push('id: solo minúsculas, números y guiones (máximo 40)');
  if (typeof t.nombre !== 'string' || !t.nombre.trim()) errores.push('nombre: falta');
  for (const s of ['vocabulario', 'textos']) {
    for (const [k, v] of Object.entries(t[s] ?? {})) {
      if (typeof v !== 'string' || !v.trim() || v.length > 60) errores.push(`${s}.${k}: debe ser un texto de 1 a 60 caracteres`);
      if (base && !(k in (base[s] ?? {}))) errores.push(`${s}.${k}: no existe en el tema base`);
    }
  }
  if (t.textos?.oficina_de && !t.textos.oficina_de.includes('{nombre}')) errores.push('textos.oficina_de: debe incluir {nombre}');
  for (const [k, v] of Object.entries(t.paleta ?? {})) {
    if (!HEX.test(v ?? '')) errores.push(`paleta.${k}: debe ser un color #RRGGBB`);
    if (base && !(k in (base.paleta ?? {}))) errores.push(`paleta.${k}: no existe en el tema base`);
  }
  const p = t.personajes ?? {};
  for (const k of ['pieles', 'pelos']) {
    if (p[k] !== undefined && !(Array.isArray(p[k]) && p[k].length && p[k].every((c) => HEX.test(c)))) errores.push(`personajes.${k}: lista de colores #RRGGBB`);
  }
  if (p.peinados !== undefined && !(Array.isArray(p.peinados) && p.peinados.length && p.peinados.every((x) => PEINADOS.includes(x)))) {
    errores.push(`personajes.peinados: solo ${PEINADOS.join(', ')}`);
  }
  if (p.accesorios !== undefined && !(Array.isArray(p.accesorios) && p.accesorios.length && p.accesorios.every((x) => ACCESORIOS.includes(x)))) {
    errores.push(`personajes.accesorios: solo ${ACCESORIOS.join(', ')}`);
  }
  if (p.prendas !== undefined && !(Array.isArray(p.prendas) && p.prendas.length && p.prendas.every((x) => PRENDAS.includes(x)))) errores.push(`personajes.prendas: solo ${PRENDAS.join(', ')}`);
  if (p.saco !== undefined && !HEX.test(p.saco)) errores.push('personajes.saco: debe ser un color #RRGGBB');
  for (const k of Object.keys(p)) if (!['pieles', 'pelos', 'peinados', 'accesorios', 'prendas', 'saco'].includes(k)) errores.push(`personajes.${k}: clave desconocida`);
  if (t.escena !== undefined) {
    if (t.escena.centro !== undefined && !CENTROS.includes(t.escena.centro)) errores.push(`escena.centro: solo ${CENTROS.join(', ')}`);
    if (t.escena.estilo !== undefined && !ESTILOS.includes(t.escena.estilo)) errores.push(`escena.estilo: solo ${ESTILOS.join(', ')}`);
    for (const k of Object.keys(t.escena)) if (!['centro', 'estilo'].includes(k)) errores.push(`escena.${k}: clave desconocida`);
  }
  for (const k of Object.keys(t)) {
    if (!['id', 'nombre', 'descripcion', 'version', 'autor', 'licencia', ...SECCIONES].includes(k)) errores.push(`${k}: clave desconocida`);
  }
  return errores;
}

/** El tema base completo con lo que el tema elegido cambia encima. */
export function mezclarTema(base, tema) {
  const r = { ...base, ...tema };
  for (const s of SECCIONES) r[s] = { ...(base[s] ?? {}), ...(tema[s] ?? {}) };
  return r;
}

async function leerTema(dir, id) {
  const ruta = path.join(dir, id, 'tema.json');
  let texto;
  try {
    texto = await readFile(ruta, 'utf8');
  } catch {
    return null;
  }
  try {
    return JSON.parse(texto);
  } catch (e) {
    throw new Error(`El tema ${id} no es un JSON válido (${ruta}): ${e.message}`);
  }
}

/** Ids de los temas instalados en `dir`. */
export async function temasDisponibles(dir) {
  const entradas = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const ids = [];
  for (const e of entradas) if (e.isDirectory() && ID.test(e.name) && (await leerTema(dir, e.name).catch(() => null))) ids.push(e.name);
  return ids.sort();
}

/** Carga, valida y completa el tema `id`. Un error dice qué arreglar. */
export async function cargarTema(dir, id = TEMA_BASE) {
  const base = await leerTema(dir, TEMA_BASE);
  if (!base) throw new Error(`Falta el tema base: ${path.join(dir, TEMA_BASE, 'tema.json')}`);
  const errBase = validarTema(base);
  if (errBase.length) throw new Error(`El tema base tiene errores:\n - ${errBase.join('\n - ')}`);
  if (!id || id === TEMA_BASE) return base;
  const tema = await leerTema(dir, id);
  if (!tema) throw new Error(`No existe el tema «${id}». Temas instalados: ${(await temasDisponibles(dir)).join(', ')}.`);
  const errores = validarTema(tema, { base });
  if (tema.id !== id) errores.push(`id: dice «${tema.id}» pero la carpeta es «${id}»`);
  if (errores.length) throw new Error(`El tema «${id}» tiene errores:\n - ${errores.join('\n - ')}`);
  return mezclarTema(base, tema);
}
