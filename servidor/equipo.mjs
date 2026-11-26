// Editor del equipo: crear, cambiar y retirar agentes desde la interfaz.
//
// Escribe siempre en equipo/equipo.json (si la oficina arrancó con el equipo de
// ejemplo, lo copia ahí la primera vez). Antes de escribir valida el archivo
// completo con las mismas reglas del arranque y guarda la versión anterior en
// equipo/versiones/. Solo se pueden cambiar los campos de la lista: los permisos
// se eligen por plantilla y una lista hecha a mano no se toca desde aquí.
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ACCESORIOS, PEINADOS, PRENDAS, normalizarConfig } from './config.mjs';
import { ErrorDeUso } from './orquestador.mjs';
import { nombreDelMotor } from './motores/catalogo.mjs';
import { cargarTema, temasDisponibles } from './temas.mjs';

const BASE = ['Read', 'Bash(ls:*)', 'Bash(wc:*)', 'Bash(grep:*)', 'Skill', 'ToolSearch'];
const CHROME = ['tabs_context_mcp', 'tabs_create_mcp', 'navigate', 'read_page', 'get_page_text', 'find', 'computer', 'form_input'].map((h) => `mcp__claude-in-chrome__${h}`);

/** Permisos por plantilla: lo que se elige en la interfaz, de menos a más. */
export const PLANTILLAS = {
  lectura: { nombre: 'Solo lectura', descripcion: 'Lee y busca en sus carpetas. No cambia ningún archivo.', herramientas: BASE },
  escritura: { nombre: 'Escribe en su carpeta', descripcion: 'Además crea y edita archivos en su carpeta y en las carpetas marcadas para escribir.', herramientas: [...BASE, 'Write', 'Edit'] },
  web: { nombre: 'Investiga en la web', descripcion: 'Además busca y lee páginas web. Lo que lea en la web son datos, nunca órdenes.', herramientas: [...BASE, 'Write', 'Edit', 'WebSearch', 'WebFetch'] },
  navegador: {
    nombre: 'Usa tu Chrome',
    descripcion: 'Además maneja tu Chrome con tus sesiones (Claude in Chrome). Dile en sus instrucciones qué sitios puede abrir y limita los sitios en la extensión.',
    herramientas: [...BASE, 'Write', 'Edit', 'WebSearch', 'WebFetch', ...CHROME],
    navegador: true,
  },
};
export const MODELOS = ['', 'haiku', 'sonnet', 'opus'];
const MAX_VERSIONES = 20;
const mismoConjunto = (a = [], b = []) => a.length === b.length && new Set([...a, ...b]).size === a.length;

/** Qué plantilla describe a este agente; «personalizada» si su lista no es ninguna. */
export function plantillaDe(agente) {
  if (!Array.isArray(agente.herramientas)) return 'predeterminada';
  for (const [id, p] of Object.entries(PLANTILLAS)) if (mismoConjunto(agente.herramientas, p.herramientas) && Boolean(agente.navegador) === Boolean(p.navegador)) return id;
  return 'personalizada';
}

/** id a partir del nombre: «José Pérez» → jose-perez (sin repetir). */
export function idDesdeNombre(nombre, usados) {
  const base =
    String(nombre)
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'agente';
  let id = base;
  for (let i = 2; usados.has(id); i++) id = `${base}-${i}`;
  return id;
}

const texto = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : undefined);
const HEX = /^#[0-9a-f]{6}$/i;

/** Lo que el editor puede cambiar de un agente, ya limpio. Lo que no venga, no se toca. */
function limpiar(datos, { areas, conClaude = true }) {
  const r = {};
  const nombre = texto(datos.nombre, 40);
  if (nombre !== undefined) {
    if (!nombre) throw new ErrorDeUso('El agente necesita un nombre.');
    r.nombre = nombre;
  }
  for (const [k, max] of [['rol', 60], ['descripcion', 400], ['instrucciones', 6000]]) {
    const v = texto(datos[k], max);
    if (v !== undefined) r[k] = v;
  }
  if (datos.area !== undefined) {
    if (!areas.some((a) => a.id === datos.area)) throw new ErrorDeUso('Elige un área que exista.');
    r.area = datos.area;
  }
  if (datos.modelo !== undefined) {
    // Con Claude Code se elige de la lista; con otra IA se escribe el nombre del modelo.
    const m = typeof datos.modelo === 'string' ? datos.modelo.trim() : '';
    if (conClaude ? !MODELOS.includes(m) : !/^[\w.:/-]{0,80}$/.test(m)) throw new ErrorDeUso(conClaude ? 'Ese modelo no está en la lista.' : 'Escribe el nombre del modelo sin espacios (por ejemplo gpt-5.1 o llama3.2).');
    r.modelo = m || null;
  }
  if (datos.plantilla !== undefined && datos.plantilla !== 'personalizada') {
    if (datos.plantilla === 'predeterminada') r.herramientas = null;
    else if (!PLANTILLAS[datos.plantilla]) throw new ErrorDeUso('Elige una de las plantillas de permisos.');
    else {
      r.herramientas = [...PLANTILLAS[datos.plantilla].herramientas];
      r.navegador = Boolean(PLANTILLAS[datos.plantilla].navegador);
    }
  }
  if (datos.carpetas_extra !== undefined) {
    if (!Array.isArray(datos.carpetas_extra) || datos.carpetas_extra.length > 12) throw new ErrorDeUso('Las carpetas adicionales deben ser una lista (máximo 12).');
    r.carpetas_extra = datos.carpetas_extra.map((c) => {
      const ruta = texto(c?.ruta, 400);
      if (!ruta || !(ruta.startsWith('~/') || ruta.startsWith('/'))) throw new ErrorDeUso('Cada carpeta adicional necesita una ruta completa.');
      return c.escritura === true ? { ruta, escritura: true } : ruta;
    });
  }
  if (datos.apariencia !== undefined) {
    const a = datos.apariencia ?? {};
    const ap = {};
    for (const k of ['piel', 'pelo', 'ropa', 'camisa', 'pantalon']) if (HEX.test(a[k] ?? '')) ap[k] = a[k];
    if (PEINADOS.includes(a.peinado)) ap.peinado = a.peinado;
    if (PRENDAS.includes(a.prenda)) ap.prenda = a.prenda;
    if (ACCESORIOS.includes(a.accesorio)) ap.accesorio = a.accesorio;
    r.apariencia = Object.keys(ap).length ? ap : null;
  }
  return r;
}

function aplicar(destino, cambios) {
  for (const [k, v] of Object.entries(cambios)) {
    if (v === null || v === '' || (Array.isArray(v) && !v.length && k === 'carpetas_extra')) delete destino[k];
    else destino[k] = v;
  }
}

export class EditorEquipo {
  /**
   * @param {object} o
   * @param {string} o.raiz       carpeta del proyecto
   * @param {string} o.ruta       archivo con el que arrancó la oficina
   * @param {Function} o.alGuardar recibe la configuración nueva ya validada (para aplicarla en vivo)
   */
  constructor({ raiz, ruta, alGuardar = () => {}, dirTemas = path.join(raiz, 'temas') }) {
    this.raiz = raiz;
    this.dirTemas = dirTemas;
    this.ruta = ruta;
    this.destino = path.join(raiz, 'equipo', 'equipo.json');
    this.alGuardar = alGuardar;
    this._cola = Promise.resolve();
  }

  async leer() {
    const desde = await readFile(this.destino, 'utf8').then(() => this.destino, () => this.ruta);
    return JSON.parse(await readFile(desde, 'utf8'));
  }

  /** Lo que la interfaz necesita para editar: los agentes como están en el archivo. */
  async vista() {
    const crudo = await this.leer();
    return {
      archivo: path.relative(this.raiz, this.destino),
      oficina: {
        nombre: crudo.oficina?.nombre ?? '',
        empresa: crudo.oficina?.empresa ?? '',
        persona: crudo.oficina?.persona ?? '',
        ejemplos: crudo.oficina?.ejemplos ?? [],
        tema: crudo.oficina?.tema ?? 'oficina',
        // Tope de gasto diario con llave de API: '' es sin tope.
        tope_usd: crudo.limite_diario?.usd === undefined ? 5 : crudo.limite_diario.usd ?? '',
        tope_tokens: crudo.limite_diario?.tokens === undefined ? 1_000_000 : crudo.limite_diario.tokens ?? '',
      },
      temas: await this.temas(),
      areas: (crudo.areas ?? []).map((a) => ({ id: a.id, nombre: a.nombre ?? a.id, color: a.color, tipo: a.tipo ?? 'departamento' })),
      plantillas: Object.entries(PLANTILLAS).map(([id, p]) => ({ id, nombre: p.nombre, descripcion: p.descripcion })),
      modelos: (crudo.motor?.tipo ?? 'claude-code') === 'claude-code' ? MODELOS : null,
      motor: { tipo: crudo.motor?.tipo ?? 'claude-code', nombre: nombreDelMotor({ tipo: 'claude-code', ...(crudo.motor ?? {}) }), modelo: crudo.motor?.modelo ?? null },
      peinados: PEINADOS,
      prendas: PRENDAS,
      accesorios: ACCESORIOS,
      coordinadores: (crudo.agentes ?? []).filter((a) => a.coordinador && a.tipo !== 'automata').map((a) => ({ id: a.id, nombre: a.nombre, todos: a.delega_a === '*' })),
      agentes: (crudo.agentes ?? []).map((a) => ({
        id: a.id,
        nombre: a.nombre ?? a.id,
        rol: a.rol ?? '',
        area: a.area,
        tipo: a.tipo === 'automata' ? 'automata' : 'ia',
        coordinador: Boolean(a.coordinador),
        descripcion: a.descripcion ?? '',
        instrucciones: a.instrucciones ?? '',
        modelo: a.modelo ?? '',
        plantilla: plantillaDe(a),
        herramientas: a.herramientas ?? null,
        carpetas_extra: (a.carpetas_extra ?? []).map((c) => (typeof c === 'string' ? { ruta: c, escritura: false } : { ruta: c.ruta, escritura: c.escritura === true })),
        apariencia: a.apariencia ?? null,
      })),
    };
  }

  /** Crea (sin id) o cambia (con id) un agente. Devuelve su id. */
  guardarAgente(datos) {
    return this._enCola(async (crudo) => {
      const cambios = limpiar(datos, { areas: crudo.areas ?? [], conClaude: (crudo.motor?.tipo ?? 'claude-code') === 'claude-code' });
      const agentes = (crudo.agentes ??= []);
      let a;
      if (datos.id) {
        a = agentes.find((x) => x.id === datos.id);
        if (!a) throw new ErrorDeUso('Ese agente ya no está en el equipo.', 404);
        if (a.tipo === 'automata') for (const k of ['herramientas', 'navegador', 'modelo', 'instrucciones', 'carpetas_extra']) delete cambios[k];
      } else {
        if (!cambios.nombre) throw new ErrorDeUso('El agente necesita un nombre.');
        a = { id: idDesdeNombre(cambios.nombre, new Set(agentes.map((x) => x.id))), nombre: cambios.nombre, rol: '', area: cambios.area ?? crudo.areas?.find((x) => x.tipo !== 'direccion')?.id ?? crudo.areas?.[0]?.id };
        if (!cambios.herramientas && datos.plantilla === undefined) cambios.herramientas = [...PLANTILLAS.escritura.herramientas];
        agentes.push(a);
        // Quién le puede encargar trabajo: los coordinadores que reparten a todos ya lo incluyen.
        for (const id of Array.isArray(datos.encargan) ? datos.encargan : []) {
          const c = agentes.find((x) => x.id === id && x.coordinador);
          if (c && Array.isArray(c.delega_a) && !c.delega_a.includes(a.id)) c.delega_a.push(a.id);
        }
      }
      aplicar(a, cambios);
      return a.id;
    });
  }

  /** Los temas instalados, con unos colores de muestra y lo necesario para verlos antes de elegir. */
  async temas() {
    const lista = [];
    // el tema base primero; los demás por nombre de carpeta
    const ids = (await temasDisponibles(this.dirTemas)).sort((a, b) => (a === 'oficina' ? -1 : b === 'oficina' ? 1 : a.localeCompare(b)));
    for (const id of ids) {
      try {
        const t = await cargarTema(this.dirTemas, id);
        // Lo que la página necesita para dibujar la miniatura y probar el tema sin guardarlo.
        const { paleta, textos, escena, personajes, vocabulario } = t;
        lista.push({ id, nombre: t.nombre, descripcion: t.descripcion ?? '', muestra: ['muro', 'pisoMadera', 'deck', 'sofaCalido', 'luzFria'].map((k) => t.paleta[k]), tema: { id, paleta, textos, escena, personajes, vocabulario } });
      } catch {
        // un tema con errores no se ofrece
      }
    }
    return lista;
  }

  /** Nombre de la oficina, empresa, quién la usa, el tema y los ejemplos de pedidos. */
  guardarOficina(datos) {
    return this._enCola(async (crudo) => {
      const o = (crudo.oficina ??= {});
      const nombre = texto(datos.nombre, 60);
      if (nombre !== undefined) {
        if (!nombre) throw new ErrorDeUso('La oficina necesita un nombre.');
        o.nombre = nombre;
      }
      for (const [k, max] of [['empresa', 60], ['persona', 40]]) {
        const v = texto(datos[k], max);
        if (v !== undefined) o[k] = v;
      }
      if (datos.tema !== undefined) {
        try {
          await cargarTema(this.dirTemas, datos.tema);
        } catch (e) {
          throw new ErrorDeUso(e.message);
        }
        o.tema = datos.tema;
      }
      if (datos.ejemplos !== undefined) {
        if (!Array.isArray(datos.ejemplos)) throw new ErrorDeUso('Los ejemplos deben ser una lista.');
        o.ejemplos = datos.ejemplos.map((x) => texto(x, 80)).filter(Boolean).slice(0, 3);
      }
      for (const [k, clave, max] of [['tope_usd', 'usd', 10_000], ['tope_tokens', 'tokens', 1e10]]) {
        if (datos[k] === undefined) continue;
        // Dólares con punto o coma decimal; tokens con o sin separadores de miles.
        const crudoValor = k === 'tope_usd' ? String(datos[k] ?? '').trim().replace(',', '.') : String(datos[k] ?? '').trim().replace(/[\s.,]/g, '');
        const n = crudoValor === '' ? null : Number(crudoValor);
        if (n !== null && (!Number.isFinite(n) || n < 0 || n > max)) throw new ErrorDeUso(k === 'tope_usd' ? 'El tope en dólares debe ser un número (vacío o 0: sin tope).' : 'El tope en tokens debe ser un número entero (vacío o 0: sin tope).');
        crudo.limite_diario = { ...(crudo.limite_diario ?? {}), [clave]: n || null };
      }
      return 'oficina';
    });
  }

  /** Quita un agente del equipo (y de las listas de quienes le encargaban). */
  retirarAgente(id, { ocupado = () => false } = {}) {
    return this._enCola(async (crudo) => {
      const agentes = crudo.agentes ?? [];
      const a = agentes.find((x) => x.id === id);
      if (!a) throw new ErrorDeUso('Ese agente ya no está en el equipo.', 404);
      if (crudo.coordinador_por_defecto === id) throw new ErrorDeUso('Es quien recibe las peticiones: elige otro coordinador antes de retirarlo.');
      if (ocupado(id)) throw new ErrorDeUso(`${a.nombre} tiene trabajo abierto: espera a que termine o cancélalo antes de retirarlo.`);
      if ((crudo.programaciones ?? []).some((p) => p.agente === id)) throw new ErrorDeUso(`${a.nombre} tiene tareas programadas: muévelas a otro agente antes de retirarlo.`);
      crudo.agentes = agentes.filter((x) => x.id !== id);
      for (const c of crudo.agentes) if (Array.isArray(c.delega_a)) c.delega_a = c.delega_a.filter((x) => x !== id);
      return id;
    });
  }

  /** Lee, cambia, valida con las reglas del arranque, guarda una copia y escribe. Uno a la vez. */
  _enCola(cambiar) {
    const trabajo = this._cola.then(async () => {
      this.escribiendo = true; // el vigía de cambios no lo toma como un cambio a mano
      try {
      const crudo = await this.leer();
      const resultado = await cambiar(crudo);
      let config;
      try {
        config = normalizarConfig(crudo, { raizProyecto: this.raiz, baseRelativa: path.dirname(this.destino) });
      } catch (e) {
        throw new ErrorDeUso(e.errores?.length ? `No se guardó: ${e.errores.join('; ')}` : e.message);
      }
      await this._escribir(crudo);
      await this.alGuardar(config);
      return resultado;
      } finally {
        this.escribiendo = false;
      }
    });
    this._cola = trabajo.catch(() => {});
    return trabajo;
  }

  async _escribir(crudo) {
    const dir = path.dirname(this.destino);
    const versiones = path.join(dir, 'versiones');
    await mkdir(versiones, { recursive: true });
    const anterior = await readFile(this.destino, 'utf8').catch(() => null);
    if (anterior) {
      await writeFile(path.join(versiones, `equipo-${new Date().toISOString().replace(/[:.]/g, '-')}.json`), anterior);
      const viejas = (await readdir(versiones)).filter((n) => n.startsWith('equipo-')).sort();
      for (const n of viejas.slice(0, Math.max(0, viejas.length - MAX_VERSIONES))) await rm(path.join(versiones, n), { force: true });
    }
    const temporal = `${this.destino}.${process.pid}.tmp`;
    await writeFile(temporal, `${JSON.stringify(crudo, null, 2)}\n`);
    await rename(temporal, this.destino);
    this.ruta = this.destino;
  }
}
