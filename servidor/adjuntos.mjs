// Adjuntos de la conversación: imágenes y archivos que la persona sube, y
// carpetas de su Mac que señala para que los agentes las lean.
//
// - Las imágenes y archivos se guardan en espacios/adjuntos/<fecha>/ y los
//   agentes los abren con Read (Claude Code ve las imágenes).
// - Las carpetas no se copian: se pasan a la sesión con --add-dir. Solo se
//   aceptan carpetas dentro de la carpeta personal, sin partes ocultas
//   (nada de ~/.ssh, ~/.config…) y fuera de ~/Library.
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, realpath, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const MAX_ADJUNTO = 20 * 1024 * 1024;
export const MAX_ADJUNTOS = 10;

const TIPOS = {
  'image/png': ['imagen', '.png'],
  'image/jpeg': ['imagen', '.jpg'],
  'image/gif': ['imagen', '.gif'],
  'image/webp': ['imagen', '.webp'],
  'application/pdf': ['archivo', '.pdf'],
  'text/plain': ['archivo', '.txt'],
  'text/markdown': ['archivo', '.md'],
  'text/csv': ['archivo', '.csv'],
  'application/json': ['archivo', '.json'],
};

export class ErrorAdjunto extends Error {
  constructor(mensaje, codigo = 400) {
    super(mensaje);
    this.codigo = codigo;
  }
}

const seguro = (nombre) =>
  String(nombre ?? '')
    .normalize('NFC')
    .replace(/[/\\\0:*?"<>|]+/g, '-')
    .replace(/^[.\s-]+/, '')
    .trim()
    .slice(0, 80) || 'adjunto';

export function tiposAceptados() {
  return Object.keys(TIPOS);
}

/** Guarda un archivo subido y devuelve cómo se adjunta. */
export async function guardarAdjunto({ base, nombre, tipo, datos }) {
  const mime = String(tipo ?? '').split(';')[0].trim().toLowerCase();
  const conocido = TIPOS[mime];
  if (!conocido) throw new ErrorAdjunto('Ese tipo de archivo no se puede adjuntar. Sirven imágenes (PNG, JPG, GIF, WebP), PDF y texto.', 415);
  if (!datos?.length) throw new ErrorAdjunto('El archivo está vacío.');
  if (datos.length > MAX_ADJUNTO) throw new ErrorAdjunto('El archivo pasa de 20 MB.', 413);
  const [clase, extension] = conocido;
  let limpio = seguro(nombre);
  if (path.extname(limpio).toLowerCase() !== extension && !(extension === '.jpg' && /\.jpe?g$/i.test(limpio))) limpio += extension;
  const dia = new Date().toISOString().slice(0, 10);
  const carpeta = path.join(base, dia);
  await mkdir(carpeta, { recursive: true });
  const ruta = path.join(carpeta, `${randomUUID().slice(0, 8)}-${limpio}`);
  await writeFile(ruta, datos);
  return { tipo: clase, ruta, nombre: limpio, bytes: datos.length };
}

function dentro(ruta, raiz) {
  const r = path.relative(raiz, ruta);
  return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
}

async function carpetaPermitida(ruta, casa) {
  let real;
  try {
    real = await realpath(ruta.replace(/^~(?=$|\/)/, casa));
  } catch {
    throw new ErrorAdjunto(`No encontré la carpeta ${ruta}.`);
  }
  const casaReal = await realpath(casa).catch(() => casa);
  if (!dentro(real, casaReal)) throw new ErrorAdjunto('Solo se pueden adjuntar carpetas dentro de tu carpeta personal.');
  const partes = path.relative(casaReal, real).split(path.sep).filter(Boolean);
  if (partes.some((p) => p.startsWith('.')) || partes[0] === 'Library') throw new ErrorAdjunto('Esa carpeta es del sistema o está oculta: no se puede adjuntar.');
  const info = await stat(real);
  if (!info.isDirectory()) throw new ErrorAdjunto(`${ruta} no es una carpeta.`);
  return real;
}

/**
 * Revisa lo que llega del navegador: los archivos tienen que estar en la
 * carpeta de adjuntos de la oficina y las carpetas, donde se permiten.
 */
export async function validarAdjuntos(lista, { base, casa = os.homedir() }) {
  if (!lista) return [];
  if (!Array.isArray(lista)) throw new ErrorAdjunto('Los adjuntos no son válidos.');
  if (lista.length > MAX_ADJUNTOS) throw new ErrorAdjunto(`Máximo ${MAX_ADJUNTOS} adjuntos por mensaje.`);
  const salida = [];
  for (const a of lista) {
    if (a?.tipo === 'carpeta') {
      const ruta = await carpetaPermitida(String(a.ruta ?? ''), casa);
      salida.push({ tipo: 'carpeta', ruta, nombre: path.basename(ruta) });
      continue;
    }
    if (a?.tipo !== 'imagen' && a?.tipo !== 'archivo') throw new ErrorAdjunto('Adjunto de tipo desconocido.');
    const ruta = path.resolve(String(a.ruta ?? ''));
    if (!dentro(ruta, path.resolve(base))) throw new ErrorAdjunto('Ese archivo no se subió por la oficina.');
    try {
      if (!(await stat(ruta)).isFile()) throw new Error();
    } catch {
      throw new ErrorAdjunto(`Ya no existe el adjunto ${path.basename(ruta)}.`);
    }
    salida.push({ tipo: a.tipo, ruta, nombre: seguro(a.nombre || path.basename(ruta)) });
  }
  return salida;
}

/** Para el selector de carpetas: las subcarpetas visibles de una carpeta permitida. */
export async function listarCarpetas(ruta, casa = os.homedir()) {
  const real = await carpetaPermitida(ruta || casa, casa);
  const casaReal = await realpath(casa).catch(() => casa);
  const entradas = await readdir(real, { withFileTypes: true }).catch(() => []);
  const carpetas = entradas
    .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !(real === casaReal && e.name === 'Library'))
    .map((e) => ({ nombre: e.name, ruta: path.join(real, e.name) }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
    .slice(0, 300);
  return { ruta: real, corta: real === casaReal ? '~' : `~/${path.relative(casaReal, real)}`, padre: real === casaReal ? null : path.dirname(real), carpetas };
}

/** Las carpetas que la sesión de un agente necesita para ver los adjuntos. */
export function carpetasDeAdjuntos(adjuntos = []) {
  return [...new Set(adjuntos.map((a) => (a.tipo === 'carpeta' ? a.ruta : path.dirname(a.ruta))))];
}

/** Cómo se le cuentan los adjuntos a un agente. */
export function textoAdjuntos(adjuntos = [], persona = 'quien usa la oficina') {
  if (!adjuntos.length) return [];
  return [
    '',
    `## Adjuntos de ${persona}`,
    ...adjuntos.map((a) =>
      a.tipo === 'imagen'
        ? `- Imagen «${a.nombre}»: ${a.ruta}. Ábrela con Read para verla antes de trabajar.`
        : a.tipo === 'carpeta'
          ? `- Carpeta «${a.nombre}»: ${a.ruta}. Puedes leer lo que hay dentro; es de solo lectura, así que si el pedido exige cambiar algo ahí, deja el cambio listo en tu carpeta y explica dónde va.`
          : `- Archivo «${a.nombre}»: ${a.ruta}. Léelo con Read.`,
    ),
  ];
}
