// Tareas programadas. Cuatro tipos:
//   peticion     → a la hora indicada le deja una petición a un agente (usa IA)
//   recordatorio → aparece un aviso en la oficina (sin IA)
//   verificar    → el autómata revisa que una web o servicio responda (sin IA)
//   comando      → el autómata corre un comando del catálogo de la configuración (sin IA)
// Los comandos solo se definen en el archivo del equipo: desde el navegador se
// puede elegir uno del catálogo, nunca escribir uno nuevo.
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describir, leerCron, siguiente } from './cron.mjs';
import { ErrorDeUso, PRIORIDADES } from './orquestador.mjs';

export const TIPOS = ['peticion', 'recordatorio', 'verificar', 'comando'];
const MAX_HISTORIAL = 20;
const MAX_AVISOS = 200;
const MAX_SALIDA = 4000;

const id = () => randomUUID().replace(/-/g, '').slice(0, 10);

export class Agenda extends EventEmitter {
  constructor({ config, orquestador, directorio, ahora = () => Date.now(), fetchImpl = globalThis.fetch, intervaloMs = 15_000 }) {
    super();
    this.config = config;
    this.orq = orquestador;
    this.archivo = path.join(directorio, 'agenda.json');
    this.directorio = directorio;
    this.ahora = ahora;
    this.fetch = fetchImpl;
    this.intervaloMs = intervaloMs;
    this.programaciones = new Map();
    this.avisos = [];
    this.semillas = new Set();
    this.comandos = new Map(config.comandos.map((c) => [c.id, c]));
    this._corriendo = new Set();
    this._cola = Promise.resolve();
  }

  // ---------------------------------------------------------------- carga y guardado

  async cargar() {
    await mkdir(this.directorio, { recursive: true });
    let datos = null;
    try {
      datos = JSON.parse(await readFile(this.archivo, 'utf8'));
    } catch (e) {
      if (e.code !== 'ENOENT') {
        await rename(this.archivo, `${this.archivo}.danado-${Date.now()}`).catch(() => {});
        console.warn('[agenda] agenda.json estaba dañado; se apartó y se empieza de nuevo.');
      }
    }
    for (const p of datos?.programaciones ?? []) this.programaciones.set(p.id, p);
    this.avisos = datos?.avisos ?? [];
    this.semillas = new Set(datos?.semillas ?? []);

    // Programaciones de ejemplo de la configuración: se agregan una sola vez.
    for (const s of this.config.programaciones) {
      if (!s.id || this.semillas.has(s.id)) continue;
      this.semillas.add(s.id);
      if (this.programaciones.has(s.id)) continue;
      try {
        const p = this._validar(s);
        p.id = s.id;
        this.programaciones.set(p.id, p);
      } catch (e) {
        console.warn(`[agenda] Se ignoró la programación "${s.id}" de la configuración: ${e.message}`);
      }
    }
    for (const p of this.programaciones.values()) this._calcularProxima(p);
    this.guardarPronto();
  }

  guardarPronto() {
    clearTimeout(this._temporizador);
    this._temporizador = setTimeout(() => this.guardar(), 300);
    this._temporizador.unref?.();
  }

  guardar() {
    clearTimeout(this._temporizador);
    const contenido = JSON.stringify({ version: 1, programaciones: [...this.programaciones.values()], avisos: this.avisos, semillas: [...this.semillas] });
    const temporal = `${this.archivo}.tmp`;
    this._cola = this._cola
      .then(async () => {
        await writeFile(temporal, contenido);
        await rename(temporal, this.archivo);
      })
      .catch((e) => console.error('[agenda] no se pudo guardar:', e.message));
    return this._cola;
  }

  iniciar() {
    this._reloj = setInterval(() => this.revisar(), this.intervaloMs);
    this._reloj.unref?.();
    this.revisar();
  }

  async detener() {
    clearInterval(this._reloj);
    await this.guardar();
  }

  /** Ejecuta lo que ya tocaba. Si la oficina estuvo apagada, no se recuperan las ejecuciones perdidas. */
  revisar() {
    const ahora = this.ahora();
    for (const p of this.programaciones.values()) {
      if (!p.activa || !p.proxima || p.proxima > ahora || this._corriendo.has(p.id)) continue;
      this._calcularProxima(p, ahora);
      // Si su autómata está en descanso por orden, esta vez no se ejecuta.
      if (['verificar', 'comando'].includes(p.tipo) && this.orq.estaPausado?.(p.agente)) continue;
      this.ejecutar(p.id, { manual: false }).catch((e) => console.error('[agenda]', e));
    }
  }

  // ---------------------------------------------------------------- API pública

  crear(datos) {
    const p = this._validar(datos);
    this.programaciones.set(p.id, p);
    this._calcularProxima(p);
    this._publicar(p);
    return p;
  }

  actualizar(idProg, cambios) {
    const actual = this._prog(idProg);
    const p = this._validar({ ...actual, ...cambios, id: actual.id });
    p.creada = actual.creada;
    p.ultima = actual.ultima;
    p.historial = actual.historial;
    this.programaciones.set(p.id, p);
    this._calcularProxima(p);
    this._publicar(p);
    return p;
  }

  eliminar(idProg) {
    this._prog(idProg);
    this.programaciones.delete(idProg);
    this.guardarPronto();
    this.emit('programacion-borrada', { id: idProg });
  }

  async ejecutar(idProg, { manual = true } = {}) {
    const p = this._prog(idProg);
    if (this._corriendo.has(p.id)) throw new ErrorDeUso('Esa tarea programada ya se está ejecutando.');
    this._corriendo.add(p.id);
    this._publicar(p);
    const inicio = this.ahora();
    let r;
    try {
      r = await this._hacer(p);
    } catch (e) {
      r = { ok: false, resumen: e.message };
    } finally {
      this._corriendo.delete(p.id);
    }
    const entrada = { t: inicio, ok: r.ok, resumen: r.resumen, duracion: this.ahora() - inicio, manual, ...(r.salida ? { salida: r.salida } : {}), ...(r.tarea ? { tarea: r.tarea } : {}) };
    // Puede haberse eliminado mientras corría.
    if (!this.programaciones.has(p.id)) return entrada;
    p.ultima = entrada;
    p.historial = [entrada, ...(p.historial ?? [])].slice(0, MAX_HISTORIAL);
    if (['verificar', 'comando'].includes(p.tipo)) this._alertar(p, entrada);
    this._publicar(p);
    return entrada;
  }

  atenderAviso(idAviso) {
    const a = this.avisos.find((x) => x.id === idAviso);
    if (!a) throw new ErrorDeUso('No existe ese aviso.', 404);
    a.atendido = this.ahora();
    this.guardarPronto();
    this.emit('aviso', a);
    return a;
  }

  snapshot() {
    return {
      programaciones: [...this.programaciones.values()].map((p) => this.publica(p)),
      avisos: this.avisos.slice(-100),
      comandos: [...this.comandos.values()].map((c) => ({ id: c.id, nombre: c.nombre, descripcion: c.descripcion, linea: c.comando.join(' '), carpeta: c.carpeta })),
    };
  }

  publica(p) {
    return { ...p, frecuencia: describir(p.horario), corriendo: this._corriendo.has(p.id) };
  }

  // ---------------------------------------------------------------- ejecución

  async _hacer(p) {
    if (p.tipo === 'peticion') {
      const t = this.orq.crearPeticion({ texto: p.texto, agente: p.agente, prioridad: p.prioridad, titulo: p.nombre, programacion: p.id });
      return { ok: true, resumen: `Le dejó la tarea a ${this.orq.agentesPorId.get(t.agente).nombre}.`, tarea: t.id };
    }
    if (p.tipo === 'recordatorio') {
      this._nuevoAviso({ tipo: 'recordatorio', titulo: p.nombre, texto: p.texto, programacion: p.id });
      return { ok: true, resumen: 'Se mostró el recordatorio.' };
    }
    if (p.tipo === 'verificar') {
      let host = p.url;
      try {
        host = new URL(p.url).host;
      } catch {}
      return this.orq.trabajoAutomatico(p.agente, `Revisando ${host}`, () => this._verificar(p));
    }
    const cmd = this.comandos.get(p.comando);
    if (!cmd) return { ok: false, resumen: `El comando "${p.comando}" ya no está en el catálogo.` };
    return this.orq.trabajoAutomatico(p.agente, `Ejecutando «${cmd.nombre}»`, () => this._comando(cmd));
  }

  async _verificar(p) {
    const inicio = Date.now();
    const limite = (p.tiempo_max_seg ?? 15) * 1000;
    try {
      const res = await this.fetch(p.url, { redirect: 'follow', signal: AbortSignal.timeout(limite), headers: { 'User-Agent': 'AgentWorkspace/0.2' } });
      const ms = Date.now() - inicio;
      if (res.status >= 400) {
        await res.body?.cancel?.().catch(() => {});
        return { ok: false, resumen: `Respondió con error ${res.status} en ${ms} ms.` };
      }
      if (p.contiene) {
        const texto = await res.text();
        if (!texto.includes(p.contiene)) return { ok: false, resumen: `Respondió ${res.status}, pero no aparece «${p.contiene}».` };
      } else {
        await res.body?.cancel?.().catch(() => {});
      }
      return { ok: true, resumen: `Respondió ${res.status} en ${ms} ms.` };
    } catch (e) {
      const motivo = e?.name === 'TimeoutError' || e?.name === 'AbortError' ? `no respondió en ${limite / 1000} s` : e?.cause?.code ?? e?.message ?? String(e);
      return { ok: false, resumen: `No respondió: ${motivo}.` };
    }
  }

  _comando(cmd) {
    return new Promise((resolve) => {
      let salida = '';
      let terminado = false;
      const fin = (r) => {
        if (terminado) return;
        terminado = true;
        clearTimeout(limite);
        resolve({ ...r, salida: salida.trim().slice(-MAX_SALIDA) || undefined });
      };
      const hijo = spawn(cmd.comando[0], cmd.comando.slice(1), { cwd: cmd.carpeta, shell: false, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
      const juntar = (d) => {
        salida = (salida + d.toString()).slice(-MAX_SALIDA * 2);
      };
      hijo.stdout.on('data', juntar);
      hijo.stderr.on('data', juntar);
      const limite = setTimeout(() => {
        hijo.kill('SIGTERM');
        fin({ ok: false, resumen: `Se pasó del tiempo máximo (${cmd.tiempo_max_seg} s).` });
      }, cmd.tiempo_max_seg * 1000);
      hijo.on('error', (e) => fin({ ok: false, resumen: e.code === 'ENOENT' ? `No se encontró el programa "${cmd.comando[0]}".` : `No se pudo ejecutar: ${e.message}` }));
      hijo.on('close', (codigo) => fin(codigo === 0 ? { ok: true, resumen: 'Terminó bien.' } : { ok: false, resumen: `Terminó con código ${codigo}.` }));
    });
  }

  // ---------------------------------------------------------------- avisos

  _nuevoAviso({ tipo, titulo, texto, programacion }) {
    const a = { id: id(), tipo, titulo, texto, programacion, t: this.ahora(), atendido: null, veces: 1 };
    this.avisos.push(a);
    if (this.avisos.length > MAX_AVISOS) {
      const i = this.avisos.findIndex((x) => x.atendido);
      this.avisos.splice(i >= 0 ? i : 0, 1);
    }
    this.guardarPronto();
    this.emit('aviso', a);
    return a;
  }

  /** Una alerta abierta por programación: si sigue fallando se actualiza; si se recupera, se cierra sola. */
  _alertar(p, entrada) {
    const abierta = this.avisos.find((a) => a.tipo === 'alerta' && a.programacion === p.id && !a.atendido);
    if (!entrada.ok) {
      if (abierta) {
        abierta.veces += 1;
        abierta.texto = entrada.resumen;
        abierta.t = this.ahora();
        this.guardarPronto();
        this.emit('aviso', abierta);
      } else {
        this._nuevoAviso({ tipo: 'alerta', titulo: p.nombre, texto: entrada.resumen, programacion: p.id });
      }
    } else if (abierta) {
      abierta.atendido = this.ahora();
      abierta.texto = `${abierta.texto} Ya se resolvió: ${entrada.resumen}`;
      this.guardarPronto();
      this.emit('aviso', abierta);
    }
  }

  // ---------------------------------------------------------------- validación

  _prog(idProg) {
    const p = this.programaciones.get(idProg);
    if (!p) throw new ErrorDeUso('No existe esa tarea programada.', 404);
    return p;
  }

  _calcularProxima(p, desde = this.ahora()) {
    if (!p.activa) {
      p.proxima = null;
      return;
    }
    const f = siguiente(leerCron(p.horario), new Date(desde));
    p.proxima = f ? f.getTime() : null;
  }

  _publicar(p) {
    this.guardarPronto();
    this.emit('programacion', this.publica(p));
  }

  _validar(d) {
    const texto = (v, max) => String(v ?? '').trim().slice(0, max);
    const tipo = d.tipo;
    if (!TIPOS.includes(tipo)) throw new ErrorDeUso('Elige un tipo: petición, recordatorio, revisar web o comando.');
    const nombre = texto(d.nombre, 120);
    if (!nombre) throw new ErrorDeUso('Ponle un nombre a la tarea programada.');
    let horario;
    try {
      horario = leerCron(d.horario).expresion;
    } catch (e) {
      throw new ErrorDeUso(`Horario inválido: ${e.message}`);
    }
    const p = {
      id: d.id ?? id(),
      nombre,
      tipo,
      horario,
      activa: d.activa !== false,
      creada: d.creada ?? this.ahora(),
      ultima: d.ultima ?? null,
      historial: d.historial ?? [],
    };
    const agentes = this.orq.agentesPorId;
    if (tipo === 'peticion') {
      p.texto = texto(d.texto, 20000);
      if (!p.texto) throw new ErrorDeUso('Escribe qué debe hacer el agente.');
      p.agente = d.agente || this.config.coordinador_por_defecto;
      if (agentes.get(p.agente)?.tipo !== 'ia') throw new ErrorDeUso('Elige un agente con IA para la petición.');
      p.prioridad = PRIORIDADES.includes(d.prioridad) ? d.prioridad : 'normal';
    } else if (tipo === 'recordatorio') {
      p.texto = texto(d.texto, 2000);
      if (!p.texto) throw new ErrorDeUso('Escribe el texto del recordatorio.');
    } else {
      p.agente = d.agente || this.config.automata_por_defecto;
      if (agentes.get(p.agente)?.tipo !== 'automata') throw new ErrorDeUso('Las tareas sin IA las hace un autómata; agrega uno en la configuración.');
      if (tipo === 'verificar') {
        let url;
        try {
          url = new URL(texto(d.url, 2000));
        } catch {
          throw new ErrorDeUso('La dirección web no es válida.');
        }
        if (!['http:', 'https:'].includes(url.protocol)) throw new ErrorDeUso('La dirección debe empezar con http:// o https://');
        p.url = url.toString();
        p.contiene = texto(d.contiene, 200) || null;
        p.tiempo_max_seg = Math.min(120, Math.max(2, Number(d.tiempo_max_seg) || 15));
      } else {
        if (!this.comandos.has(d.comando)) throw new ErrorDeUso('Elige un comando del catálogo (se definen en el archivo del equipo).');
        p.comando = d.comando;
      }
    }
    return p;
  }
}
