// La oficina viva: cámara, agentes que se mueven según su estado,
// traspasos que vuelan entre escritorios y selección con el ratón.
import { TH, Proyeccion, ambiente, caja, elipsePiso, mezclar, rectRedondeado, tono } from './motor-iso.mjs';
import { COLORES, aplicarTemaEscena, construirEscena, dibujarLuces, dibujarPiso } from './escena.mjs';

const VELOCIDAD = 2.4; // baldosas por segundo
const FUENTE = '"Avenir Next", Avenir, "Segoe UI", system-ui, sans-serif';
// Con qué se arma a cada persona cuando su apariencia no lo dice; el tema puede cambiarlo.
const PERSONAJES_BASE = {
  pieles: ['#F1C9A5', '#E0AC83', '#C68A62', '#9C6B4B', '#F5D3B8', '#D79F7A'],
  pelos: ['#2B2420', '#5A3A28', '#1E1B1A', '#7A5537', '#3B3A3F', '#A0703F'],
  peinados: ['corto', 'copete', 'flequillo', 'rizado', 'largo', 'coleta', 'mono'],
  accesorios: ['ninguno', 'lentes', 'audifonos', 'gafete', 'ninguno', 'barba'],
  prendas: ['sueter', 'camisa'],
  saco: '#2F3848',
};
let PIELES = PERSONAJES_BASE.pieles;
let PELOS = PERSONAJES_BASE.pelos;
let PEINADOS = PERSONAJES_BASE.peinados;
let ACCESORIOS = PERSONAJES_BASE.accesorios;
let PRENDAS = PERSONAJES_BASE.prendas;
let SACO = PERSONAJES_BASE.saco;

/** Aplica un tema a la escena y a las personas. Lo que no traiga queda como en «oficina». */
export function aplicarTema(tema) {
  const p = { ...PERSONAJES_BASE, ...(tema?.personajes ?? {}) };
  PIELES = p.pieles;
  PELOS = p.pelos;
  PEINADOS = p.peinados;
  ACCESORIOS = p.accesorios;
  PRENDAS = p.prendas;
  SACO = p.saco;
  aplicarTemaEscena(tema);
}

// Apariencia de una persona: lo que diga la configuración y, lo que falte,
// elegido a partir del id (siempre igual para el mismo agente).
function resolverApariencia(a, colorArea) {
  const h = hash(a.id);
  const ap = a.apariencia ?? {};
  const director = Boolean(a.coordinador);
  const prenda = ap.prenda ?? (director ? 'saco' : PRENDAS[(h >>> 3) % PRENDAS.length]);
  return {
    piel: ap.piel ?? PIELES[h % PIELES.length],
    pelo: ap.pelo ?? PELOS[(h >>> 4) % PELOS.length],
    peinado: ap.peinado ?? PEINADOS[(h >>> 9) % PEINADOS.length],
    prenda,
    ropa: ap.ropa ?? (prenda === 'saco' ? SACO : prenda === 'camisa' ? mezclar(colorArea, '#ffffff', 0.82) : mezclar(colorArea, SACO, 0.25)),
    camisa: ap.camisa ?? '#F4F6F8',
    pantalon: ap.pantalon ?? (prenda === 'saco' ? '#2B3240' : '#3A4250'),
    accesorio: ap.accesorio ?? (director ? 'corbata' : ACCESORIOS[(h >>> 13) % ACCESORIOS.length]),
  };
}

const VERBOS = {
  Read: 'Leyendo',
  Grep: 'Buscando',
  Glob: 'Buscando archivos',
  Write: 'Escribiendo',
  Edit: 'Editando',
  MultiEdit: 'Editando',
  WebSearch: 'Buscando en la web',
  WebFetch: 'Consultando',
  Skill: 'Cargando su skill',
  Bash: 'En la terminal',
  TodoWrite: 'Planeando',
  Task: 'Con un ayudante',
};
const CON_OBJETO = new Set(['Read', 'Write', 'Edit', 'MultiEdit', 'WebFetch']);

// Un color por estado, el mismo en la oficina, en la leyenda y en el panel.
// El color del área solo dice de qué departamento es cada quien.
export const ESTADOS = {
  consulta: { color: '#C2412D', suave: '#FFF1EC', linea: '#EFB7A9', nombre: 'Te espera', orden: 0 },
  trabajando: { color: '#3D4BE0', suave: '#FFFFFF', linea: '#C6CBF6', nombre: 'Trabajando', orden: 1 },
  esperando: { color: '#B7791F', suave: '#FFF9EC', linea: '#EBD3A2', nombre: 'Espera a su equipo', orden: 2 },
  descanso: { color: '#6E6A9E', suave: 'rgba(255,255,255,0.86)', linea: 'rgba(110,106,158,0.35)', nombre: 'En descanso', orden: 3 },
  libre: { color: '#8A95A5', suave: 'rgba(255,255,255,0.78)', linea: 'rgba(31,42,58,0.10)', nombre: 'Libre', orden: 4 },
};
const OCUPADO = new Set(['trabajando', 'consulta', 'esperando']);

/** Qué está haciendo un agente, en pocas palabras. `largo` limita el objeto (archivo, sitio). */
export function textoDetalle(agente, largo = 40) {
  if (agente.estado === 'esperando') return 'Esperando a su equipo';
  if (agente.estado === 'consulta') return 'Te hizo una pregunta';
  if (agente.estado === 'descanso') return null;
  if (agente.estado !== 'trabajando') return null;
  const d = agente.detalle ?? '';
  if (d === 'pensando') return 'Pensando';
  if (d === 'escribiendo') return 'Redactando';
  if (d.startsWith('auto:')) return d.slice(5);
  if (d.startsWith('herramienta:')) {
    const [h, objeto = ''] = d.slice('herramienta:'.length).split('|');
    const verbo = VERBOS[h] ?? h.replace(/^mcp__[^_]+__/, '');
    if (!CON_OBJETO.has(h) || !objeto) return verbo;
    return `${verbo} ${objeto.length > largo ? `${objeto.slice(0, largo - 1)}…` : objeto}`;
  }
  return 'Trabajando';
}

function hash(texto) {
  let h = 2166136261;
  for (let i = 0; i < texto.length; i++) h = Math.imul(h ^ texto.charCodeAt(i), 16777619);
  return h >>> 0;
}

const UMBRAL_CAMARA = { angulo: 0.002, zoom: 0.002, panX: 0.4, panY: 0.4 };
const suavizar = (actual, objetivo, k, dt) => actual + (objetivo - actual) * (1 - Math.exp(-k * dt));

// «Ana Torres» → «Ana»; «M. Luisa Pérez» → «Pérez».
function nombreCorto(nombre) {
  const partes = String(nombre).split(' ');
  if (partes.length === 1 || nombre.length <= 9) return nombre;
  return partes[0].replace('.', '').length <= 2 ? partes.at(-1) : partes[0];
}

export class Oficina {
  constructor(canvas, { alSeleccionar = () => {}, margenDerecho = () => 0, margenInferior = () => 0, datosPlaza = () => [] } = {}) {
    this.datosPlaza = datosPlaza;
    this.objetivoNoche = 0;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.p = new Proyeccion();
    this.alSeleccionar = alSeleccionar;
    this.margenDerecho = margenDerecho;
    this.margenInferior = margenInferior;
    this.escena = null;
    this.actores = new Map();
    this.agentes = new Map();
    this.areas = new Map();
    this.tokens = [];
    this.pulsos = [];
    this.seleccion = null;
    this.encima = null;
    this.tiempo = 0;
    this.camara = { angulo: 0, zoom: 1, panX: 0, panY: 0 };
    this.objetivo = { angulo: 0, zoom: 1, panX: 0, panY: 0 };
    this.reducirMovimiento = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this._ultimo = performance.now();
    this._cajasActor = [];
    this._instalarEntrada();
    this._redimensionar = this._redimensionar.bind(this);
    new ResizeObserver(this._redimensionar).observe(canvas);
    this._redimensionar();
    requestAnimationFrame((t) => this._bucle(t));
  }

  // ------------------------------------------------------------- datos

  cargar({ areas, agentes, coordinador_por_defecto, oficina, tema = null }) {
    this._datos = { areas, agentes, coordinador_por_defecto, oficina, tema };
    aplicarTema(tema);
    this.areas = new Map(areas.map((a) => [a.id, a]));
    this.agentes = new Map(agentes.map((a) => [a.id, a]));
    const primera = !this.escena;
    this.escena = construirEscena({ areas, agentes, coordinadorPorDefecto: coordinador_por_defecto, oficina });
    this.p.cx = this.escena.ancho / 2;
    this.p.cy = this.escena.fondo / 2;
    const anteriores = this.actores;
    this.actores = new Map();
    for (const a of agentes) {
      const puesto = this.escena.puestos.get(a.id);
      const previo = anteriores.get(a.id);
      const h = hash(a.id);
      this.actores.set(a.id, {
        id: a.id,
        x: previo?.x ?? puesto.asiento.x,
        y: previo?.y ?? puesto.asiento.y,
        camino: [],
        destino: 'puesto',
        libreDesde: performance.now(),
        umbralCafe: 40_000 + (h % 40) * 1000,
        hastaCafe: 0,
        ap: resolverApariencia(a, this.areas.get(a.area)?.color ?? '#7A869A'),
        fase: (h % 100) / 16,
        mira: previo?.mira ?? puesto.mira ?? [0, 1],
      });
    }
    // Al recargar el equipo (por ejemplo, tras editar un agente) se respeta la cámara que moviste.
    if (primera || !this.movida) this.encuadrar(primera);
  }

  /** Los datos con que se armó la escena (para dibujar miniaturas de otros temas). */
  datosEscena() {
    return this._datos ?? null;
  }

  /** Vista previa de un tema sin guardarlo; null vuelve al tema guardado. */
  probarTema(tema = null) {
    const d = this._datos;
    if (!d) return;
    this.cargar({ ...d, tema: tema ?? d.tema });
    this._datos = d;
  }

  /** Vista previa de una apariencia mientras se edita; null vuelve a la guardada. */
  probarApariencia(id, apariencia = null) {
    const actor = this.actores.get(id);
    const a = this.agentes.get(id);
    if (!actor || !a) return;
    actor.ap = resolverApariencia(apariencia ? { ...a, apariencia } : a, this.areas.get(a.area)?.color ?? '#7A869A');
  }

  actualizarAgente(a) {
    const previo = this.agentes.get(a.id);
    this.agentes.set(a.id, a);
    const actor = this.actores.get(a.id);
    if (!actor) return;
    if (a.estado === 'libre' && previo?.estado !== 'libre') actor.libreDesde = performance.now();
  }

  /** Un sobre que vuela de un escritorio a otro (o desde/hacia la caja de peticiones). */
  traspaso({ de, a, tipo, titulo }) {
    if (!this.escena) return;
    const color = tipo === 'pregunta' ? '#E9A93A' : this.areas.get(this.agentes.get(tipo === 'entrega' ? de : a)?.area)?.color ?? '#3D4BE0';
    this.tokens.push({ de, a, tipo, titulo, color, inicio: this.tiempo, duracion: this.reducirMovimiento ? 0.35 : 1.7, rastro: [] });
  }

  /** Dónde anda un agente libre, para la ficha ("en la cocina"). */
  lugarDe(id) {
    const actor = this.actores.get(id);
    if (!actor) return null;
    if (actor.caminando) return actor.destino === 'descanso' ? 'va a tomarse una pausa' : 'vuelve a su puesto';
    if (actor.destino === 'descanso') return this.escena.descanso[actor.puntoDescanso]?.lugar ?? 'en la plaza';
    return 'en su puesto';
  }

  seleccionar(id) {
    this.seleccion = id;
  }

  // ------------------------------------------------------------- cámara

  girar(sentido) {
    this.objetivo.angulo += (sentido * Math.PI) / 2;
  }

  acercar(factor, sx = null, sy = null) {
    this.movida = true;
    const nuevo = Math.min(2.6, Math.max(0.15, this.objetivo.zoom * factor));
    if (sx !== null) {
      // mantener fijo el punto bajo el cursor
      const cx = this.p.ancho / 2 + this.objetivo.panX;
      const cy = this.p.alto / 2 + this.objetivo.panY;
      const f = nuevo / this.objetivo.zoom;
      this.objetivo.panX += (sx - cx) * (1 - f);
      this.objetivo.panY += (sy - cy) * (1 - f);
    }
    this.objetivo.zoom = nuevo;
  }

  mover(dx, dy) {
    this.movida = true;
    this.objetivo.panX += dx;
    this.objetivo.panY += dy;
  }

  /** Reencuadra solo si la cámara sigue donde la dejó el último encuadre. */
  reencuadrarSiIntacta() {
    if (!this.movida) this.encuadrar();
  }

  encuadrar(inmediato = false) {
    if (!this.escena || !this.p.ancho) return;
    this.movida = false;
    const libreW = this.p.ancho - this.margenDerecho() - 40;
    const libreH = this.p.alto - this.margenInferior() - 60;
    const mapaW = ((this.escena.ancho + this.escena.fondo) * 64) / 2;
    const mapaH = ((this.escena.ancho + this.escena.fondo) * TH) / 2 + 90;
    const zoom = Math.max(0.12, Math.min(1.6, Math.min(libreW / mapaW, libreH / mapaH)));
    this.objetivo.zoom = zoom;
    this.objetivo.panX = -this.margenDerecho() / 2;
    this.objetivo.panY = -this.margenInferior() / 2 + 28; // el encabezado ocupa la franja de arriba
    if (inmediato) Object.assign(this.camara, this.objetivo);
  }

  // ------------------------------------------------------------- bucle

  _redimensionar() {
    const r = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(r.width * dpr);
    this.canvas.height = Math.round(r.height * dpr);
    this.dpr = dpr;
    const primera = !this.p.ancho;
    this.p.ancho = r.width;
    this.p.alto = r.height;
    if (primera) this.encuadrar(true);
  }

  _bucle(ahora) {
    const dt = Math.min(0.05, (ahora - this._ultimo) / 1000);
    this._ultimo = ahora;
    this.tiempo += dt;
    if (this.escena) {
      try {
        this._animarCamara(dt);
        this._animarAmbiente(dt);
        this._moverActores(dt, ahora);
        this._dibujar();
      } catch (err) {
        // Un cuadro roto no debe congelar la oficina; se reporta una vez.
        if (!this._errorReportado) console.error('[oficina]', err);
        this._errorReportado = true;
      }
    }
    requestAnimationFrame((t) => this._bucle(t));
  }

  /** Día (false) o noche (true). La luz cambia en un segundo. */
  ponerNoche(noche, inmediato = false) {
    this.objetivoNoche = noche ? 1 : 0;
    if (inmediato || this.reducirMovimiento) ambiente.noche = this.objetivoNoche;
  }

  _animarAmbiente(dt) {
    const v = suavizar(ambiente.noche, this.objetivoNoche, 4, dt);
    ambiente.noche = Math.abs(v - this.objetivoNoche) < 0.01 ? this.objetivoNoche : v;
  }

  _animarCamara(dt) {
    const k = this.reducirMovimiento ? 60 : 9;
    for (const clave of ['angulo', 'zoom', 'panX', 'panY']) {
      const v = suavizar(this.camara[clave], this.objetivo[clave], k, dt);
      // Al quedar a un pelo del objetivo se asienta: si no, la cámara sigue
      // moviéndose fracciones de píxel y los pisos y rótulos titilan.
      this.camara[clave] = Math.abs(this.objetivo[clave] - v) < UMBRAL_CAMARA[clave] ? this.objetivo[clave] : v;
    }
    Object.assign(this.p, { zoom: this.camara.zoom, panX: this.camara.panX, panY: this.camara.panY, angulo: this.camara.angulo });
    this.p.actualizar();
  }

  _moverActores(dt, ahora) {
    const ocupados = new Set([...this.actores.values()].filter((a) => a.destino === 'descanso').map((a) => a.puntoDescanso));
    for (const actor of this.actores.values()) {
      const agente = this.agentes.get(actor.id);
      const puesto = this.escena.puestos.get(actor.id);
      const enPuesto = actor.destino === 'puesto';
      const puedeDescansar = agente.tipo !== 'automata' && !this.reducirMovimiento && this.escena.descanso.length;

      const descansa = agente.estado === 'descanso';
      if (agente.estado !== 'libre' && !descansa && !enPuesto) {
        this._irA(actor, 'puesto', puesto.asiento);
      } else if ((agente.estado === 'libre' || descansa) && enPuesto && !actor.camino.length && puedeDescansar) {
        // Por orden de descanso salen enseguida; por su cuenta, solo tras un rato libres.
        if (descansa || ahora - actor.libreDesde > actor.umbralCafe) {
          const libres = this.escena.descanso.map((_, i) => i).filter((i) => !ocupados.has(i));
          if (libres.length) {
            const elegido = libres[(hash(actor.id) + Math.floor(ahora / 1000)) % libres.length];
            ocupados.add(elegido);
            actor.puntoDescanso = elegido;
            actor.hastaCafe = ahora + 25_000 + (hash(actor.id) % 30) * 1000;
            this._irA(actor, 'descanso', this.escena.descanso[elegido]);
          } else {
            actor.libreDesde = ahora;
          }
        }
      } else if (actor.destino === 'descanso' && !descansa && !actor.camino.length && ahora > actor.hastaCafe) {
        actor.libreDesde = ahora;
        this._irA(actor, 'puesto', puesto.asiento);
      }

      let avance = VELOCIDAD * dt;
      while (actor.camino.length && avance > 0) {
        const sig = actor.camino[0];
        const dx = sig.x - actor.x;
        const dy = sig.y - actor.y;
        const dist = Math.hypot(dx, dy);
        if (dist <= avance) {
          actor.x = sig.x;
          actor.y = sig.y;
          actor.camino.shift();
          avance -= dist;
        } else {
          actor.x += (dx / dist) * avance;
          actor.y += (dy / dist) * avance;
          avance = 0;
        }
        if (dist > 0.001) actor.mira = Math.abs(dx) > Math.abs(dy) ? [Math.sign(dx), 0] : [0, Math.sign(dy)];
      }
      actor.caminando = actor.camino.length > 0;
    }
  }

  _irA(actor, destino, punto) {
    actor.destino = destino;
    if (destino !== 'descanso') actor.puntoDescanso = null;
    if (this.reducirMovimiento) {
      actor.x = punto.x;
      actor.y = punto.y;
      actor.camino = [];
      return;
    }
    actor.camino = this.escena.ruta({ x: actor.x, y: actor.y }, punto);
  }

  // ------------------------------------------------------------- dibujo

  _mundo() {
    return {
      tiempo: this.tiempo,
      estadoDe: (id) => this.agentes.get(id)?.estado,
      dpr: this.dpr,
      plaza: () => {
        try {
          return this.datosPlaza();
        } catch {
          return [];
        }
      },
      colorPantalla: (id, color) => {
        const e = this.agentes.get(id)?.estado;
        if (e === 'trabajando') return mezclar(color, '#ffffff', 0.15 + 0.08 * Math.sin(this.tiempo * 3 + hash(id)));
        if (e === 'esperando' || e === 'consulta') return '#E9A93A';
        return COLORES.pantallaApagada;
      },
    };
  }

  _dibujar() {
    const { ctx, p } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, p.ancho, p.alto);

    dibujarPiso(ctx, p, this.escena);
    const mundo = this._mundo();
    dibujarLuces(ctx, p, this.escena, mundo);
    this._dibujarSeleccionEnPiso();

    const lista = [];
    for (const pieza of this.escena.piezas) lista.push({ k: p.profundidad(pieza.x, pieza.y) + (pieza.sesgo ?? 0), dibujar: () => pieza.dibujar(ctx, p, mundo) });
    for (const actor of this.actores.values()) lista.push({ k: p.profundidad(actor.x, actor.y), dibujar: () => this._dibujarActor(actor) });
    lista.sort((a, b) => a.k - b.k);
    this._cajasActor = [];
    for (const item of lista) item.dibujar();

    // Los halos van encima de los muebles: sentados, los escritorios taparían el piso.
    this._dibujarHalos();
    this._planearTarjetas();
    this._dibujarRotulos();
    this._dibujarTarjetas();
    this._dibujarTokens();
  }

  _dibujarSeleccionEnPiso() {
    const { ctx, p } = this;
    for (const id of [this.seleccion, this.encima]) {
      const actor = id && this.actores.get(id);
      if (!actor) continue;
      const area = this.areas.get(this.agentes.get(id)?.area);
      elipsePiso(ctx, p, actor.x, actor.y, 0.55);
      ctx.fillStyle = tono(area?.color ?? '#3D4BE0', 1, id === this.seleccion ? 0.28 : 0.14);
      ctx.fill();
      ctx.strokeStyle = tono(area?.color ?? '#3D4BE0', 0.8, 0.9);
      ctx.lineWidth = Math.max(1, 1.6 * p.zoom);
      ctx.stroke();
    }
    for (const pulso of this.pulsos) {
      const u = (this.tiempo - pulso.inicio) / 0.9;
      if (u > 1) continue;
      elipsePiso(ctx, p, pulso.x, pulso.y, 0.4 + u * 1.2);
      ctx.strokeStyle = tono(pulso.color, 0.9, 1 - u);
      ctx.lineWidth = Math.max(1, 2 * p.zoom);
      ctx.stroke();
    }
    this.pulsos = this.pulsos.filter((x) => this.tiempo - x.inicio < 0.9);
  }

  _dibujarActor(actor) {
    const { ctx, p } = this;
    const agente = this.agentes.get(actor.id);
    const area = this.areas.get(agente.area);
    const color = area?.color ?? '#888888';
    const puesto = this.escena.puestos.get(actor.id);
    const apagado = this._resaltado && this._resaltado !== agente.estado && actor.id !== this.seleccion;
    ctx.save();
    if (apagado) ctx.globalAlpha = 0.3;
    try {
      if (agente.tipo === 'automata') return this._dibujarRobot(actor, agente, color);
      // De noche las personas se oscurecen menos que los muebles: siguen legibles.
      const noche = ambiente.noche;
      ambiente.noche = noche * 0.5;
      try {
        this._dibujarPersona(actor, agente, color, puesto);
      } finally {
        ambiente.noche = noche;
      }
    } finally {
      ctx.restore();
    }
  }

  _dibujarPersona(actor, agente, color, puesto) {
    const { ctx, p } = this;
    const ap = actor.ap;
    const t = this.tiempo + actor.fase;
    const quieto = this.reducirMovimiento;
    const punto = actor.destino === 'descanso' ? this.escena.descanso[actor.puntoDescanso] : null;
    const enAsiento = actor.destino === 'puesto' && !['consola', 'pie'].includes(puesto.tipo) && Math.hypot(actor.x - puesto.asiento.x, actor.y - puesto.asiento.y) < 0.05;
    const sentado = !actor.caminando && (enAsiento || Boolean(punto?.sentado));
    const enPausa = !actor.caminando && Boolean(punto);

    // Hacia dónde mira: al caminar, hacia donde va; quieto, hacia su escritorio o la mesa.
    let [fx, fy] = actor.mira;
    if (!actor.caminando) {
      const m = actor.destino === 'puesto' ? puesto.mira : punto?.mira;
      if (m) [fx, fy] = m;
    }
    const lx = -fy;
    const ly = fx;

    // Pose según lo que está haciendo de verdad.
    const d = agente.detalle ?? '';
    let pose = 'quieto';
    if (actor.caminando) pose = 'caminar';
    else if (enPausa) pose = 'cafe';
    else if (agente.estado === 'consulta') pose = 'mano';
    else if (agente.estado === 'trabajando' && enAsiento) pose = d === 'pensando' ? 'pensar' : /^herramienta:(Read|Grep|Glob|WebSearch|WebFetch|Skill)/.test(d) ? 'leer' : 'teclear';

    const x = actor.x;
    const y = actor.y;
    const paso = pose === 'caminar' && !quieto ? Math.sin(t * 9) : 0;
    const rebote = pose === 'caminar' && !quieto ? Math.abs(Math.sin(t * 9)) * 0.035 : 0;
    const respira = quieto || pose === 'caminar' ? 0 : Math.sin(t * 1.6) * 0.006;

    const partes = [];
    // a: hacia adelante, b: hacia el costado (izquierda +), en baldosas.
    const pieza = (a, b, largo, ancho, z, h, c, extra = {}) => {
      const cx = x + fx * a + lx * b;
      const cy = y + fy * a + ly * b;
      const w = fx ? largo : ancho;
      const dd = fx ? ancho : largo;
      partes.push({ k: p.profundidad(cx, cy) + z * 0.02, c: { x: cx - w / 2, y: cy - dd / 2, z, w, d: dd, h, color: c, borde: 0.62, ...extra } });
    };

    const { piel, pelo, ropa, camisa, pantalon, prenda, peinado, accesorio } = ap;
    const zapato = '#262B33';
    let zT;
    let hT;
    if (sentado) {
      for (const s of [-1, 1]) {
        pieza(0.15, s * 0.1, 0.34, 0.14, 0.44, 0.12, pantalon, { borde: 0 });
        pieza(0.29, s * 0.1, 0.12, 0.13, 0.06, 0.38, pantalon, { borde: 0 });
        pieza(0.33, s * 0.1, 0.2, 0.13, 0, 0.06, zapato, { borde: 0 });
      }
      zT = 0.5;
      hT = 0.42;
    } else {
      for (const s of [-1, 1]) {
        pieza(s * paso * 0.1 + 0.03, s * 0.1, 0.2, 0.13, rebote * 0.3, 0.06, zapato, { borde: 0 });
        pieza(s * paso * 0.1, s * 0.1, 0.15, 0.13, 0.06, 0.34 + rebote, pantalon, { borde: 0 });
      }
      zT = 0.4 + rebote;
      hT = 0.46;
    }
    hT += respira;
    // torso y prenda
    pieza(0, 0, 0.26, 0.42, zT, hT, ropa);
    const frente = 0.131;
    if (prenda === 'saco') {
      pieza(frente, 0, 0.012, 0.13, zT + 0.12, hT - 0.12, camisa, { borde: 0 });
      if (accesorio === 'corbata') pieza(frente + 0.006, 0, 0.012, 0.045, zT + 0.14, hT - 0.17, color, { borde: 0 });
    } else if (prenda === 'camisa') {
      for (const s of [-1, 1]) pieza(frente, s * 0.05, 0.012, 0.07, zT + hT - 0.06, 0.05, tono(ropa, 0.88), { borde: 0 });
      pieza(frente, 0, 0.012, 0.012, zT + 0.06, hT - 0.12, tono(ropa, 0.85), { borde: 0 });
    } else {
      pieza(0.04, 0, 0.18, 0.22, zT + hT - 0.01, 0.025, camisa, { borde: 0 });
    }
    if (accesorio === 'gafete') {
      pieza(frente + 0.004, 0.1, 0.012, 0.09, zT + 0.16, 0.12, '#FFFFFF', { borde: 0.7 });
      pieza(frente + 0.01, 0.1, 0.012, 0.09, zT + 0.24, 0.03, color, { borde: 0 });
    }
    const hombro = zT + hT;
    const manga = ropa;

    // brazos
    const colgando = (s, adelante = 0) => {
      pieza(adelante, s * 0.265, 0.12, 0.1, hombro - 0.32, 0.3, manga, { borde: 0 });
      pieza(adelante, s * 0.265, 0.1, 0.09, hombro - 0.41, 0.09, piel, { borde: 0 });
    };
    const alFrente = (s, sube = 0) => {
      pieza(0.2, s * 0.2, 0.3, 0.1, hombro - 0.3 + sube, 0.09, manga, { borde: 0 });
      pieza(0.39, s * 0.2, 0.09, 0.09, hombro - 0.3 + sube, 0.08, piel, { borde: 0 });
    };
    if (pose === 'caminar') {
      colgando(-1, paso * 0.09);
      colgando(1, -paso * 0.09);
    } else if (pose === 'teclear') {
      alFrente(-1, quieto ? 0 : Math.abs(Math.sin(t * 17)) * 0.03);
      alFrente(1, quieto ? 0 : Math.abs(Math.cos(t * 17)) * 0.03);
    } else if (pose === 'leer') {
      alFrente(-1);
      alFrente(1);
    } else if (pose === 'pensar') {
      colgando(-1);
      pieza(0.13, 0.13, 0.1, 0.1, hombro - 0.2, 0.26, manga, { borde: 0 });
      pieza(0.15, 0.1, 0.09, 0.09, hombro + 0.06, 0.08, piel, { borde: 0 });
    } else if (pose === 'mano') {
      colgando(-1);
      const saluda = quieto ? 0 : Math.sin(t * 5) * 0.035;
      pieza(0, 0.265 + saluda, 0.11, 0.1, hombro - 0.06, 0.36, manga, { borde: 0 });
      pieza(0, 0.265 + saluda, 0.1, 0.09, hombro + 0.3, 0.09, piel, { borde: 0 });
    } else if (pose === 'cafe') {
      colgando(-1);
      const sorbo = !quieto && Math.sin(t * 0.9) > 0.75 ? 0.2 : 0;
      pieza(0.17, 0.2, 0.22, 0.1, hombro - 0.3 + sorbo, 0.09, manga, { borde: 0 });
      pieza(0.3, 0.2, 0.09, 0.09, hombro - 0.24 + sorbo, 0.11, '#FFFFFF', { borde: 0.75 });
    } else {
      colgando(-1);
      colgando(1);
    }

    // cuello, cabeza y cara
    const aH = pose === 'leer' ? 0.03 : 0;
    pieza(aH, 0, 0.12, 0.12, hombro, 0.04, piel, { borde: 0 });
    const zH = hombro + 0.03 + (pose === 'pensar' && !quieto ? Math.sin(t * 1.2) * 0.008 : 0);
    const C = 0.36; // lado de la cabeza
    const m = C / 2;
    pieza(aH, 0, C, C, zH, 0.34, piel, { borde: 0.8 });
    const cara = aH + m + 0.003;
    const parpadea = !quieto && t % 4.3 < 0.13;
    if (!parpadea) for (const s of [-1, 1]) pieza(cara, s * 0.08, 0.008, 0.05, zH + 0.15, 0.06, '#1F2A3A', { borde: 0 });
    for (const s of [-1, 1]) pieza(cara + 0.001, s * 0.08, 0.008, 0.07, zH + 0.235, 0.02, tono(pelo, 0.85), { borde: 0 });
    if (accesorio !== 'barba') pieza(cara, 0, 0.008, 0.08, zH + 0.07, 0.016, '#A95C52', { borde: 0 });

    // pelo: siempre hay casco, nuca y patillas; el peinado agrega lo suyo
    const capa = peinado === 'rizado' ? 0.11 : 0.08;
    pieza(aH - 0.01, 0, C + 0.02, C + 0.03, zH + 0.3, capa, pelo, { borde: 0.75 });
    pieza(aH - m - 0.015, 0, 0.03, C + 0.03, zH + 0.1, 0.22, pelo, { borde: 0 });
    for (const s of [-1, 1]) pieza(aH - 0.05, s * (m + 0.012), 0.26, 0.022, zH + 0.17, 0.15, pelo, { borde: 0 });
    if (peinado === 'copete') pieza(aH + 0.08, 0, 0.18, C - 0.02, zH + 0.37, 0.08, pelo, { borde: 0.75 });
    if (peinado === 'flequillo') pieza(cara + 0.004, 0, 0.012, C - 0.04, zH + 0.25, 0.07, pelo, { borde: 0 });
    if (peinado === 'rizado') for (const [u, v] of [[-0.09, -0.09], [-0.09, 0.09], [0.07, -0.09], [0.07, 0.09]]) pieza(aH + u, v, 0.15, 0.15, zH + 0.39, 0.07, pelo, { borde: 0.75 });
    if (peinado === 'largo') {
      pieza(aH - m - 0.03, 0, 0.05, C + 0.04, zH - 0.18, 0.5, pelo, { borde: 0 });
      for (const s of [-1, 1]) pieza(aH - 0.04, s * (m + 0.016), 0.28, 0.026, zH - 0.08, 0.38, pelo, { borde: 0 });
    }
    if (peinado === 'coleta') {
      pieza(aH - m - 0.07, 0, 0.1, 0.1, zH + 0.0, 0.28, pelo, { borde: 0.7 });
      pieza(aH - m - 0.04, 0, 0.05, 0.11, zH + 0.26, 0.04, color, { borde: 0 });
    }
    if (peinado === 'mono') pieza(aH - 0.1, 0, 0.17, 0.17, zH + 0.38, 0.13, pelo, { borde: 0.75 });

    // accesorios de la cabeza
    if (accesorio === 'lentes') {
      const marco = '#2A2F38';
      for (const s of [-1, 1]) {
        pieza(cara + 0.006, s * 0.08, 0.008, 0.11, zH + 0.205, 0.014, marco, { borde: 0 });
        pieza(cara + 0.006, s * 0.08, 0.008, 0.11, zH + 0.12, 0.012, marco, { borde: 0 });
        pieza(cara + 0.006, s * 0.135, 0.008, 0.012, zH + 0.12, 0.1, marco, { borde: 0 });
      }
      pieza(cara + 0.006, 0, 0.008, 0.05, zH + 0.19, 0.012, marco, { borde: 0 });
    }
    if (accesorio === 'audifonos') {
      const negro = '#2A2F38';
      pieza(aH - 0.02, 0, 0.06, C + 0.08, zH + 0.39, 0.04, negro, { borde: 0 });
      for (const s of [-1, 1]) {
        pieza(aH - 0.02, s * (m + 0.03), 0.05, 0.03, zH + 0.22, 0.2, negro, { borde: 0 });
        pieza(aH - 0.02, s * (m + 0.03), 0.15, 0.05, zH + 0.1, 0.15, color, { borde: 0.7 });
      }
    }
    if (accesorio === 'barba') {
      pieza(aH + 0.05, 0, C - 0.08, C + 0.02, zH - 0.02, 0.1, pelo, { borde: 0 });
      pieza(cara + 0.004, 0, 0.012, C - 0.06, zH - 0.01, 0.09, pelo, { borde: 0 });
    }

    // sombra y dibujo de atrás hacia adelante
    elipsePiso(ctx, p, x, y, 0.32);
    ctx.fillStyle = 'rgba(31,42,58,0.16)';
    ctx.fill();
    partes.sort((a, b) => a.k - b.k);
    for (const parte of partes) caja(ctx, p, parte.c);

    const [sx1, sy1] = p.a(x, y, 0);
    const [, sy2] = p.a(x, y, zH + 0.48);
    const medio = 0.3 * 64 * p.zoom;
    this._cajasActor.push({ id: actor.id, x: sx1 - medio, y: sy2, w: medio * 2, h: sy1 - sy2 + 6 * p.zoom, cima: [sx1, sy2] });
  }

  _dibujarRobot(actor, agente, color) {
    const { ctx, p } = this;
    const x = actor.x;
    const y = actor.y;
    const trabajando = agente.estado === 'trabajando';
    const flota = this.reducirMovimiento ? 0 : Math.sin(this.tiempo * 3 + actor.fase) * 0.02;
    elipsePiso(ctx, p, x, y, 0.34);
    ctx.fillStyle = 'rgba(31,42,58,0.16)';
    ctx.fill();
    caja(ctx, p, { x: x - 0.26, y: y - 0.22, z: 0, w: 0.52, d: 0.44, h: 0.14, color: '#3A4250', borde: 0 });
    caja(ctx, p, { x: x - 0.22, y: y - 0.2, z: 0.16 + flota, w: 0.44, d: 0.4, h: 0.5, color: '#B8C2CE' });
    const zc = 0.68 + flota;
    const visor = trabajando ? tono(color, 1.25 + 0.15 * Math.sin(this.tiempo * 8)) : '#2A3442';
    caja(ctx, p, { x: x - 0.18, y: y - 0.17, z: zc, w: 0.36, d: 0.34, h: 0.3, color: '#D3DAE3', caras: { '+y': visor, '+x': '#C3CBD6', emite: trabajando ? ['+y'] : [] } });
    caja(ctx, p, { x: x - 0.02, y: y - 0.02, z: zc + 0.3, w: 0.04, d: 0.04, h: 0.16, color: COLORES.metal, borde: 0 });
    caja(ctx, p, { x: x - 0.05, y: y - 0.05, z: zc + 0.46, w: 0.1, d: 0.1, h: 0.08, color: trabajando ? '#3DDC97' : '#8996A6', borde: 0, emite: trabajando });
    const [sx1, sy1] = p.a(x, y, 0);
    const [, sy2] = p.a(x, y, zc + 0.6);
    const medio = 0.3 * 64 * p.zoom;
    this._cajasActor.push({ id: actor.id, x: sx1 - medio, y: sy2, w: medio * 2, h: sy1 - sy2 + 6 * p.zoom, cima: [sx1, sy2] });
  }

  _dibujarRotulos() {
    const { ctx, p } = this;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    const vista = { x0: 10, x1: p.ancho - this.margenDerecho() - 10, y0: 66, y1: p.alto - this.margenInferior() - 4 };
    for (const sala of this.escena.salas) {
      if (!sala.principal && p.zoom < 0.5) continue;
      const tam = sala.principal ? Math.max(11, Math.min(18, 15 * p.zoom)) : Math.max(9.5, Math.min(13, 11 * p.zoom));
      ctx.font = `${sala.principal ? 600 : 500} ${tam}px ${FUENTE}`;
      // El rótulo va al centro del borde de la sala más cercano a quien mira,
      // un poco hacia adentro: así queda dentro de la sala con cualquier giro.
      const m = 0.8;
      const r = sala.rotulo ?? sala;
      const bordes = [
        [r.x0 + r.w / 2, r.y0 + m],
        [r.x0 + r.w - m, r.y0 + r.d / 2],
        [r.x0 + r.w / 2, r.y0 + r.d - m],
        [r.x0 + m, r.y0 + r.d / 2],
      ];
      bordes.sort((a, b) => p.profundidad(b[0], b[1]) - p.profundidad(a[0], a[1]));
      const anchoTexto = ctx.measureText(sala.nombre).width;
      const libreDeEtiquetas = (x, y) => ![...this._etiquetas.values()].some((o) => x - anchoTexto / 2 < o.bx + o.w && o.bx < x + anchoTexto / 2 && y - tam / 2 < o.by + o.h && o.by < y + tam / 2);
      const mejor = bordes.find((b) => libreDeEtiquetas(...p.a(b[0], b[1], 0))) ?? bordes[0];
      const [sx, sy] = p.a(mejor[0], mejor[1], 0);
      const ancho = anchoTexto;
      const cabe = (x, y) => x - ancho / 2 >= vista.x0 && x + ancho / 2 <= vista.x1 && y - tam / 2 >= vista.y0 && y + tam / 2 <= vista.y1;
      let tx = sx;
      let ty = sy;
      if (!cabe(tx, ty)) {
        // Con la cámara cerca la esquina queda fuera de la pantalla: el rótulo
        // se muda al punto visible de la sala más cercano a esa esquina.
        let menor = Infinity;
        let hallado = null;
        for (let i = r.x0 + m; i <= r.x0 + r.w - m; i += 0.5) {
          for (let j = r.y0 + m; j <= r.y0 + r.d - m; j += 0.5) {
            const dist = (i - mejor[0]) ** 2 + (j - mejor[1]) ** 2;
            if (dist >= menor) continue;
            const [qx, qy] = p.a(i, j, 0);
            if (cabe(qx, qy)) {
              menor = dist;
              hallado = [qx, qy];
            }
          }
        }
        if (!hallado) continue;
        [tx, ty] = hallado;
      }
      tx = Math.round(tx);
      ty = Math.round(ty);
      ctx.lineWidth = 3;
      const noche = ambiente.noche > 0.5;
      ctx.strokeStyle = noche ? 'rgba(12,17,30,0.85)' : 'rgba(247,249,251,0.85)';
      ctx.strokeText(sala.nombre, tx, ty);
      ctx.fillStyle = noche ? (sala.principal ? tono(sala.color, 1.45) : '#AEB9C8') : sala.principal ? tono(sala.color, 0.6) : '#6B7787';
      ctx.fillText(sala.nombre, tx, ty);
    }
  }

  // Halo en el piso: de lejos se ve quién está ocupado sin leer nada.
  // Trabajando: disco y onda azul. Te espera: onda roja más rápida.
  // Espera a su equipo: anillo punteado ámbar que gira despacio. Libre: nada.
  _dibujarHalos() {
    const { ctx, p } = this;
    const quieto = this.reducirMovimiento;
    for (const actor of this.actores.values()) {
      const agente = this.agentes.get(actor.id);
      const e = ESTADOS[agente.estado];
      if (!e || !OCUPADO.has(agente.estado)) continue;
      const apagado = this._resaltado && this._resaltado !== agente.estado;
      const a = apagado ? 0.25 : 1;
      const ancho = Math.max(1, 1.8 * p.zoom);
      elipsePiso(ctx, p, actor.x, actor.y, 0.5);
      ctx.fillStyle = tono(e.color, 1, (agente.estado === 'esperando' ? 0.08 : 0.14) * a);
      ctx.fill();
      if (agente.estado === 'esperando') {
        ctx.save();
        ctx.setLineDash([5 * p.zoom + 2, 4 * p.zoom + 2]);
        ctx.lineDashOffset = quieto ? 0 : -this.tiempo * 8;
        elipsePiso(ctx, p, actor.x, actor.y, 0.56);
        ctx.strokeStyle = tono(e.color, 1, 0.85 * a);
        ctx.lineWidth = ancho;
        ctx.stroke();
        ctx.restore();
        continue;
      }
      elipsePiso(ctx, p, actor.x, actor.y, 0.5);
      ctx.strokeStyle = tono(e.color, 1, 0.75 * a);
      ctx.lineWidth = ancho;
      ctx.stroke();
      if (quieto) continue;
      const periodo = agente.estado === 'consulta' ? 1.1 : 2.2;
      const u = ((this.tiempo + hash(actor.id) % 10 / 10) % periodo) / periodo;
      elipsePiso(ctx, p, actor.x, actor.y, 0.5 + u * 0.55);
      ctx.strokeStyle = tono(e.color, 1, (1 - u) * 0.6 * a);
      ctx.lineWidth = ancho;
      ctx.stroke();
    }
  }

  /** Resalta a los agentes en un estado (o a nadie con null): los demás se atenúan. */
  resaltar(estado) {
    this._resaltado = estado || null;
  }

  // Una sola tarjeta por agente, sobre su cabeza.
  // Ocupado: ícono del estado, nombre y lo que hace, con borde del color del estado.
  // Libre o en descanso: solo el nombre, discreto; si choca con otra tarjeta se oculta.
  _planearTarjetas() {
    const { ctx, p } = this;
    const nombresCompletos = p.zoom > 0.62;
    const rango = (id) => {
      const e = this.agentes.get(id)?.estado;
      if (e === 'consulta') return 0;
      if (id === this.seleccion || id === this.encima) return 1;
      return 2 + (ESTADOS[e]?.orden ?? 5);
    };
    const orden = [...this._cajasActor].sort((a, b) => rango(a.id) - rango(b.id));
    const puestas = [];
    this._etiquetas = new Map();
    for (const caja of orden) {
      const agente = this.agentes.get(caja.id);
      const estado = ESTADOS[agente.estado] ? agente.estado : 'libre';
      const destacado = caja.id === this.seleccion || caja.id === this.encima;
      const ocupado = OCUPADO.has(estado);
      if (this._resaltado && this._resaltado !== estado && !destacado) continue;
      const tam = Math.max(11, Math.min(14, 12.5 * p.zoom));
      const nombre = nombresCompletos || destacado || ocupado ? agente.nombre : nombreCorto(agente.nombre);
      const detalle = ocupado ? textoDetalle(agente, destacado ? 34 : 22) : estado === 'descanso' ? 'En descanso' : null;
      let texto = detalle ?? '';
      if (detalle === 'Pensando' && !this.reducirMovimiento) texto += '.'.repeat(1 + (Math.floor(this.tiempo * 2.5) % 3));
      ctx.font = `700 ${tam}px ${FUENTE}`;
      const wNombre = ctx.measureText(nombre).width;
      ctx.font = `500 ${tam - 1}px ${FUENTE}`;
      const wDetalle = detalle ? Math.max(ctx.measureText(texto).width, detalle === 'Pensando' ? ctx.measureText('Pensando...').width : 0) : 0;
      const icono = ocupado || estado === 'descanso' ? tam * 1.45 : tam * 0.55;
      const pad = tam * 0.6;
      const w = Math.round(pad + icono + tam * 0.5 + Math.max(wNombre, wDetalle) + pad);
      const h = Math.round(detalle ? tam * 3.05 : tam * 1.75);
      const rebote = estado === 'consulta' && !this.reducirMovimiento ? Math.abs(Math.sin(this.tiempo * 3.2)) * 3 : 0;
      let bx = Math.round(caja.cima[0] - w / 2);
      let by = Math.round(caja.cima[1] - h - 9 - rebote);
      const choca = (x, y) => puestas.some((o) => x < o.bx + o.w + 2 && o.bx < x + w + 2 && y < o.by + o.h + 2 && o.by < y + h + 2);
      let corrida = false;
      if (choca(bx, by)) {
        if (ocupado || destacado) {
          // Las ocupadas nunca se ocultan: suben hasta encontrar lugar.
          for (let i = 0; i < 6 && choca(bx, by); i++) by -= Math.round(h * 0.55);
        } else {
          // Las discretas buscan un hueco cerca (arriba o a un lado) con una línea a su cabeza;
          // solo se ocultan si no cabe en ningún lado.
          const sube = Math.round(h + 4);
          const lado = Math.round(w / 2 + 6);
          const hueco = [[0, -sube], [-lado, 0], [lado, 0], [-lado, -sube], [lado, -sube], [0, -2 * sube]].find(([dx, dy]) => !choca(bx + dx, by + dy));
          if (!hueco) continue;
          bx += hueco[0];
          by += hueco[1];
          corrida = true;
        }
      }
      const et = { id: caja.id, nombre, texto, estado, ocupado, destacado, corrida, tam, icono, pad, w, h, bx, by, cima: caja.cima };
      puestas.push(et);
      this._etiquetas.set(caja.id, et);
    }
  }

  _dibujarTarjetas() {
    const { ctx } = this;
    // Primero las discretas, encima las ocupadas.
    const lista = [...this._etiquetas.values()].sort((a, b) => Number(a.ocupado || a.destacado) - Number(b.ocupado || b.destacado));
    for (const et of lista) {
      const agente = this.agentes.get(et.id);
      const area = this.areas.get(agente.area);
      const e = ESTADOS[et.estado];
      const { tam, w, h, bx, by, pad, icono } = et;
      const apagado = this._resaltado && this._resaltado !== et.estado && !et.destacado;
      ctx.save();
      ctx.globalAlpha = apagado ? 0.28 : 1;
      const radio = Math.min(h / 2, tam * 0.9);
      if (et.ocupado || et.destacado) {
        ctx.shadowColor = 'rgba(31,42,58,0.22)';
        ctx.shadowBlur = 10;
        ctx.shadowOffsetY = 3;
      }
      if (et.corrida) {
        // Etiqueta corrida para no tapar otra: una línea fina la une a su cabeza.
        ctx.beginPath();
        ctx.moveTo(Math.max(bx + 4, Math.min(bx + w - 4, et.cima[0])), by + h);
        ctx.lineTo(et.cima[0], et.cima[1] - 4);
        ctx.strokeStyle = e.linea;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      rectRedondeado(ctx, bx, by, w, h, radio);
      ctx.fillStyle = et.destacado && !et.ocupado ? '#FFFFFF' : e.suave;
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.lineWidth = et.ocupado ? 1.5 : 1;
      ctx.strokeStyle = et.destacado ? tono(area?.color ?? e.color, 0.85) : e.linea;
      ctx.stroke();
      if (et.ocupado) {
        // Piquito hacia la cabeza: la tarjeta es de esa persona.
        const px = Math.max(bx + radio, Math.min(bx + w - radio, et.cima[0]));
        ctx.beginPath();
        ctx.moveTo(px - 5, by + h - 0.5);
        ctx.lineTo(px, by + h + 6);
        ctx.lineTo(px + 5, by + h - 0.5);
        ctx.closePath();
        ctx.fillStyle = e.suave;
        ctx.fill();
        ctx.strokeStyle = e.linea;
        ctx.stroke();
        ctx.fillRect(px - 4.5, by + h - 2.5, 9, 2.5);
      }
      // Ícono del estado.
      const ix = bx + pad + icono / 2;
      const iy = by + h / 2;
      if (et.ocupado || et.estado === 'descanso') this._iconoEstado(et.estado, ix, iy, icono / 2);
      else {
        ctx.beginPath();
        ctx.arc(ix, iy, icono / 2, 0, Math.PI * 2);
        ctx.fillStyle = area?.color ?? e.color;
        ctx.fill();
      }
      // Nombre (y lo que hace).
      const tx = bx + pad + icono + tam * 0.5;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      if (et.texto) {
        ctx.font = `700 ${tam}px ${FUENTE}`;
        ctx.fillStyle = '#1F2A3A';
        ctx.fillText(et.nombre, tx, by + h * 0.34);
        ctx.font = `500 ${tam - 1}px ${FUENTE}`;
        ctx.fillStyle = et.estado === 'consulta' ? '#9E3020' : et.estado === 'esperando' ? '#8A5A12' : '#4A5568';
        ctx.fillText(et.texto, tx, by + h * 0.7);
      } else {
        ctx.font = `${et.destacado ? 700 : 600} ${tam}px ${FUENTE}`;
        ctx.fillStyle = et.destacado ? '#1F2A3A' : '#5B6677';
        ctx.fillText(et.nombre, tx, by + h / 2 + 0.5);
      }
      ctx.restore();
    }
  }

  _iconoEstado(estado, x, y, r) {
    const { ctx } = this;
    const e = ESTADOS[estado];
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = e.color;
    ctx.fill();
    ctx.strokeStyle = '#FFFFFF';
    ctx.fillStyle = '#FFFFFF';
    ctx.lineWidth = Math.max(1.4, r * 0.22);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (estado === 'trabajando') {
      // Arco que gira: está trabajando ahora mismo.
      const g = this.reducirMovimiento ? 0 : this.tiempo * 4.2;
      ctx.beginPath();
      ctx.arc(x, y, r * 0.5, g, g + Math.PI * 1.35);
      ctx.stroke();
    } else if (estado === 'consulta') {
      ctx.font = `800 ${r * 1.35}px ${FUENTE}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('?', x, y + r * 0.06);
    } else if (estado === 'esperando') {
      // Reloj de arena.
      const a = r * 0.42;
      ctx.beginPath();
      ctx.moveTo(x - a, y - a * 1.15);
      ctx.lineTo(x + a, y - a * 1.15);
      ctx.lineTo(x - a, y + a * 1.15);
      ctx.lineTo(x + a, y + a * 1.15);
      ctx.closePath();
      ctx.stroke();
    } else if (estado === 'descanso') {
      // Luna.
      ctx.beginPath();
      ctx.arc(x - r * 0.05, y, r * 0.48, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x + r * 0.22, y - r * 0.14, r * 0.42, 0, Math.PI * 2);
      ctx.fillStyle = e.color;
      ctx.fill();
    }
  }

  _puntoPantalla(agenteId) {
    if (!agenteId) return [this.p.ancho / 2 - this.margenDerecho() / 2, this.p.alto - this.margenInferior() / 2];
    const puesto = this.escena.puestos.get(agenteId);
    if (!puesto) return null;
    return this.p.a(puesto.monitor.x, puesto.monitor.y + 0.4, puesto.monitor.z);
  }

  _dibujarTokens() {
    const { ctx, p } = this;
    const vivos = [];
    for (const tk of this.tokens) {
      const u = (this.tiempo - tk.inicio) / tk.duracion;
      const a = this._puntoPantalla(tk.de);
      const b = this._puntoPantalla(tk.a);
      if (!a || !b) continue;
      if (u >= 1) {
        if (tk.a) {
          const puesto = this.escena.puestos.get(tk.a);
          this.pulsos.push({ x: puesto.asiento.x, y: puesto.asiento.y, color: tk.color, inicio: this.tiempo });
        }
        continue;
      }
      vivos.push(tk);
      const e = u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2; // suave
      const altura = Math.min(220, Math.hypot(b[0] - a[0], b[1] - a[1]) * 0.45 + 40) * Math.sin(Math.PI * e);
      const x = a[0] + (b[0] - a[0]) * e;
      const y = a[1] + (b[1] - a[1]) * e - altura;
      tk.rastro.push([x, y]);
      if (tk.rastro.length > 18) tk.rastro.shift();
      // rastro punteado
      ctx.fillStyle = tono(tk.color, 1, 0.5);
      tk.rastro.forEach(([rx, ry], i) => {
        if (i % 2) return;
        ctx.beginPath();
        ctx.arc(rx, ry, 1.2 + (i / tk.rastro.length) * 1.6, 0, Math.PI * 2);
        ctx.fill();
      });
      // sobre
      const s = Math.max(0.8, Math.min(1.3, p.zoom)) * 1.1;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.sin(this.tiempo * 6) * 0.12);
      ctx.shadowColor = 'rgba(31,42,58,0.25)';
      ctx.shadowBlur = 8;
      ctx.shadowOffsetY = 3;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(-11 * s, -7.5 * s, 22 * s, 15 * s);
      ctx.restore();
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.sin(this.tiempo * 6) * 0.12);
      ctx.strokeStyle = tk.color;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-11 * s, -7.5 * s);
      ctx.lineTo(0, 1.5 * s);
      ctx.lineTo(11 * s, -7.5 * s);
      ctx.stroke();
      ctx.fillStyle = tk.color;
      ctx.fillRect(-11 * s, 5.5 * s, 22 * s, 2 * s);
      ctx.restore();
    }
    this.tokens = vivos;
  }

  // ------------------------------------------------------------- entrada

  _actorEn(sx, sy) {
    let elegido = null;
    for (const c of this._cajasActor) {
      if (sx >= c.x && sx <= c.x + c.w && sy >= c.y && sy <= c.y + c.h) elegido = c.id; // el último es el de adelante
    }
    return elegido;
  }

  _instalarEntrada() {
    const c = this.canvas;
    let arrastre = null;
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      arrastre = { x: e.clientX, y: e.clientY, movido: false };
    });
    c.addEventListener('pointermove', (e) => {
      const r = c.getBoundingClientRect();
      if (arrastre) {
        const dx = e.clientX - arrastre.x;
        const dy = e.clientY - arrastre.y;
        if (Math.abs(dx) + Math.abs(dy) > 3) arrastre.movido = true;
        if (arrastre.movido) {
          this.mover(dx, dy);
          this.camara.panX = this.objetivo.panX;
          this.camara.panY = this.objetivo.panY;
          arrastre.x = e.clientX;
          arrastre.y = e.clientY;
        }
      }
      this.encima = this._actorEn(e.clientX - r.left, e.clientY - r.top);
      c.style.cursor = arrastre?.movido ? 'grabbing' : this.encima ? 'pointer' : 'grab';
    });
    c.addEventListener('pointerup', (e) => {
      const r = c.getBoundingClientRect();
      if (arrastre && !arrastre.movido) {
        const id = this._actorEn(e.clientX - r.left, e.clientY - r.top);
        if (id) {
          this.seleccion = id;
          this.alSeleccionar(id);
        }
      }
      arrastre = null;
    });
    c.addEventListener('pointerleave', () => {
      this.encima = null;
    });
    c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const r = c.getBoundingClientRect();
        this.acercar(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
      },
      { passive: false },
    );
    // Safari no manda el pellizco del trackpad como rueda: sin esto agranda la
    // página entera en vez de acercar la cámara.
    let escalaPrevia = 1;
    c.addEventListener('gesturestart', (e) => {
      e.preventDefault();
      escalaPrevia = 1;
    });
    c.addEventListener('gesturechange', (e) => {
      e.preventDefault();
      const r = c.getBoundingClientRect();
      this.acercar(e.scale / escalaPrevia, e.clientX - r.left, e.clientY - r.top);
      escalaPrevia = e.scale;
    });
    c.addEventListener('keydown', (e) => {
      const paso = 60;
      const acciones = {
        ArrowLeft: () => this.mover(paso, 0),
        ArrowRight: () => this.mover(-paso, 0),
        ArrowUp: () => this.mover(0, paso),
        ArrowDown: () => this.mover(0, -paso),
        '+': () => this.acercar(1.2),
        '=': () => this.acercar(1.2),
        '-': () => this.acercar(1 / 1.2),
        q: () => this.girar(-1),
        e: () => this.girar(1),
        0: () => this.encuadrar(),
      };
      const accion = acciones[e.key];
      if (accion) {
        e.preventDefault();
        accion();
      }
    });
  }
}
