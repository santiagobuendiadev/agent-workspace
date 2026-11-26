// El corazón de la oficina: guarda las tareas, decide quién trabaja en qué,
// crea las subtareas cuando un coordinador reparte trabajo, vuelve a llamar
// al coordinador cuando su equipo termina, mueve el documento de una tarea
// en cadena de un agente al siguiente y pone a trabajar a los autómatas.
//
// Eventos que emite (los consume el servidor y los manda al navegador):
//   'tarea'      → tarea creada o cambiada (resumen)
//   'agente'     → cambió el estado de un agente
//   'actividad'  → { tarea, agente, entrada } algo que hizo un agente
//   'traspaso'   → { tipo: 'encargo' | 'entrega', de, a, tarea, titulo }
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import { appendFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { construirPrompt, construirSistema, leerDelegacion, leerDevolucion, leerPregunta, partirPregunta, puedeDelegar } from './prompts.mjs';
import { PROHIBIDAS_EN_ENSAYO, guardarEnsayo, herramientasDeEnsayo, medir } from './ensayo.mjs';
import { carpetasDeAdjuntos } from './adjuntos.mjs';

/** true si `hija` es `madre` o está dentro de ella. */
function dentroDe(hija, madre) {
  if (!hija || !madre) return false;
  const r = path.relative(path.resolve(madre), path.resolve(hija));
  return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
}
const esCarpeta = (ruta) => {
  try {
    return statSync(ruta).isDirectory();
  } catch {
    return false;
  }
};
const existeCarpeta = (ruta) => stat(ruta).then((s) => s.isDirectory(), () => false);

const TERMINALES = new Set(['hecha', 'fallida', 'cancelada']);
const MAX_ACTIVIDAD = 300;
const ACTIVIDAD_EN_RESUMEN = 30;
export const PRIORIDADES = ['urgente', 'normal', 'baja'];
const RANGO = { urgente: 0, normal: 1, baja: 2 };
const MAX_PARTICIPANTES = 8;
// Una pregunta por vez (es una conversación), hasta tres veces por encargo.
export const MAX_PREGUNTAS = 3;
const PASADO = {
  Read: 'Leyó',
  Grep: 'Buscó',
  Glob: 'Buscó archivos',
  Write: 'Escribió',
  Edit: 'Editó',
  MultiEdit: 'Editó',
  NotebookEdit: 'Editó',
  WebSearch: 'Buscó en la web',
  WebFetch: 'Consultó',
  Skill: 'Cargó su skill',
  Bash: 'Ejecutó',
  TodoWrite: 'Actualizó su plan',
  Task: 'Lanzó un ayudante',
};
const EDITAN = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const PREFIJO_FALLA_PREVIA = 'No se pudo hacer porque falló una tarea previa';

function idCorto() {
  return randomUUID().replace(/-/g, '').slice(0, 12);
}

function tituloDesde(texto) {
  const linea = String(texto).trim().split('\n')[0].replace(/\s+/g, ' ');
  return linea.length > 80 ? `${linea.slice(0, 77)}…` : linea;
}

function slug(texto) {
  return (
    String(texto)
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'documento'
  );
}

const leerSiExiste = (ruta) => readFile(ruta, 'utf8').catch(() => '');

export class Orquestador extends EventEmitter {
  constructor({ config, almacen, motor, historial = null, ahora = () => Date.now() }) {
    super();
    this.config = config;
    this.almacen = almacen;
    this.motor = motor;
    this.historial = historial;
    this.ahora = ahora;
    this.agentesPorId = new Map(config.agentes.map((a) => [a.id, a]));
    this.areasPorId = new Map(config.areas.map((a) => [a.id, a]));
    this.estadoAgentes = new Map(config.agentes.map((a) => [a.id, { estado: 'libre', tarea: null, detalle: null, desde: ahora() }]));
    this.ejecuciones = new Map();
    this._colasAutomatas = new Map();
    // Órdenes de descanso vigentes; se guardan para que sobrevivan a un reinicio.
    this.pausas = { oficina: false, areas: [], agentes: [], ...(almacen.meta.pausas ?? {}) };
    almacen.meta.pausas = this.pausas;
    this._programado = false;
    this._detenido = false;
  }

  get tareas() {
    return this.almacen.tareas;
  }

  /** Al arrancar: lo que quedó a medias vuelve a la cola. */
  recuperar() {
    const viejas = [...this.tareas.values()].sort((a, b) => a.creada - b.creada);
    for (const t of viejas) {
      // Tareas guardadas por versiones anteriores: se completan los campos nuevos.
      t.ronda ??= 1;
      t.respuestas ??= [];
      t.cambios ??= [];
      t.entregas ??= [];
      t.archivos ??= [];
      t.trabajo_ms ??= t.terminada && t.iniciada ? t.terminada - t.iniciada : 0;
      t.pregunta ??= null;
      t.devoluciones ??= [];
      if (!t.padre && t.estado === 'hecha' && t.revision === undefined) t.revision = 'aprobada';
      t.revision ??= null;
      if (!t.folio) {
        const padre = this.tareas.get(t.padre);
        if (!padre) t.folio = this._nuevoFolio();
        else if (t.tipo === 'consolidacion') t.folio = padre.folio;
        else t.folio = `${padre.folio}.${padre.hijas.filter((h) => this.tareas.get(h)?.tipo !== 'consolidacion').indexOf(t.id) + 1}`;
      }
    }
    for (const t of this.tareas.values()) {
      t.prioridad ??= 'normal';
      t.orden ??= t.creada;
      if (t.estado === 'en_curso') {
        t.estado = 'pendiente';
        this._anotar(t, { tipo: 'aviso', texto: 'La oficina se reinició mientras se trabajaba; vuelve a la cola.' }, false);
      }
      if (!TERMINALES.has(t.estado) && t.tipo !== 'cadena' && !this.agentesPorId.has(t.agente)) {
        this._cerrar(t, 'fallida', { error: `El agente "${t.agente}" ya no existe en la configuración.` }, false);
      }
    }
    for (const a of this.config.agentes) this._liberar(a.id);
    this.almacen.guardarPronto();
    this.programar();
  }

  // ---------------------------------------------------------------- API pública

  // adjuntos: ya validados (servidor/adjuntos.mjs, validarAdjuntos).
  crearPeticion({ texto, agente, titulo, prioridad = 'normal', programacion = null, ensayo = false, adjuntos = [] }) {
    const instrucciones = String(texto ?? '').trim();
    if (!instrucciones) throw new ErrorDeUso('La petición está vacía.');
    if (instrucciones.length > 20000) throw new ErrorDeUso('La petición es demasiado larga (máximo 20.000 caracteres).');
    this._exigirPresupuesto();
    // «Carla, revisa…» va directo a Carla: no hace falta que quien coordina lo lea para reenviarlo.
    const porNombre = !agente || agente === this.config.coordinador_por_defecto ? this._destinoPorNombre(instrucciones) : null;
    const destino = porNombre || agente || this.config.coordinador_por_defecto;
    this._exigirAgenteIa(destino);
    const t = this._crearTarea({
      tipo: 'peticion',
      titulo: titulo?.trim() ? String(titulo).trim().slice(0, 140) : tituloDesde(instrucciones),
      instrucciones,
      agente: destino,
      creada_por: 'usuario',
      profundidad: 0,
      prioridad: this._prioridad(prioridad),
      programacion,
      ensayo: Boolean(ensayo),
    });
    if (adjuntos.length) {
      t.adjuntos = adjuntos;
      this._anotar(t, { tipo: 'estado', texto: `Adjuntaste ${adjuntos.map((a) => a.nombre).join(', ')}.` });
    }
    if (t.ensayo) this._anotar(t, { tipo: 'estado', texto: 'Ensayo: trabajan de verdad, pero no producen, no publican y no cambian archivos.' });
    if (porNombre && porNombre !== this.config.coordinador_por_defecto) {
      this._anotar(t, { tipo: 'estado', texto: `Va directo a ${this.agentesPorId.get(porNombre).nombre}: la petición empieza con su nombre.` });
    }
    this.emit('traspaso', { tipo: 'encargo', de: null, a: destino, tarea: t.id, titulo: t.titulo });
    this.programar();
    return t;
  }

  /** El agente de IA cuyo nombre (completo o el primero) abre el texto, seguido de coma o dos puntos. */
  _destinoPorNombre(texto) {
    const norma = (x) => String(x).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const inicio = norma(texto).match(/^([^,:\n]{2,40})\s*[,:]/)?.[1]?.trim();
    if (!inicio) return null;
    const candidatos = new Map();
    for (const a of this.agentesPorId.values()) {
      if (a.tipo !== 'ia') continue;
      const completo = norma(a.nombre);
      const primero = completo.split(/\s+/)[0];
      for (const n of new Set([completo, primero.length >= 3 && !primero.endsWith('.') ? primero : null])) {
        if (!n) continue;
        candidatos.set(n, candidatos.has(n) && candidatos.get(n) !== a.id ? null : a.id);
      }
    }
    return candidatos.get(inicio) ?? null;
  }

  /** Varias tareas para el mismo agente de una vez (una por texto). */
  crearVarias({ textos, agente, prioridad, ensayo = false, adjuntos = [] }) {
    const lista = (Array.isArray(textos) ? textos : []).map((x) => String(x ?? '').trim()).filter(Boolean);
    if (!lista.length) throw new ErrorDeUso('No hay tareas para crear.');
    if (lista.length > 30) throw new ErrorDeUso('Máximo 30 tareas de una vez.');
    return lista.map((texto) => this.crearPeticion({ texto, agente, prioridad, ensayo, adjuntos }));
  }

  /** Tarea colaborativa: los participantes trabajan uno tras otro sobre el mismo documento. */
  async crearCadena({ titulo, instrucciones, participantes, prioridad = 'normal' }) {
    this._exigirPresupuesto();
    const texto = String(instrucciones ?? '').trim();
    if (!texto) throw new ErrorDeUso('Escribe qué hay que hacer en la cadena.');
    const lista = Array.isArray(participantes) ? participantes.map(String) : [];
    if (lista.length < 2) throw new ErrorDeUso('Una cadena necesita al menos dos participantes.');
    if (lista.length > MAX_PARTICIPANTES) throw new ErrorDeUso(`Máximo ${MAX_PARTICIPANTES} participantes.`);
    for (const id of lista) this._exigirAgenteIa(id);
    const nombre = String(titulo ?? '').trim().slice(0, 140) || tituloDesde(texto);
    const prio = this._prioridad(prioridad);

    const id = idCorto();
    const carpeta = path.join(this.config.carpeta_trabajo_base, 'colaborativas', `${slug(nombre)}-${id}`);
    const documento = path.join(carpeta, 'documento.md');
    await mkdir(carpeta, { recursive: true });
    await writeFile(documento, `# ${nombre}\n\n> ${texto.replace(/\n/g, '\n> ')}\n`);

    const padre = this._crearTarea({
      id,
      tipo: 'cadena',
      titulo: nombre,
      instrucciones: texto,
      agente: lista[0],
      creada_por: 'usuario',
      profundidad: 0,
      prioridad: prio,
      participantes: lista,
      documento,
    });
    this._crearPasos(padre);
    this.programar();
    return padre;
  }

  // ---------------------------------------------------------------- historial

  _arbolDe(raiz) {
    return [raiz, ...[...this.tareas.values()].filter((t) => t.raiz === raiz.id && t.id !== raiz.id).sort((a, b) => a.creada - b.creada)];
  }

  _cerradaDelTodo(t) {
    return !t.padre && TERMINALES.has(t.estado) && !(t.estado === 'hecha' && t.revision === 'pendiente');
  }

  /** Saca del tablero una petición cerrada y la guarda en el archivo. */
  async archivar(id) {
    const t = this._tarea(id);
    if (!this.historial) throw new ErrorDeUso('El historial no está disponible.');
    if (t.padre) throw new ErrorDeUso('Se archiva la petición completa, no sus encargos.');
    if (!TERMINALES.has(t.estado)) throw new ErrorDeUso('Solo se archivan peticiones cerradas.');
    if (t.estado === 'hecha' && t.revision === 'pendiente') throw new ErrorDeUso('Primero aprueba la entrega o pide cambios.');
    const arbol = this._arbolDe(t);
    const nombres = [...new Set(arbol.map((x) => this.agentesPorId.get(x.agente)?.nombre ?? x.agente))].join(' ');
    await this.historial.archivar(arbol, nombres);
    for (const x of arbol) this.tareas.delete(x.id);
    this.almacen.guardarPronto();
    this.emit('borradas', { ids: arbol.map((x) => x.id), motivo: 'archivo' });
    return arbol.length;
  }

  /** Archiva lo que lleva cerrado más de `dias`. Devuelve cuántas peticiones archivó. */
  async archivarViejas(dias = this.config.historial?.archivar_dias ?? 7) {
    if (!this.historial || !dias) return 0;
    const limite = this.ahora() - dias * 86400_000;
    let n = 0;
    for (const t of [...this.tareas.values()]) {
      if (!this._cerradaDelTodo(t) || (t.terminada ?? 0) > limite) continue;
      await this.archivar(t.id);
      n += 1;
    }
    return n;
  }

  /**
   * Saca del tablero de una vez todas las peticiones cerradas y revisadas.
   * Con aprobarPendientes, antes aprueba las entregas que esperaban revisión.
   */
  async archivarCerradas({ aprobarPendientes = false } = {}) {
    if (!this.historial) throw new ErrorDeUso('El historial no está disponible.');
    let n = 0;
    for (const t of [...this.tareas.values()]) {
      if (t.padre || !this.tareas.has(t.id)) continue;
      if (aprobarPendientes && t.estado === 'hecha' && t.revision === 'pendiente') this.aprobar(t.id);
      if (!this._cerradaDelTodo(t)) continue;
      await this.archivar(t.id);
      n += 1;
    }
    return n;
  }

  // Copia completa de cada entrega: quien sigue en la cadena recibe el texto
  // recortado si es muy largo, con esta ruta para leerlo entero.
  _guardarEntrega(t) {
    if (!this.config.carpeta_trabajo_base) return;
    const ruta = path.join(this.config.carpeta_trabajo_base, 'entregas', `${t.folio}.md`);
    t.archivo_entrega = ruta;
    mkdir(path.dirname(ruta), { recursive: true })
      .then(() => writeFile(ruta, `# ${t.folio} ${t.titulo}\n\n${this.agentesPorId.get(t.agente)?.nombre ?? t.agente}\n\n${t.resultado}\n`))
      .catch(() => {});
  }

  // Los adjuntos viven en la petición: todo su equipo los ve.
  _sumarAdjuntos(t, adjuntos) {
    if (!adjuntos?.length) return;
    const raiz = t.padre ? this.tareas.get(t.raiz) ?? t : t;
    const ya = new Set((raiz.adjuntos ?? []).map((a) => a.ruta));
    raiz.adjuntos = [...(raiz.adjuntos ?? []), ...adjuntos.filter((a) => !ya.has(a.ruta))].slice(-30);
    this._anotar(raiz, { tipo: 'estado', texto: `Adjuntaste ${adjuntos.map((a) => a.nombre).join(', ')}.` });
  }

  /** Sesiones, turnos, tokens, modelo y costo de una corrida del motor (también si falló). */
  _anotarUso(t, salida) {
    if (!salida) return;
    if (salida.sesion) t.sesion = salida.sesion;
    t.sesiones = (t.sesiones ?? 0) + 1;
    if (typeof salida?.turnos === 'number') t.turnos = (t.turnos ?? 0) + salida.turnos;
    if (salida?.tokens) {
      t.tokens ??= { entrada: 0, salida: 0, cache_leida: 0, cache_creada: 0 };
      for (const k of Object.keys(t.tokens)) t.tokens[k] += salida.tokens[k] ?? 0;
    }
    if (salida?.modelo) t.modelo = salida.modelo;
    if (typeof salida?.costo === 'number') t.costo_usd = (t.costo_usd ?? 0) + salida.costo;
    this._sumarGasto(salida);
    // Lo que Claude Code le negó: queda en el historial, para ajustar permisos o ver un intento raro.
    if (salida?.denegaciones?.length) {
      t.denegaciones = [...(t.denegaciones ?? []), ...salida.denegaciones].slice(-30);
      const lista = salida.denegaciones.slice(0, 5).map((d) => `${d.herramienta}${d.detalle ? ` (${d.detalle})` : ''}`).join('; ');
      this._anotar(t, { tipo: 'aviso', texto: `${this.motor.etiqueta ?? 'El motor'} le negó ${salida.denegaciones.length === 1 ? 'una acción' : `${salida.denegaciones.length} acciones`}: ${lista}${salida.denegaciones.length > 5 ? '…' : ''}` });
    }
  }

  /** Tiempos, sesiones, tokens y costo de una petición y de cada agente que trabajó en ella. */
  medicion(id) {
    const t = this._tarea(id);
    const raiz = t.padre ? this.tareas.get(t.raiz) ?? t : t;
    return medir(raiz, this.tareas, this.agentesPorId, this.ahora());
  }

  _guardarEnsayo(raiz) {
    // Se espera un instante para que el cierre termine de registrarse (consolidación, entregas).
    setTimeout(() => {
      if (!this.tareas.has(raiz.id)) return;
      guardarEnsayo({ carpetaBase: this.config.carpeta_trabajo_base, raiz, tareas: this.tareas, agentesPorId: this.agentesPorId, ahora: this.ahora() })
        .then(({ carpeta }) => {
          raiz.carpeta_ensayo = carpeta;
          this._anotar(raiz, { tipo: 'estado', texto: `Medición guardada en ${carpeta}.` });
        })
        .catch((e) => this._anotar(raiz, { tipo: 'aviso', texto: `No se pudo guardar la medición del ensayo: ${e.message}` }));
    }, 50).unref?.();
  }

  /**
   * Borra para siempre todas las peticiones cerradas del tablero (revisadas o no).
   * No toca los archivos que escribieron los agentes.
   */
  async eliminarCerradas() {
    let n = 0;
    for (const t of [...this.tareas.values()]) {
      if (t.padre || !this.tareas.has(t.id) || !TERMINALES.has(t.estado)) continue;
      await this.eliminar(t.id);
      n += 1;
    }
    // Los folios no vuelven a empezar: archivos, entregas y ensayos se nombran
    // con el folio, y repetir uno mezclaría trabajos distintos.
    this.almacen.guardarPronto();
    return n;
  }

  /** Borra para siempre una petición cerrada, esté en el tablero o en el archivo. No toca los archivos que escribieron los agentes. */
  async eliminar(id) {
    const t = this.tareas.get(id);
    if (!t) {
      if (this.historial?.indice.has(id)) {
        await this.historial.eliminar(id);
        this.emit('borradas', { ids: [id], motivo: 'eliminada' });
        return 1;
      }
      throw new ErrorDeUso('No existe esa petición.', 404);
    }
    if (t.padre) throw new ErrorDeUso('Se elimina la petición completa, no sus encargos.');
    if (!TERMINALES.has(t.estado)) throw new ErrorDeUso('Está en marcha: cancélala primero y luego elimínala.');
    const arbol = this._arbolDe(t);
    for (const x of arbol) this.tareas.delete(x.id);
    this.almacen.guardarPronto();
    this.emit('borradas', { ids: arbol.map((x) => x.id), motivo: 'eliminada' });
    return arbol.length;
  }

  /** Peticiones cerradas (del tablero y del archivo), de la más reciente a la más antigua. */
  historia({ q = '', pagina = 0, tamano = 30 } = {}) {
    const busca = String(q).trim().toLowerCase();
    const vivas = [...this.tareas.values()].filter((t) => !t.padre && TERMINALES.has(t.estado)).map((t) => ({
      id: t.id,
      folio: t.folio,
      titulo: t.titulo,
      agente: t.agente,
      tipo: t.tipo,
      estado: t.estado,
      revision: t.revision ?? null,
      creada: t.creada,
      terminada: t.terminada,
      ronda: t.ronda ?? 1,
      archivada: false,
      texto: `${t.folio} ${t.titulo} ${t.instrucciones} ${this.agentesPorId.get(t.agente)?.nombre ?? ''}`.toLowerCase(),
    }));
    const archivadas = this.historial ? [...this.historial.indice.values()].map((e) => ({ ...e, archivada: true })) : [];
    const todas = [...vivas, ...archivadas].filter((e) => !busca || busca.split(/\s+/).every((palabra) => e.texto.includes(palabra))).sort((a, b) => (b.terminada ?? 0) - (a.terminada ?? 0));
    const p = Math.max(0, Number(pagina) || 0);
    const n = Math.min(100, Math.max(1, Number(tamano) || 30));
    return { total: todas.length, pagina: p, items: todas.slice(p * n, p * n + n).map(({ texto, mes, ...e }) => e) };
  }

  async leerArchivada(id) {
    const tareas = await this.historial?.leer(id);
    if (!tareas) throw new ErrorDeUso('No existe esa petición en el archivo.', 404);
    return tareas.map((t) => ({ ...t, archivada: true }));
  }

  estaPausado(agenteId) {
    const a = this.agentesPorId.get(agenteId);
    return Boolean(a) && (this.pausas.oficina || this.pausas.areas.includes(a.area) || this.pausas.agentes.includes(agenteId));
  }

  /**
   * Órdenes a la oficina, a un área o a un agente:
   *   descansar → terminan lo que hacen y no empiezan nada nuevo
   *   detener   → además se interrumpe lo que está en curso y vuelve a la fila
   *   reanudar  → vuelven al trabajo
   */
  ordenar({ orden, alcance = 'oficina', id = null }) {
    if (!['descansar', 'detener', 'reanudar'].includes(orden)) throw new ErrorDeUso('Orden desconocida (usa descansar, detener o reanudar).');
    let afectados;
    if (alcance === 'oficina') afectados = this.config.agentes;
    else if (alcance === 'area') {
      if (!this.areasPorId.has(id)) throw new ErrorDeUso('No existe esa área.');
      afectados = this.config.agentes.filter((a) => a.area === id);
    } else if (alcance === 'agente') {
      if (!this.agentesPorId.has(id)) throw new ErrorDeUso('No existe ese agente.');
      afectados = [this.agentesPorId.get(id)];
    } else throw new ErrorDeUso('Alcance desconocido (usa oficina, area o agente).');

    const p = this.pausas;
    if (orden === 'reanudar') {
      if (alcance === 'oficina') Object.assign(p, { oficina: false, areas: [], agentes: [] });
      else if (p.oficina) throw new ErrorDeUso('Toda la oficina está en descanso: reanúdala completa.');
      else if (alcance === 'area') {
        p.areas = p.areas.filter((x) => x !== id);
        p.agentes = p.agentes.filter((x) => this.agentesPorId.get(x)?.area !== id);
      } else {
        if (p.areas.includes(this.agentesPorId.get(id).area)) throw new ErrorDeUso('Su área entera está en descanso: reanuda el área.');
        p.agentes = p.agentes.filter((x) => x !== id);
      }
    } else if (alcance === 'oficina') p.oficina = true;
    else if (alcance === 'area' && !p.areas.includes(id)) p.areas.push(id);
    else if (alcance === 'agente' && !p.agentes.includes(id)) p.agentes.push(id);

    let detenidas = 0;
    if (orden === 'detener') {
      const ids = new Set(afectados.map((a) => a.id));
      for (const [tareaId, control] of this.ejecuciones) {
        const t = this.tareas.get(tareaId);
        if (!t || !ids.has(t.agente)) continue;
        t.detenida = true;
        detenidas += 1;
        control.abort();
      }
    }
    for (const a of afectados) if (this.estadoAgentes.get(a.id).estado !== 'trabajando') this._liberar(a.id);
    this.almacen.guardarPronto();
    this.emit('pausas', this.pausas);
    this.programar();
    return { pausas: this.pausas, detenidas };
  }

  /** Cambia una tarea que todavía está en la fila: título, instrucciones o responsable. */
  editar(id, { titulo, instrucciones, agente } = {}) {
    const t = this._tarea(id);
    if (!['peticion', 'subtarea'].includes(t.tipo)) throw new ErrorDeUso('Solo se editan peticiones y encargos.');
    if (t.estado !== 'pendiente') throw new ErrorDeUso(t.estado === 'en_curso' ? 'Está en curso: detén primero al agente y luego edítala.' : 'Solo se edita una tarea que está en la fila.');
    const cambios = [];
    if (titulo !== undefined) {
      const nuevo = String(titulo).trim().slice(0, 140);
      if (!nuevo) throw new ErrorDeUso('El título no puede quedar vacío.');
      if (nuevo !== t.titulo) {
        t.titulo = nuevo;
        cambios.push('el título');
      }
    }
    if (instrucciones !== undefined) {
      const nuevas = String(instrucciones).trim();
      if (!nuevas) throw new ErrorDeUso('Las instrucciones no pueden quedar vacías.');
      if (nuevas.length > 20000) throw new ErrorDeUso('Las instrucciones son demasiado largas (máximo 20.000 caracteres).');
      if (nuevas !== t.instrucciones) {
        t.instrucciones = nuevas;
        cambios.push('las instrucciones');
      }
    }
    if (agente !== undefined && agente !== t.agente) {
      this._exigirAgenteIa(agente);
      const antes = t.agente;
      t.agente = agente;
      t.sesion = null; // la sesión era del agente anterior
      cambios.push(`el responsable (de ${this.agentesPorId.get(antes)?.nombre ?? antes} a ${this.agentesPorId.get(agente).nombre})`);
      this.emit('traspaso', { tipo: 'encargo', de: antes, a: agente, tarea: t.id, titulo: t.titulo });
    }
    if (!cambios.length) return t;
    this._anotar(t, { tipo: 'respuesta', texto: `Editaste ${cambios.join(', ')}.` });
    this.programar();
    return t;
  }

  /** El usuario contesta la pregunta de un agente; la tarea vuelve a su lugar en la fila. */
  responder(id, texto, adjuntos = []) {
    const t = this._tarea(id);
    if (t.estado !== 'pregunta') throw new ErrorDeUso('Esa tarea no tiene una pregunta pendiente.');
    const r = String(texto ?? '').trim().slice(0, 5000) || (adjuntos.length ? 'Te lo adjunto.' : '');
    if (!r) throw new ErrorDeUso('Escribe la respuesta.');
    this._sumarAdjuntos(t, adjuntos);
    t.respuestas.push({ pregunta: t.pregunta.texto, respuesta: r, t: this.ahora(), desde: t.pregunta.t, ...(adjuntos.length ? { adjuntos } : {}) });
    t.pregunta = null;
    t.estado = 'pendiente';
    this._anotar(t, { tipo: 'respuesta', texto: `Respondiste: ${r}` });
    this.emit('traspaso', { tipo: 'encargo', de: null, a: t.agente, tarea: t.id, titulo: t.titulo });
    if (this.estadoAgentes.get(t.agente)?.estado !== 'trabajando') this._liberar(t.agente);
    this.programar();
    return t;
  }

  aprobar(id) {
    const t = this._tarea(id);
    if (t.padre) throw new ErrorDeUso('Solo se aprueba la petición completa, no sus encargos.');
    if (t.estado !== 'hecha' || t.revision !== 'pendiente') throw new ErrorDeUso('Esa petición no tiene una entrega por revisar.');
    t.revision = 'aprobada';
    t.aprobada = this.ahora();
    this._anotar(t, { tipo: 'estado', texto: 'Aprobaste la entrega.' });
    return t;
  }

  /** Devuelve una entrega con cambios: abre otra ronda con el mismo responsable. */
  pedirCambios(id, texto, adjuntos = []) {
    const t = this._tarea(id);
    if (t.padre) throw new ErrorDeUso('Pide los cambios sobre la petición completa.');
    if (t.estado !== 'hecha') throw new ErrorDeUso('Solo se piden cambios sobre una entrega terminada.');
    const cambio = String(texto ?? '').trim().slice(0, 5000) || (adjuntos.length ? 'Revisa lo que te adjunto.' : '');
    if (!cambio) throw new ErrorDeUso('Escribe qué hay que cambiar.');
    this._sumarAdjuntos(t, adjuntos);
    t.cambios.push({ texto: cambio, t: this.ahora(), ronda: t.ronda, ...(adjuntos.length ? { adjuntos } : {}) });
    t.ronda += 1;
    t.revision = null;
    t.terminada = null;
    this._anotar(t, { tipo: 'respuesta', texto: `Pediste cambios (ronda ${t.ronda}): ${cambio}` });
    if (t.tipo === 'cadena') {
      this._crearPasos(t);
    } else {
      t.estado = 'pendiente';
      this.emit('traspaso', { tipo: 'encargo', de: null, a: t.agente, tarea: t.id, titulo: t.titulo });
      this._anotar(t, { tipo: 'estado', texto: 'De vuelta en la fila.' });
    }
    this.programar();
    return t;
  }

  cancelar(id) {
    const t = this._tarea(id);
    if (TERMINALES.has(t.estado)) throw new ErrorDeUso('Esa tarea ya terminó.');
    this._cancelarArbol(t, 'Cancelada por ti.');
    this._revisarPadre(t.padre);
    this.programar();
    return t;
  }

  reintentar(id) {
    const t = this._tarea(id);
    if (!['fallida', 'cancelada'].includes(t.estado)) throw new ErrorDeUso('Solo se pueden reintentar tareas fallidas o canceladas.');
    if (t.tipo === 'cadena') throw new ErrorDeUso('Reintenta el paso que falló, no la cadena completa.');
    this._reabrir(t, 'Se volvió a poner en la cola.');
    // Lo que falló solo por depender de esta tarea también vuelve a la cola.
    const pendientes = [t];
    while (pendientes.length) {
      const actual = pendientes.pop();
      for (const otra of this.tareas.values()) {
        if (otra.estado === 'fallida' && otra.depende_de?.includes(actual.id) && String(otra.error).startsWith(PREFIJO_FALLA_PREVIA)) {
          this._reabrir(otra, 'Vuelve a la cola porque se reintenta la tarea de la que depende.');
          pendientes.push(otra);
        }
      }
    }
    let padre = this.tareas.get(t.padre);
    while (padre && TERMINALES.has(padre.estado)) {
      padre.estado = 'esperando';
      padre.terminada = null;
      padre.error = null;
      this._anotar(padre, { tipo: 'estado', texto: 'Una subtarea se reintenta; vuelve a esperar.' });
      padre = this.tareas.get(padre.padre);
    }
    this.programar();
    return t;
  }

  cambiarPrioridad(id, prioridad) {
    const t = this._tarea(id);
    if (TERMINALES.has(t.estado)) throw new ErrorDeUso('Esa tarea ya terminó.');
    t.prioridad = this._prioridad(prioridad);
    for (const hid of t.hijas ?? []) {
      const h = this.tareas.get(hid);
      if (h && !TERMINALES.has(h.estado)) h.prioridad = t.prioridad;
    }
    this._anotar(t, { tipo: 'estado', texto: `Prioridad: ${t.prioridad}.` });
    this.programar();
    return t;
  }

  /** Sube o baja una tarea en la fila de su agente. */
  moverEnCola(id, direccion) {
    const t = this._tarea(id);
    if (t.estado !== 'pendiente') throw new ErrorDeUso('Solo se pueden mover tareas que están en la fila.');
    const fila = this.colaDe(t.agente);
    const i = fila.indexOf(t);
    const j = direccion === 'arriba' ? i - 1 : i + 1;
    if (j < 0 || j >= fila.length) return t;
    const vecina = fila[j];
    if (vecina.prioridad !== t.prioridad) t.prioridad = vecina.prioridad;
    [t.orden, vecina.orden] = [vecina.orden, t.orden];
    if (t.orden === vecina.orden) t.orden += direccion === 'arriba' ? -1 : 1;
    this._anotar(t, { tipo: 'estado', texto: direccion === 'arriba' ? 'Subió en la fila.' : 'Bajó en la fila.' });
    this._anotar(vecina, { tipo: 'estado', texto: 'Cambió su lugar en la fila.' }, true);
    this.programar();
    return t;
  }

  colaDe(agenteId) {
    return [...this.tareas.values()].filter((t) => t.agente === agenteId && t.estado === 'pendiente').sort(compararFila);
  }

  /**
   * Trabajo sin IA de un autómata (revisar una web, correr un comando).
   * Cada autómata hace una cosa a la vez; no cuenta para la concurrencia de IA.
   */
  trabajoAutomatico(agenteId, detalle, fn) {
    const agente = this.agentesPorId.get(agenteId);
    if (!agente || agente.tipo !== 'automata') return Promise.reject(new Error(`"${agenteId}" no es un autómata.`));
    const anterior = this._colasAutomatas.get(agenteId) ?? Promise.resolve();
    const actual = anterior
      .catch(() => {})
      .then(async () => {
        this._ponerAgente(agenteId, { estado: 'trabajando', tarea: null, detalle: `auto:${detalle}` });
        this.emit('actividad', { tarea: null, agente: agenteId, entrada: { t: this.ahora(), tipo: 'automatica', texto: detalle } });
        try {
          return await fn();
        } finally {
          this._liberar(agenteId);
        }
      });
    this._colasAutomatas.set(agenteId, actual);
    return actual;
  }

  snapshot() {
    return {
      oficina: this.config.oficina,
      tema: this.config.tema ?? null,
      motor: this.motor.nombre,
      motor_nombre: this.motor.etiqueta ?? null,
      coordinador_por_defecto: this.config.coordinador_por_defecto,
      areas: this.config.areas,
      agentes: this.config.agentes.map((a) => this.agentePublico(a.id)),
      tareas: [...this.tareas.values()].map((t) => this.resumen(t)),
      pausas: this.pausas,
      gasto: this.estadoGasto(),
    };
  }

  // ---------------------------------------------------------------- tope de gasto

  // Lo que se cobra a una llave de API (no al plan de Claude o ChatGPT) tiene un tope por
  // día: en dólares si la IA informa el costo y, si no, en tokens. Al llegar, lo que está
  // trabajando termina y lo nuevo espera al día siguiente (o a que se suba el tope).
  _gastoDeHoy() {
    const d = new Date(this.ahora());
    const dia = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    let g = this.almacen.meta.gasto;
    if (!g || g.dia !== dia) g = this.almacen.meta.gasto = { dia, usd: 0, tokens: 0 };
    return g;
  }

  _sumarGasto(salida) {
    if (salida?.credito !== 'api') return;
    const g = this._gastoDeHoy();
    if (typeof salida.costo === 'number') g.usd += salida.costo;
    else g.tokens += (salida.tokens?.entrada ?? 0) + (salida.tokens?.salida ?? 0);
    this.almacen.guardarPronto();
    this.emit('gasto', this.estadoGasto());
  }

  estadoGasto() {
    const g = this._gastoDeHoy();
    const limite = { usd: this.config.limite_diario?.usd ?? null, tokens: this.config.limite_diario?.tokens ?? null };
    const fraccion = Math.max(limite.usd ? g.usd / limite.usd : 0, limite.tokens ? g.tokens / limite.tokens : 0);
    return { dia: g.dia, usd: Math.round(g.usd * 100) / 100, tokens: g.tokens, limite, fraccion: Math.round(fraccion * 1000) / 1000, alcanzado: fraccion >= 1 };
  }

  _exigirPresupuesto() {
    const e = this.estadoGasto();
    if (!e.alcanzado) return;
    const cuanto = e.limite.usd && e.usd >= e.limite.usd ? `US$ ${e.usd.toFixed(2)} de US$ ${e.limite.usd}` : `${e.tokens.toLocaleString('es')} de ${e.limite.tokens.toLocaleString('es')} tokens`;
    throw new ErrorDeUso(`Se llegó al tope de gasto de hoy con tu llave de API (${cuanto}). Súbelo en Configuración → Oficina o espera a mañana.`);
  }

  // Si el tope frenó trabajo, a medianoche se vuelve a mirar la fila.
  _despertarManana() {
    if (this._despertador) return;
    const d = new Date(this.ahora());
    const manana = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 5).getTime();
    this._despertador = setTimeout(() => {
      this._despertador = null;
      this.emit('gasto', this.estadoGasto());
      this.programar();
    }, Math.max(1000, manana - this.ahora()));
    this._despertador.unref?.();
  }

  /**
   * Aplica en vivo un equipo editado desde la interfaz: lo que cambió de cada agente
   * vale desde su próxima sesión (las que están corriendo siguen como empezaron),
   * los nuevos quedan libres y los retirados salen de la oficina.
   */
  aplicarEquipo(nueva) {
    const ids = new Set(nueva.agentes.map((a) => a.id));
    for (const a of nueva.agentes) {
      const previo = this.agentesPorId.get(a.id);
      if (previo) {
        const mismaSkill = previo.skill === a.skill;
        const { skill_instalada: instalada, skill_dir: dir } = previo;
        Object.assign(previo, a);
        if (mismaSkill) Object.assign(previo, { skill_instalada: instalada, skill_dir: dir });
      } else {
        this.agentesPorId.set(a.id, a);
        this.estadoAgentes.set(a.id, { estado: 'libre', tarea: null, detalle: null, desde: this.ahora() });
      }
    }
    for (const id of [...this.agentesPorId.keys()]) {
      if (ids.has(id)) continue;
      this.agentesPorId.delete(id);
      this.estadoAgentes.delete(id);
    }
    this.config.agentes = nueva.agentes.map((a) => this.agentesPorId.get(a.id));
    this.config.areas = nueva.areas;
    this.areasPorId = new Map(nueva.areas.map((a) => [a.id, a]));
    this.config.coordinador_por_defecto = nueva.coordinador_por_defecto;
    this.config.oficina = nueva.oficina;
    if (nueva.limite_diario) this.config.limite_diario = nueva.limite_diario;
    if (nueva.tema) this.config.tema = nueva.tema;
    this.emit('equipo', this.snapshot());
    this.programar();
    this.programar();
  }

  /** true si el agente tiene trabajo sin cerrar (en fila, en curso, esperando o preguntando). */
  tieneTrabajoAbierto(id) {
    return [...this.tareas.values()].some((t) => t.agente === id && !TERMINALES.has(t.estado));
  }

  agentePublico(id) {
    const a = this.agentesPorId.get(id);
    return {
      id: a.id,
      nombre: a.nombre,
      rol: a.rol,
      area: a.area,
      tipo: a.tipo,
      skill: a.skill,
      skill_instalada: a.skill_instalada ?? null,
      solo_lectura: Array.isArray(a.herramientas) && !a.herramientas.some((h) => EDITAN.has(h)),
      carpetas_extra: a.carpetas_extra ?? [],
      apariencia: a.apariencia ?? null,
      modelo: a.modelo ?? this.config.motor?.modelo ?? null,
      descripcion: a.descripcion,
      coordinador: a.coordinador,
      delega_a: a.delega_a,
      carpeta: a.carpeta,
      en_pausa: this.estaPausado(id),
      ...this.estadoAgentes.get(id),
    };
  }

  resumen(t) {
    const { actividad, ...resto } = t;
    return { ...resto, actividad: actividad.slice(-ACTIVIDAD_EN_RESUMEN), total_actividad: actividad.length };
  }

  async detener() {
    this._detenido = true;
    clearTimeout(this._despertador);
    for (const control of this.ejecuciones.values()) control.abort();
    await this.almacen.guardar();
  }

  // ---------------------------------------------------------------- programación

  programar() {
    if (this._programado || this._detenido) return;
    this._programado = true;
    setImmediate(() => {
      this._programado = false;
      this._despachar();
    });
  }

  _despachar() {
    const pendientes = [...this.tareas.values()].filter((t) => t.estado === 'pendiente').sort(compararFila);
    const topado = pendientes.length > 0 && this.estadoGasto().alcanzado;
    if (topado) this._despertarManana();
    for (const t of pendientes) {
      if (this.ejecuciones.size >= this.config.concurrencia.global) break;
      if (this.estaPausado(t.agente)) continue;
      if (topado && this.agentesPorId.get(t.agente)?.tipo === 'ia') continue;
      if (!this.agentesPorId.has(t.agente)) {
        this._cerrar(t, 'fallida', { error: `El agente "${t.agente}" ya no existe en la configuración.` });
        this._revisarPadre(t.padre);
        continue;
      }
      const deps = (t.depende_de ?? []).map((id) => this.tareas.get(id));
      const fallo = deps.find((d) => !d || ['fallida', 'cancelada'].includes(d.estado));
      if (fallo) {
        this._cerrar(t, 'fallida', { error: `${PREFIJO_FALLA_PREVIA}: «${fallo?.titulo ?? 'desconocida'}».` });
        this._revisarPadre(t.padre);
        continue;
      }
      if (deps.some((d) => d.estado !== 'hecha')) continue;
      if (this.estadoAgentes.get(t.agente).estado === 'trabajando') continue;
      this._ejecutar(t);
    }
  }

  async _ejecutar(t) {
    const agenteReal = this.agentesPorId.get(t.agente);
    // En un ensayo el agente trabaja con sus datos reales pero solo con herramientas de lectura.
    const base = agenteReal.herramientas ?? this.config.motor?.herramientas ?? [];
    // ensayo_permite: verificadores de solo lectura que ese agente sí puede correr en un ensayo.
    const agente = t.ensayo ? { ...agenteReal, herramientas: [...new Set([...herramientasDeEnsayo(base), ...(agenteReal.ensayo_permite ?? []).filter((h) => base.includes(h))])] } : agenteReal;
    const control = new AbortController();
    this.ejecuciones.set(t.id, control);
    t.estado = 'en_curso';
    t.iniciada = this.ahora();
    t.primera_iniciada ??= t.iniciada;
    t.intentos = (t.intentos ?? 0) + 1;
    this._anotar(t, { tipo: 'estado', texto: t.intentos > 1 ? 'Retomó el trabajo.' : 'Empezó a trabajar.' });
    this._ponerAgente(agente.id, { estado: 'trabajando', tarea: t.id, detalle: 'pensando' });

    let salida;
    let documentoAntes = null;
    try {
      // Solo se crean las carpetas de la oficina; una carpeta de proyecto que no existe es una ruta
      // vieja (un repositorio que se movió) y se dice, en vez de trabajar en una carpeta vacía.
      if (dentroDe(agente.carpeta, this.config.carpeta_trabajo_base)) await mkdir(agente.carpeta, { recursive: true });
      else if (!(await existeCarpeta(agente.carpeta))) throw new Error(`No existe la carpeta de trabajo de ${agente.nombre} (${agente.carpeta}). ¿Se movió el proyecto? Corrígela en el archivo del equipo y reinicia la oficina.`);
      let documento = null;
      if (t.tipo === 'paso' && t.documento) {
        documentoAntes = await leerSiExiste(t.documento);
        documento = { ruta: t.documento, contenido: documentoAntes };
      }
      salida = await this.motor.ejecutar({
        agente,
        tarea: t,
        sistema: construirSistema({ config: this.config, agente, area: this.areasPorId.get(agente.area), tarea: t, agentesPorId: this.agentesPorId }),
        prompt: construirPrompt({ tarea: t, agentesPorId: this.agentesPorId, tareasPorId: this.tareas, documento, persona: this.config.oficina?.persona }),
        cwd: agente.carpeta,
        ...this._carpetasDe(t, agente),
        reanudar: t.sesion ?? null,
        previas: (t.tipo === 'consolidacion' ? t.resultados_de ?? [] : t.depende_de ?? [])
          .map((id) => this.tareas.get(id))
          .filter(Boolean)
          .map((p) => ({ titulo: p.titulo, agente: this.agentesPorId.get(p.agente)?.nombre ?? p.agente, estado: p.estado, archivos: this._archivosDe(p), error: p.error })),
        senal: control.signal,
        alEvento: (ev) => this._alEventoMotor(t, agente, ev),
        ...(t.ensayo ? { soloLectura: true, prohibidas: PROHIBIDAS_EN_ENSAYO } : {}),
      });
    } catch (err) {
      this.ejecuciones.delete(t.id);
      t.trabajo_ms = (t.trabajo_ms ?? 0) + (this.ahora() - t.iniciada);
      this._anotarUso(t, err?.uso);
      if (t.detenida) {
        // Orden de detener: no se pierde, vuelve a su lugar en la fila y luego retoma la sesión.
        delete t.detenida;
        if (err?.sesion) t.sesion = err.sesion;
        t.estado = 'pendiente';
        this._anotar(t, { tipo: 'aviso', texto: 'Detenida por orden tuya. Vuelve a la fila.' });
      } else if (err?.name === 'AbortError' || control.signal.aborted) {
        if (!TERMINALES.has(t.estado)) this._cerrar(t, 'cancelada', { error: 'Cancelada.' });
      } else {
        this._cerrar(t, 'fallida', { error: err?.message ?? String(err) });
        this._revisarPadre(t.padre);
      }
      this._liberar(agente.id);
      this.programar();
      return;
    }

    this.ejecuciones.delete(t.id);
    t.trabajo_ms = (t.trabajo_ms ?? 0) + (this.ahora() - t.iniciada);
    if (TERMINALES.has(t.estado)) {
      this._liberar(agente.id);
      this.programar();
      return;
    }
    this._anotarUso(t, salida);
    if (salida?.credito) t.credito = salida.credito;
    try {
      await this._alTerminar(t, agente, salida?.texto ?? '', documentoAntes);
    } catch (err) {
      this._cerrar(t, 'fallida', { error: `No se pudo registrar el resultado: ${err.message}` });
      this._revisarPadre(t.padre);
    }
    this._liberar(agente.id);
    this.programar();
  }

  async _alTerminar(t, agente, texto, documentoAntes) {
    const duda = t.tipo !== 'consolidacion' && t.respuestas.length < MAX_PREGUNTAS ? leerPregunta(texto) : null;
    if (duda) {
      t.estado = 'pregunta';
      t.pregunta = { ...partirPregunta(duda), t: this.ahora() };
      this._anotar(t, { tipo: 'pregunta', texto: `Preguntó: ${duda}` });
      this.emit('traspaso', { tipo: 'pregunta', de: agente.id, a: null, tarea: t.id, titulo: t.titulo });
      return;
    }
    if (t.tipo === 'paso') {
      // Si el agente no tocó el documento compartido, su respuesta se agrega como aporte.
      const ahora = await leerSiExiste(t.documento);
      if (ahora === documentoAntes) {
        await appendFile(t.documento, `\n## Aporte de ${agente.nombre} (${agente.rol})\n\n${texto.trim()}\n`);
        this._anotar(t, { tipo: 'estado', texto: 'Agregó su aporte al documento.' });
      } else {
        this._anotar(t, { tipo: 'estado', texto: 'Editó el documento compartido.' });
      }
      this._cerrar(t, 'hecha', { resultado: texto });
      const siguiente = t.participantes?.[t.paso];
      this.emit('traspaso', siguiente ? { tipo: 'encargo', de: agente.id, a: siguiente, tarea: t.padre, titulo: t.titulo } : { tipo: 'entrega', de: agente.id, a: null, tarea: t.padre, titulo: t.titulo });
      await this._revisarPadre(t.padre);
      return;
    }

    if (puedeDelegar(agente, t)) {
      const { subtareas, texto: plan, errores } = leerDelegacion(texto, { agente, agentesPorId: this.agentesPorId });
      for (const e of errores) this._anotar(t, { tipo: 'aviso', texto: e }, false);
      if (subtareas.length) {
        t.plan = plan;
        t.estado = 'esperando';
        const porClave = new Map();
        for (const s of subtareas) {
          const hija = this._crearTarea({
            tipo: 'subtarea',
            titulo: s.titulo,
            instrucciones: s.instrucciones,
            agente: s.agente,
            padre: t.id,
            raiz: t.raiz ?? t.id,
            creada_por: agente.id,
            profundidad: (t.profundidad ?? 0) + 1,
            prioridad: t.prioridad,
            depende_de: s.depende_de.map((c) => porClave.get(c)).filter(Boolean),
          });
          porClave.set(s.clave, hija.id);
          t.hijas.push(hija.id);
          this.emit('traspaso', { tipo: 'encargo', de: agente.id, a: s.agente, tarea: hija.id, titulo: hija.titulo });
        }
        this._anotar(t, { tipo: 'delegacion', texto: `Repartió el trabajo en ${subtareas.length} ${subtareas.length === 1 ? 'encargo' : 'encargos'}: ${subtareas.map((x) => this.agentesPorId.get(x.agente).nombre).join(', ')}.` });
        return;
      }
    }

    if (t.tipo === 'consolidacion') {
      const original = this.tareas.get(t.padre);
      // El director puede devolver un encargo (una sola vez) en lugar de consolidar.
      const devueltas = leerDevolucion(texto)
        .map((d) => ({ ...d, tarea: (t.resultados_de ?? []).map((id) => this.tareas.get(id)).find((h) => h?.folio === d.encargo) }))
        .filter((d) => d.tarea && d.tarea.tipo === 'subtarea' && d.tarea.estado === 'hecha' && !d.tarea.devoluciones?.length);
      if (devueltas.length && original?.estado === 'esperando') {
        for (const d of devueltas) {
          const h = d.tarea;
          h.devoluciones.push({ motivo: d.motivo, t: this.ahora(), por: agente.id });
          h.estado = 'pendiente';
          h.terminada = null;
          this._anotar(h, { tipo: 'devolucion', texto: `${agente.nombre} lo devolvió: ${d.motivo}` });
          this.emit('traspaso', { tipo: 'encargo', de: agente.id, a: h.agente, tarea: h.id, titulo: h.titulo });
        }
        const lista = devueltas.map((d) => `${d.tarea.folio} (${this.agentesPorId.get(d.tarea.agente)?.nombre ?? d.tarea.agente})`).join(', ');
        this._cerrar(t, 'hecha', { resultado: `Revisó las entregas y devolvió ${devueltas.length === 1 ? 'un encargo' : `${devueltas.length} encargos`}: ${lista}.` });
        this._anotar(original, { tipo: 'devolucion', texto: `${agente.nombre} devolvió ${lista} antes de consolidar.` });
        return;
      }
      this._cerrar(t, 'hecha', { resultado: texto });
      if (original && original.estado === 'esperando') {
        this._cerrar(original, 'hecha', { resultado: texto });
        this._entregar(original);
        this._revisarPadre(original.padre);
      }
      return;
    }

    this._cerrar(t, 'hecha', { resultado: texto });
    this._entregar(t);
    this._revisarPadre(t.padre);
  }

  /** Cuando todas las hijas de una tarea terminaron: consolida (delegación) o cierra (cadena). */
  async _revisarPadre(padreId) {
    const padre = this.tareas.get(padreId);
    if (!padre || padre.estado !== 'esperando') return;
    const hijas = padre.hijas.map((id) => this.tareas.get(id)).filter((h) => h && (h.ronda ?? 1) === (padre.ronda ?? 1));

    if (padre.tipo === 'cadena') {
      if (!hijas.every((h) => TERMINALES.has(h.estado))) return;
      if (hijas.every((h) => h.estado === 'hecha')) {
        const final = await leerSiExiste(padre.documento);
        if (padre.estado !== 'esperando') return;
        this._cerrar(padre, 'hecha', { resultado: `${final.slice(0, 20000)}${final.length > 20000 ? '\n[… el documento sigue en el archivo]' : ''}` });
      } else if (hijas.every((h) => h.estado === 'cancelada')) {
        this._cerrar(padre, 'cancelada', { error: 'Se cancelaron todos los pasos.' });
      } else {
        const primero = hijas.find((h) => h.estado !== 'hecha');
        const quien = this.agentesPorId.get(primero.agente)?.nombre ?? primero.agente;
        this._cerrar(padre, primero.estado === 'cancelada' ? 'cancelada' : 'fallida', { error: `El paso ${primero.paso} (${quien}) no se completó: ${primero.error ?? primero.estado}` });
      }
      return;
    }

    const trabajo = hijas.filter((h) => h.tipo !== 'consolidacion');
    if (!trabajo.every((h) => TERMINALES.has(h.estado))) return;
    if (hijas.some((h) => h.tipo === 'consolidacion' && !TERMINALES.has(h.estado))) return;
    if (trabajo.every((h) => h.estado === 'cancelada')) {
      this._cerrar(padre, 'cancelada', { error: 'Se cancelaron todos sus encargos.' });
      this._revisarPadre(padre.padre);
      return;
    }
    // Un solo encargo terminado: resumirlo otra vez no agrega nada y cuesta
    // tiempo (una sesión más del coordinador). La entrega pasa tal cual.
    const unico = trabajo.length === 1 ? trabajo[0] : null;
    if (unico && unico.estado === 'hecha') {
      const quien = this.agentesPorId.get(unico.agente)?.nombre ?? unico.agente;
      const yaConsolido = (unico.hijas ?? []).length && this.agentesPorId.get(unico.agente)?.coordinador;
      this._anotar(padre, { tipo: 'estado', texto: yaConsolido ? `Entrega directa: ${quien} ya consolidó el trabajo de su equipo.` : `Entrega directa: el trabajo de ${quien} pasa tal cual, sin otro resumen.` });
      padre.archivos = [...new Set([...(padre.archivos ?? []), ...(unico.archivos ?? [])])];
      this._cerrar(padre, 'hecha', { resultado: unico.resultado });
      this._entregar(padre);
      this._revisarPadre(padre.padre);
      return;
    }
    const consolidacion = this._crearTarea({
      tipo: 'consolidacion',
      titulo: padre.titulo,
      instrucciones: padre.instrucciones,
      agente: padre.agente,
      padre: padre.id,
      raiz: padre.raiz ?? padre.id,
      creada_por: padre.agente,
      profundidad: padre.profundidad ?? 0,
      prioridad: padre.prioridad,
      resultados_de: trabajo.map((h) => h.id),
    });
    padre.hijas.push(consolidacion.id);
    this._anotar(padre, { tipo: 'estado', texto: 'Su equipo terminó; toca consolidar.' });
    this.programar();
  }

  _entregar(t) {
    const destino = t.creada_por && t.creada_por !== 'usuario' ? t.creada_por : null;
    this.emit('traspaso', { tipo: 'entrega', de: t.agente, a: destino, tarea: t.id, titulo: t.titulo });
  }

  _cancelarArbol(t, motivo) {
    for (const id of t.hijas ?? []) {
      const h = this.tareas.get(id);
      if (h && !TERMINALES.has(h.estado)) this._cancelarArbol(h, 'Se canceló la tarea de la que dependía.');
    }
    this.ejecuciones.get(t.id)?.abort();
    this._cerrar(t, 'cancelada', { error: motivo });
  }

  // ---------------------------------------------------------------- utilidades

  _tarea(id) {
    const t = this.tareas.get(id);
    if (!t) throw new ErrorDeUso('No existe esa tarea.', 404);
    return t;
  }

  _exigirAgenteIa(id) {
    const a = this.agentesPorId.get(id);
    if (!a) throw new ErrorDeUso(`No existe el agente "${id}".`);
    if (a.tipo !== 'ia') throw new ErrorDeUso(`${a.nombre} es un autómata: solo hace tareas programadas sin IA.`);
  }

  _prioridad(p) {
    if (p === undefined || p === null || p === '') return 'normal';
    if (!PRIORIDADES.includes(p)) throw new ErrorDeUso('Prioridad inválida (usa urgente, normal o baja).');
    return p;
  }

  /** Archivos que tocó una tarea y todo su equipo. */
  /**
   * Carpetas que se le abren a una sesión además de la suya. Escribe en el documento compartido
   * y en sus carpetas marcadas con escritura; todo lo demás (carpetas adicionales, adjuntos,
   * entregas y archivos de los encargos previos, su manual y su skill) es de solo lectura.
   */
  _carpetasDe(t, agente) {
    const raiz = t.padre ? this.tareas.get(t.raiz) : t;
    const escritura = [...(t.documento ? [path.dirname(t.documento)] : []), ...(agente.carpetas_escritura ?? [])];
    const previas = (t.tipo === 'consolidacion' ? t.resultados_de ?? [] : t.depende_de ?? []).map((id) => this.tareas.get(id)).filter(Boolean);
    const lectura = [
      ...(agente.carpetas_extra ?? []).filter((c) => !escritura.includes(c)),
      ...carpetasDeAdjuntos(raiz?.adjuntos ?? []),
      path.join(this.config.carpeta_trabajo_base, 'entregas'),
      ...previas.flatMap((p) => this._archivosDe(p)).map((r) => path.dirname(r)),
      // Quien consolida revisa lo que escribió su equipo: los archivos de sus encargos, en solo lectura.
      ...(t.hijas?.length || t.tipo === 'consolidacion' ? this._archivosDe(t.tipo === 'consolidacion' && t.padre ? this.tareas.get(t.padre) ?? t : t).map((r) => path.dirname(r)) : []),
      ...(agente.definicion ? [path.dirname(agente.definicion.replace(/^~(?=$|\/)/, os.homedir()))] : []),
      ...(agente.skill_dir ? [agente.skill_dir] : []),
    ].filter((d) => !dentroDe(d, agente.carpeta) && !escritura.some((e) => dentroDe(d, e)));
    // Claude Code no abre la sesión si una de estas carpetas no existe: las que falten se omiten.
    const unicas = [...new Set(lectura)].filter(esCarpeta).filter((d, _, todas) => !todas.some((o) => o !== d && dentroDe(d, o)));
    return { directoriosExtra: [...new Set([...escritura.filter(esCarpeta), ...unicas])], directoriosLectura: unicas };
  }

  _archivosDe(t, vistos = new Set()) {
    for (const r of t.archivos ?? []) vistos.add(r);
    for (const id of t.hijas ?? []) {
      const h = this.tareas.get(id);
      if (h) this._archivosDe(h, vistos);
    }
    return [...vistos];
  }

  _nuevoFolio() {
    this.almacen.meta.folio += 1;
    return `P-${String(this.almacen.meta.folio).padStart(4, '0')}`;
  }

  _crearPasos(padre) {
    const lista = padre.participantes;
    const ronda = padre.ronda ?? 1;
    padre.estado = 'esperando';
    padre.iniciada ??= this.ahora();
    let anterior = null;
    let primero = null;
    lista.forEach((agenteId, i) => {
      const paso = this._crearTarea({
        tipo: 'paso',
        titulo: `${padre.titulo} (paso ${i + 1} de ${lista.length}${ronda > 1 ? `, ronda ${ronda}` : ''})`,
        instrucciones: padre.instrucciones,
        agente: agenteId,
        padre: padre.id,
        raiz: padre.id,
        creada_por: 'usuario',
        profundidad: 1,
        prioridad: padre.prioridad,
        depende_de: anterior ? [anterior.id] : [],
        paso: i + 1,
        total: lista.length,
        participantes: lista,
        documento: padre.documento,
      });
      padre.hijas.push(paso.id);
      anterior = paso;
      primero ??= paso;
    });
    this._anotar(padre, { tipo: 'delegacion', texto: `${ronda > 1 ? `Ronda ${ronda}. ` : ''}Cadena de ${lista.length} participantes: ${lista.map((x) => this.agentesPorId.get(x).nombre).join(' → ')}.` });
    this.emit('traspaso', { tipo: 'encargo', de: null, a: lista[0], tarea: primero.id, titulo: padre.titulo });
  }

  _reabrir(t, motivo) {
    t.estado = 'pendiente';
    t.error = null;
    t.terminada = null;
    this._anotar(t, { tipo: 'estado', texto: motivo });
  }

  _crearTarea(datos) {
    const ahora = this.ahora();
    const padre = datos.padre ? this.tareas.get(datos.padre) : null;
    let folio;
    if (!padre) folio = this._nuevoFolio();
    else if (datos.tipo === 'consolidacion') folio = padre.folio;
    else folio = `${padre.folio}.${padre.hijas.filter((h) => this.tareas.get(h)?.tipo !== 'consolidacion').length + 1}`;
    const t = {
      id: datos.id ?? idCorto(),
      folio,
      ronda: padre?.ronda ?? 1,
      pregunta: null,
      respuestas: [],
      cambios: [],
      entregas: [],
      archivos: [],
      revision: null,
      trabajo_ms: 0,
      primera_iniciada: null,
      devoluciones: [],
      tipo: datos.tipo,
      titulo: datos.titulo,
      instrucciones: datos.instrucciones,
      agente: datos.agente,
      estado: 'pendiente',
      prioridad: datos.prioridad ?? 'normal',
      orden: ahora + (this._contador = ((this._contador ?? 0) + 1) % 1000) / 1000,
      padre: datos.padre ?? null,
      raiz: datos.raiz ?? null,
      hijas: [],
      depende_de: datos.depende_de ?? [],
      resultados_de: datos.resultados_de ?? undefined,
      participantes: datos.participantes ?? undefined,
      documento: datos.documento ?? undefined,
      paso: datos.paso ?? undefined,
      total: datos.total ?? undefined,
      programacion: datos.programacion ?? undefined,
      ensayo: Boolean(datos.ensayo ?? padre?.ensayo) || undefined,
      creada_por: datos.creada_por,
      profundidad: datos.profundidad ?? 0,
      creada: ahora,
      iniciada: null,
      terminada: null,
      resultado: null,
      error: null,
      actividad: [],
    };
    if (!t.raiz) t.raiz = t.id;
    this.tareas.set(t.id, t);
    this._anotar(t, { tipo: 'estado', texto: 'Creada.' });
    return t;
  }

  _cerrar(t, estado, { resultado = null, error = null } = {}, emitir = true) {
    t.estado = estado;
    t.terminada = this.ahora();
    if (resultado !== null) t.resultado = resultado;
    if (estado === 'hecha' && t.resultado && t.folio) this._guardarEntrega(t);
    if (error !== null) t.error = error;
    if (estado === 'hecha' && !t.padre) {
      // Un ensayo no se aprueba: se mide.
      t.revision = t.ensayo ? 'ensayo' : 'pendiente';
      t.entregas.push({ ronda: t.ronda, resultado: t.resultado, t: t.terminada });
    }
    if (!t.padre && t.ensayo) this._guardarEnsayo(t);
    const textos = { hecha: t.padre ? 'Terminada.' : t.ensayo ? 'Ensayo terminado. La medición quedó en espacios/ensayos.' : 'Entregada. Espera tu revisión.', fallida: `Falló: ${error}`, cancelada: error ?? 'Cancelada.' };
    this._anotar(t, { tipo: estado === 'hecha' ? 'estado' : 'aviso', texto: textos[estado] }, emitir);
    if (this.estadoAgentes.get(t.agente) && this.estadoAgentes.get(t.agente).estado !== 'trabajando') this._liberar(t.agente);
  }

  _alEventoMotor(t, agente, ev) {
    if (TERMINALES.has(t.estado)) return;
    let detalle = 'trabajando';
    if (ev.tipo === 'pensando') detalle = 'pensando';
    else if (ev.tipo === 'herramienta') detalle = `herramienta:${ev.herramienta}|${ev.texto ?? ''}`;
    else if (ev.tipo === 'texto') detalle = 'escribiendo';
    this._ponerAgente(agente.id, { estado: 'trabajando', tarea: t.id, detalle });
    if (ev.tipo === 'pensando') return;
    if (ev.tipo === 'herramienta') {
      t.uso_herramientas ??= {};
      t.uso_herramientas[ev.herramienta] = (t.uso_herramientas[ev.herramienta] ?? 0) + 1;
      if (ev.ruta && EDITAN.has(ev.herramienta) && !t.archivos.includes(ev.ruta) && t.archivos.length < 50) t.archivos.push(ev.ruta);
      this._anotar(t, { tipo: 'herramienta', texto: `${PASADO[ev.herramienta] ?? `Usó ${ev.herramienta}`}${ev.texto ? ` ${ev.texto}` : ''}` });
      return;
    }
    this._anotar(t, { tipo: ev.tipo, texto: String(ev.texto ?? '').slice(0, 2000) });
  }

  _anotar(t, { tipo, texto }, emitir = true) {
    const entrada = { t: this.ahora(), tipo, texto };
    t.actividad.push(entrada);
    if (t.actividad.length > MAX_ACTIVIDAD) t.actividad.splice(0, t.actividad.length - MAX_ACTIVIDAD);
    this.almacen.guardarPronto();
    if (emitir) {
      this.emit('actividad', { tarea: t.id, agente: t.agente, entrada });
      this.emit('tarea', this.resumen(t));
    }
  }

  /** Deja al agente libre, o "esperando" si tiene trabajo repartido en curso. */
  _liberar(id) {
    if (!this.estadoAgentes.has(id)) return;
    const espera = [...this.tareas.values()].some((t) => t.agente === id && t.estado === 'esperando' && t.tipo !== 'cadena');
    const duda = [...this.tareas.values()].some((t) => t.agente === id && t.estado === 'pregunta');
    this._ponerAgente(id, { estado: this.estaPausado(id) ? 'descanso' : espera ? 'esperando' : duda ? 'consulta' : 'libre', tarea: null, detalle: null });
  }

  _ponerAgente(id, cambios) {
    const actual = this.estadoAgentes.get(id);
    if (!actual) return;
    const cambioEstado = cambios.estado !== actual.estado;
    const siguiente = { ...actual, ...cambios, desde: cambioEstado ? this.ahora() : actual.desde };
    if (siguiente.estado === actual.estado && siguiente.tarea === actual.tarea && siguiente.detalle === actual.detalle) return;
    this.estadoAgentes.set(id, siguiente);
    this.emit('agente', this.agentePublico(id));
  }
}

function compararFila(a, b) {
  return (RANGO[a.prioridad] ?? 1) - (RANGO[b.prioridad] ?? 1) || (a.orden ?? a.creada) - (b.orden ?? b.creada);
}

export class ErrorDeUso extends Error {
  constructor(mensaje, estado = 400) {
    super(mensaje);
    this.estadoHttp = estado;
  }
}
