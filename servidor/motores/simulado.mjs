// Motor de práctica: no llama a Claude. Cada agente sigue el guion de su
// oficio, siempre igual: carga su skill, lee lo que le dejaron, hace los
// pasos propios de su rol y escribe un archivo real con la ESTRUCTURA de su
// entrega (sin contenido inventado). Sirve para ver el proceso completo
// —preguntas, reparto, dependencias, entrega y rondas de cambios— sin
// gastar uso.
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const DURACION = { Skill: 700, Read: 1100, Grep: 900, Glob: 700, WebSearch: 1800, WebFetch: 1500, Write: 2200, Edit: 1800, pensar: 1400 };

// '@previas' = leer la entrega de cada tarea de la que depende; '@entrega' = escribir su archivo.
const OFICIO_GENERAL = { nombre: 'Entrega', archivo: 'entrega.md', pasos: [['Read', 'el encargo'], '@previas', '@entrega'], secciones: ['Resultado'] };

// El guion de cada equipo (oficios por skill, a quién manda cada tema el director
// general y qué encargos arma cada director) vive en equipo/simulacion.json. Sin
// guion, la simulación reparte por las palabras del rol y la descripción de cada agente.
const regex = (x) => (x instanceof RegExp ? x : typeof x === 'string' && x ? new RegExp(x, 'i') : null);
export function prepararGuion(crudo = {}) {
  return {
    oficios: crudo.oficios ?? {},
    temas: (crudo.temas ?? []).map((t) => ({ ...t, patron: regex(t.patron) })).filter((t) => t.patron && t.agente),
    planes: Object.fromEntries(Object.entries(crudo.planes ?? {}).map(([k, v]) => [k, v.map((x) => ({ ...x, si: regex(x.si) }))])),
    preguntas: crudo.preguntas ?? {},
  };
}

const PALABRA = /[a-záéíóúñü]{4,}/g;
const raices = (texto) => new Set((String(texto).toLowerCase().match(PALABRA) ?? []).map((w) => w.normalize('NFD').replace(/[\u0300-\u036f]/g, '').slice(0, 5)));

/** Sin guion: elige a quién encargar por las palabras de su rol y descripción; si nadie encaja, al primero. */
function planGenerico(agente, tarea, agentesPorId) {
  const texto = raices(textoCompleto(tarea));
  const candidatos = agente.delega_a.map((id) => agentesPorId?.get(id)).filter(Boolean);
  if (!candidatos.length) return [];
  const puntos = (a) => [...raices(`${a.rol} ${a.descripcion}`)].filter((w) => texto.has(w)).length;
  let elegidos = candidatos.filter((a) => puntos(a) > 0);
  if (!elegidos.length) elegidos = [candidatos.find((a) => !a.coordinador) ?? candidatos[0]];
  // En el orden del equipo, cada uno parte de lo que dejó el anterior.
  return elegidos.map((a, i) => ({ clave: a.id, agente: a.id, titulo: `${a.rol}: ${tarea.titulo}`.slice(0, 120), depende_de: i ? [elegidos[i - 1].id] : [] }));
}

function abortado() {
  const e = new Error('Cancelada');
  e.name = 'AbortError';
  return e;
}

function esperar(ms, senal) {
  return new Promise((resolve, reject) => {
    if (senal?.aborted) return reject(abortado());
    const t = setTimeout(() => {
      senal?.removeEventListener('abort', alAbortar);
      resolve();
    }, ms);
    const alAbortar = () => {
      clearTimeout(t);
      reject(abortado());
    };
    senal?.addEventListener('abort', alAbortar, { once: true });
  });
}

const textoCompleto = (tarea) => [tarea.titulo, tarea.instrucciones, ...(tarea.respuestas ?? []).map((r) => r.respuesta), ...(tarea.cambios ?? []).map((c) => c.texto)].join('\n');

function planDe(agente, tarea, guion, agentesPorId) {
  const texto = textoCompleto(tarea);
  const permitido = (lista) => lista.filter((s) => agente.delega_a.includes(s.agente));
  if (guion.planes[agente.id]) {
    const todo = permitido(guion.planes[agente.id]);
    let elegidos = todo.filter((s) => !s.si || s.si.test(texto));
    if (!elegidos.some((s) => s.si)) elegidos = [...elegidos, ...todo.filter((s) => s.base && !elegidos.includes(s))];
    const claves = new Set(elegidos.map((s) => s.clave));
    return todo.filter((s) => claves.has(s.clave)).map((s) => ({ clave: s.clave, agente: s.agente, titulo: s.titulo, depende_de: (s.depende_de ?? []).filter((d) => claves.has(d)) }));
  }
  if (guion.temas.length) return permitido(guion.temas.filter((r) => r.patron.test(texto)).map((r) => ({ clave: r.agente, agente: r.agente, titulo: r.titulo, depende_de: [] })));
  return planGenerico(agente, tarea, agentesPorId);
}

/** Pregunta con opciones: la del guion o, sin guion, las áreas de quienes puede encargar. */
function preguntaDe(clave, agente, guion, agentesPorId) {
  const p = guion.preguntas[clave];
  if (Array.isArray(p) && p.length >= 3) return `${p[0]}\n${p.slice(1, 5).map((o) => `- ${o}`).join('\n')}`;
  const roles = [...new Set(agente.delega_a.map((id) => agentesPorId?.get(id)?.rol).filter(Boolean))].slice(0, 4);
  return roles.length >= 2 ? `¿Qué necesitas exactamente?\n${roles.map((r) => `- Algo de ${r.toLowerCase()}`).join('\n')}` : null;
}

const bloque = (nombre, contenido) => `\`\`\`${nombre}\n${contenido}\n\`\`\``;

export function crearMotorSimulado({ velocidad = 1, puedeDelegar = () => false, carpetaBase = null, guion: guionCrudo = null, agentes = [] } = {}) {
  const guion = prepararGuion(guionCrudo ?? {});
  const agentesPorId = new Map(agentes.map((a) => [a.id, a]));
  const pausa = (clave, senal) => esperar(Math.round((DURACION[clave] ?? 1000) / velocidad), senal);

  async function usar(herramienta, detalle, senal, alEvento, ruta) {
    alEvento({ tipo: 'herramienta', herramienta, texto: detalle, ruta });
    await pausa(herramienta, senal);
  }

  async function pensar(senal, alEvento) {
    alEvento({ tipo: 'pensando' });
    await pausa('pensar', senal);
  }

  async function coordinar({ agente, tarea, previas, senal, alEvento }) {
    const cambio = tarea.ronda > 1 ? tarea.cambios?.at(-1)?.texto : null;
    await usar('Read', cambio ? 'los cambios pedidos' : 'la petición', senal, alEvento);
    await pensar(senal, alEvento);

    if (tarea.tipo === 'consolidacion') {
      for (const p of previas) await usar('Read', `la entrega de ${p.agente}`, senal, alEvento);
      const bien = previas.filter((p) => p.estado === 'hecha');
      const mal = previas.filter((p) => p.estado !== 'hecha');
      return [
        `Listo: el equipo terminó ${bien.length} de ${previas.length} ${previas.length === 1 ? 'encargo' : 'encargos'}${mal.length ? ` y ${mal.length} no se completaron` : ''}. Revisé las entregas y te las dejo juntas. Esto es una simulación: con Claude Code, cada parte trae trabajo real.`,
        '',
        '## Detalle',
        ...bien.map((p) => `- **${p.titulo}**, de ${p.agente}${p.archivos.length ? `: ${p.archivos.map((a) => path.basename(a)).join(', ')}` : ''}`),
        ...(mal.length ? ['', ...mal.map((p) => `- No se completó «${p.titulo}» (${p.agente}): ${p.error ?? p.estado}`)] : []),
      ].join('\n');
    }

    const sinAclarar = !(tarea.respuestas?.length);
    if (tarea.tipo === 'peticion' && !tarea.padre && sinAclarar && tarea.instrucciones.trim().length < 20) {
      const p = preguntaDe('producto', agente, guion, agentesPorId);
      if (p) return bloque('pregunta', p);
    }
    const plan = planDe(agente, tarea, guion, agentesPorId);
    if (!plan.length) {
      const p = sinAclarar && !guion.planes[agente.id] ? preguntaDe('area', agente, guion, agentesPorId) : null;
      if (p) return bloque('pregunta', p);
      return 'No encontré a quién encargarle esto en mi equipo. ¿Me dices de qué producto o área es? (Simulación.)';
    }
    const subtareas = plan.map((s) => ({
      ...s,
      instrucciones: [`${s.titulo}.`, '', `Petición original: ${tarea.instrucciones}`, ...(tarea.respuestas ?? []).map((r) => `Aclaración: ${r.respuesta}`), ...(cambio ? [`Cambios pedidos: ${cambio}`] : [])].join('\n'),
    }));
    const quienes = plan.map((s) => s.titulo.toLowerCase()).join('; ');
    return `${cambio ? 'Para aplicar los cambios, r' : 'R'}eparto el trabajo en ${plan.length} ${plan.length === 1 ? 'encargo' : 'encargos'}: ${quienes}.\n\n${bloque('delegar', JSON.stringify({ subtareas }, null, 1))}`;
  }

  async function trabajarPaso({ agente, tarea, senal, alEvento }) {
    const oficio = guion.oficios[agente.skill] ?? OFICIO_GENERAL;
    await usar('Read', 'documento.md', senal, alEvento);
    await pensar(senal, alEvento);
    const aporte = [`\n## ${agente.rol} (${agente.nombre})`, '', `> Simulación: aquí va su aporte real sobre ${oficio.secciones.slice(0, 3).join(', ').toLowerCase()}.`, ''].join('\n');
    await appendFile(tarea.documento, aporte);
    await usar('Edit', 'documento.md', senal, alEvento, tarea.documento);
    return [`Leí el documento y agregué mi parte de ${agente.rol.toLowerCase()}.${tarea.paso === tarea.total ? ' Con esto queda completo.' : ' Sigue el siguiente.'} (Simulación.)`, '', '## Detalle', `- ${tarea.documento}`].join('\n');
  }

  async function trabajar({ agente, tarea, previas, senal, alEvento }) {
    const oficio = guion.oficios[agente.skill] ?? OFICIO_GENERAL;
    const cambio = tarea.ronda > 1 ? tarea.cambios?.at(-1)?.texto : null;
    // La simulación nunca escribe en carpetas reales de proyectos: solo en la carpeta de trabajo de la oficina.
    const ruta = path.join(carpetaBase ? path.join(carpetaBase, agente.area) : agente.carpeta, `${tarea.folio ?? tarea.id}-${oficio.archivo}`);
    const soloLectura = Array.isArray(agente.herramientas) && !agente.herramientas.includes('Write');
    const devuelto = tarea.devoluciones?.at(-1)?.motivo ?? null;
    let pasos = 0;
    for (const paso of oficio.pasos) {
      if (paso === '@previas') {
        for (const p of previas) {
          await usar('Read', p.archivos[0] ? path.basename(p.archivos[0]) : `la entrega de ${p.agente}`, senal, alEvento);
          pasos++;
        }
      } else if (paso === '@entrega') {
        await pensar(senal, alEvento);
        if (soloLectura) continue;
        const contenido = [
          `# ${oficio.nombre}: ${tarea.titulo}`,
          '',
          `> Simulación. Este archivo muestra la estructura de la entrega de ${agente.nombre} (${agente.rol}). Con el motor Claude Code, cada sección se llena con trabajo real.`,
          '',
          '## Encargo',
          tarea.instrucciones.slice(0, 1200),
          ...(cambio ? ['', '## Cambios pedidos', cambio] : []),
          ...oficio.secciones.flatMap((s) => ['', `## ${s}`, '(por hacer con el motor real)']),
          '',
        ].join('\n');
        await mkdir(path.dirname(ruta), { recursive: true });
        await writeFile(ruta, contenido);
        await usar('Write', path.basename(ruta), senal, alEvento, ruta);
        pasos++;
      } else {
        await usar(paso[0], paso[1], senal, alEvento);
        pasos++;
      }
    }
    return [
      `Listo, dejé armada la estructura de «${oficio.nombre}».${previas.length ? ` Partí de lo que hicieron antes: ${previas.map((p) => p.titulo.toLowerCase()).join('; ')}.` : ''}${cambio ? ` Tuve en cuenta tus cambios: «${cambio}».` : ''}${devuelto ? ` Corregí lo que me devolvieron: «${devuelto}».` : ''} Es una simulación: con Claude Code, cada sección trae trabajo real.`,
      '',
      '## Detalle',
      `- Pasos de su oficio: ${pasos}. Secciones: ${oficio.secciones.join(', ').toLowerCase()}.`,
      soloLectura ? '- Trabaja en solo lectura: su informe va en esta respuesta.' : `- Archivo: ${ruta}`,
    ].join('\n');
  }

  return {
    nombre: 'simulado',

    async ejecutar(ctx) {
      const { agente, tarea, senal, alEvento } = ctx;
      const previas = ctx.previas ?? [];
      alEvento({ tipo: 'estado', texto: 'Sesión de práctica iniciada.' });
      if (agente.skill) await usar('Skill', agente.skill, senal, alEvento);
      let texto;
      if (tarea.tipo === 'paso') texto = await trabajarPaso({ agente, tarea, senal, alEvento });
      else if (tarea.tipo === 'consolidacion' || puedeDelegar(agente, tarea)) texto = await coordinar({ agente, tarea, previas, senal, alEvento });
      else texto = await trabajar({ agente, tarea, previas, senal, alEvento });
      return { texto, sesion: null, costo: 0 };
    },
  };
}
