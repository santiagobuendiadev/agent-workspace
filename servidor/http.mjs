// Servidor HTTP sin dependencias. Reglas de seguridad (aprendidas de los
// problemas abiertos de Claw3D):
//  - Solo escucha en la máquina local y valida el encabezado Host, para que
//    una página web no pueda llegar aquí con trucos de DNS.
//  - Todo pide una cookie de acceso HttpOnly; el enlace con el token se
//    imprime en la terminal al arrancar. El token nunca llega a JavaScript.
//  - Las peticiones que cambian algo exigen Origin propio y JSON.
//  - Cuerpos limitados, conexiones de eventos limitadas y con latido.
//  - Los archivos estáticos no salen de /web ni siguen enlaces simbólicos.
//  - Los errores internos no se mandan al navegador con detalles.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { lstat, readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { ErrorDeUso } from './orquestador.mjs';
import { ErrorAdjunto, MAX_ADJUNTO, guardarAdjunto, listarCarpetas, validarAdjuntos } from './adjuntos.mjs';

const MAX_CUERPO = 64 * 1024;
const MAX_CLIENTES_EVENTOS = 12;
const LATIDO_MS = 20_000;
const COOKIE = 'aw_acceso';

const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
};

const CABECERAS_SEGURIDAD = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

function igualesSeguro(a, b) {
  const ba = Buffer.from(String(a ?? ''));
  const bb = Buffer.from(String(b ?? ''));
  if (ba.length !== bb.length) {
    timingSafeEqual(ba, ba);
    return false;
  }
  return timingSafeEqual(ba, bb);
}

function leerCookies(cabecera) {
  const salida = {};
  for (const parte of String(cabecera ?? '').split(';')) {
    const i = parte.indexOf('=');
    if (i > 0) salida[parte.slice(0, i).trim()] = parte.slice(i + 1).trim();
  }
  return salida;
}

function crearLimitador(maximo = 10, ventanaMs = 60_000) {
  const intentos = new Map();
  return {
    bloqueado(ip) {
      const e = intentos.get(ip);
      return Boolean(e && Date.now() - e.inicio < ventanaMs && e.cuenta >= maximo);
    },
    fallo(ip) {
      const e = intentos.get(ip);
      if (!e || Date.now() - e.inicio > ventanaMs) intentos.set(ip, { cuenta: 1, inicio: Date.now() });
      else e.cuenta++;
    },
  };
}

function responder(res, estado, cuerpo, tipo = 'application/json; charset=utf-8', extra = {}) {
  const datos = typeof cuerpo === 'string' || Buffer.isBuffer(cuerpo) ? cuerpo : JSON.stringify(cuerpo);
  res.writeHead(estado, { ...CABECERAS_SEGURIDAD, 'Content-Type': tipo, 'Cache-Control': 'no-store', ...extra });
  res.end(datos);
}

const escaparHtml = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Página para quien llega sin el enlace de acceso: qué pasó y cómo entrar. */
function paginaSinAcceso(nombre, nonce) {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escaparHtml(nombre)}</title>
<style nonce="${nonce}">
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#141b2b;color:#e8edf5;font:16px/1.55 "Avenir Next",Avenir,"Segoe UI",system-ui,sans-serif}
main{max-width:34rem;padding:2.5rem 2rem;background:#1d2638;border:1px solid #2c3850;border-radius:16px;box-shadow:0 20px 60px rgba(0,0,0,.35)}
h1{font-size:1.35rem;margin:0 0 .5rem}p{margin:.6rem 0;color:#c5cfdf}ol{padding-left:1.2rem;color:#c5cfdf}li{margin:.4rem 0}
code{background:#0f1522;border:1px solid #2c3850;border-radius:6px;padding:.1rem .35rem;color:#fff;font-size:.92em}
.marca{display:flex;align-items:center;gap:.6rem;font-weight:700;margin-bottom:1.4rem;color:#fff}.marca span{width:12px;height:12px;border-radius:3px;background:#5b6cff}
</style></head><body><main>
<div class="marca"><span></span>${escaparHtml(nombre)}</div>
<h1>Falta el enlace de acceso</h1>
<p>Por seguridad, la oficina solo se abre con el enlace privado que aparece en la terminal donde la arrancaste. Así nadie más en tu red puede entrar.</p>
<ol>
<li>Busca en esa terminal la línea <code>Abre la oficina: http://127.0.0.1:…/?acceso=…</code> y ábrela.</li>
<li>Si ya cerraste la terminal, en la carpeta del proyecto corre <code>npm run enlace</code> y te lo vuelve a mostrar.</li>
<li>Después de entrar una vez, este navegador lo recuerda por 30 días.</li>
</ol>
</main></body></html>`;
}

function responderSinAcceso(res, nombre) {
  const nonce = randomBytes(12).toString('base64');
  const csp = CABECERAS_SEGURIDAD['Content-Security-Policy'].replace("style-src 'self'", `style-src 'nonce-${nonce}'`);
  return responder(res, 401, paginaSinAcceso(nombre, nonce), 'text/html; charset=utf-8', { 'Content-Security-Policy': csp });
}

async function leerBinario(req, maximo) {
  const trozos = [];
  let total = 0;
  for await (const trozo of req) {
    total += trozo.length;
    if (total > maximo) throw new ErrorDeUso('El archivo pasa de 20 MB.', 413);
    trozos.push(trozo);
  }
  return Buffer.concat(trozos);
}

// Los errores de adjuntos se muestran a quien usa la oficina como cualquier otro error de uso.
async function conAdjuntos(fn) {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ErrorAdjunto) throw new ErrorDeUso(e.message, e.codigo);
    throw e;
  }
}

async function leerJson(req) {
  const tipo = String(req.headers['content-type'] ?? '');
  if (!tipo.startsWith('application/json')) throw new ErrorDeUso('Se esperaba JSON.', 415);
  const trozos = [];
  let total = 0;
  for await (const trozo of req) {
    total += trozo.length;
    if (total > MAX_CUERPO) throw new ErrorDeUso('El mensaje es demasiado grande.', 413);
    trozos.push(trozo);
  }
  if (!total) return {};
  try {
    return JSON.parse(Buffer.concat(trozos).toString('utf8'));
  } catch {
    throw new ErrorDeUso('El JSON no es válido.');
  }
}

// Huella de lo que el servidor cargó al arrancar (su código y la configuración).
// Si cambia en disco, lo que corre ya no es lo que hay: toca reiniciar.
export async function huellaDe(rutas) {
  const partes = [];
  const anotar = async (ruta) => {
    const s = await stat(ruta).catch(() => null);
    if (!s) return;
    if (s.isDirectory()) {
      for (const nombre of (await readdir(ruta)).sort()) await anotar(path.join(ruta, nombre));
    } else if (/\.(mjs|json)$/.test(ruta)) partes.push(`${ruta}:${s.size}:${Math.round(s.mtimeMs)}`);
  };
  for (const r of rutas) await anotar(r);
  return partes.join('|');
}

export function crearServidorHttp({ orquestador, agenda = null, editor = null, token, raizWeb, puerto, nombre = 'Agent Workspace', registrar = console, vigilar = [], cadaMs = 15_000, baseAdjuntos = path.join(orquestador.config?.carpeta_trabajo_base ?? os.tmpdir(), 'adjuntos') }) {
  const hostsValidos = new Set([`127.0.0.1:${puerto}`, `localhost:${puerto}`, `[::1]:${puerto}`]);
  const limitador = crearLimitador();
  const clientes = new Set();

  const difundir = (evento, datos) => {
    const mensaje = `event: ${evento}\ndata: ${JSON.stringify(datos)}\n\n`;
    for (const res of clientes) res.write(mensaje);
  };
  orquestador.on('tarea', (t) => difundir('tarea', t));
  orquestador.on('agente', (a) => difundir('agente', a));
  orquestador.on('actividad', (a) => difundir('actividad', a));
  orquestador.on('traspaso', (t) => difundir('traspaso', t));
  orquestador.on('pausas', (p) => difundir('pausas', p));
  orquestador.on('gasto', (g) => difundir('gasto', g));
  orquestador.on('borradas', (b) => difundir('borradas', b));
  agenda?.on('programacion', (p) => difundir('programacion', p));
  agenda?.on('programacion-borrada', (p) => difundir('programacion-borrada', p));
  agenda?.on('aviso', (a) => difundir('aviso', a));
  let reinicio = false;
  let huellaInicial = null;
  let vigia = null;
  const revisarHuella = async () => {
    if (reinicio || editor?.escribiendo) return;
    const actual = await huellaDe(vigilar).catch(() => huellaInicial);
    if (huellaInicial === null) huellaInicial = actual;
    else if (actual !== huellaInicial) {
      reinicio = true;
      clearInterval(vigia);
      difundir('reinicio', { reinicio: true });
    }
  };
  if (vigilar.length) {
    revisarHuella();
    vigia = setInterval(revisarHuella, cadaMs);
    vigia.unref();
  }
  // Un equipo editado desde la interfaz se aplica en vivo: todas las pantallas se recargan
  // y ese cambio no cuenta como «hay que reiniciar».
  orquestador.on('equipo', async () => {
    difundir('inicial', snapshot());
    if (!reinicio && vigilar.length) huellaInicial = await huellaDe(vigilar).catch(() => huellaInicial);
  });
  const snapshot = () => ({ ...orquestador.snapshot(), ...(agenda?.snapshot() ?? { programaciones: [], avisos: [], comandos: [] }), reinicio });

  const latido = setInterval(() => {
    for (const res of clientes) res.write(`: latido ${Date.now()}\n\n`);
  }, LATIDO_MS);
  latido.unref();

  async function servirEstatico(req, res, ruta) {
    let relativa;
    try {
      relativa = decodeURIComponent(ruta === '/' ? '/index.html' : ruta);
    } catch {
      return responder(res, 400, 'Ruta inválida', 'text/plain; charset=utf-8');
    }
    if (relativa.includes('\0')) return responder(res, 400, 'Ruta inválida', 'text/plain; charset=utf-8');
    const archivo = path.join(raizWeb, path.normalize(relativa));
    const rel = path.relative(raizWeb, archivo);
    if (rel.startsWith('..') || path.isAbsolute(rel)) return responder(res, 404, 'No existe', 'text/plain; charset=utf-8');
    try {
      const info = await lstat(archivo);
      if (!info.isFile()) throw new Error('no es archivo');
      const tipo = TIPOS[path.extname(archivo).toLowerCase()];
      if (!tipo) throw new Error('tipo no permitido');
      const contenido = await readFile(archivo);
      if (req.method === 'HEAD') return responder(res, 200, '', tipo, { 'Cache-Control': 'no-cache' });
      return responder(res, 200, contenido, tipo, { 'Cache-Control': 'no-cache' });
    } catch {
      return responder(res, 404, 'No existe', 'text/plain; charset=utf-8');
    }
  }

  function abrirEventos(req, res) {
    if (clientes.size >= MAX_CLIENTES_EVENTOS) return responder(res, 503, { error: 'Hay demasiadas pestañas abiertas con la oficina.' });
    res.writeHead(200, { ...CABECERAS_SEGURIDAD, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write(`retry: 3000\nevent: inicial\ndata: ${JSON.stringify(snapshot())}\n\n`);
    clientes.add(res);
    req.on('close', () => clientes.delete(res));
  }

  async function api(req, res, ruta, consulta) {
    const segmentos = ruta.split('/').filter(Boolean); // ['api', ...]
    const [, recurso, id, accion] = segmentos;

    if (req.method === 'GET' && recurso === 'eventos' && !id) return abrirEventos(req, res);
    if (req.method === 'GET' && recurso === 'estado' && !id) return responder(res, 200, snapshot());
    if (req.method === 'GET' && recurso === 'historial' && !accion) {
      if (id) return responder(res, 200, await orquestador.leerArchivada(id));
      return responder(res, 200, orquestador.historia({ q: consulta.get('q') ?? '', pagina: consulta.get('pagina') ?? 0 }));
    }
    if (req.method === 'GET' && recurso === 'equipo' && !id) return editor ? responder(res, 200, await editor.vista()) : responder(res, 404, { error: 'No existe.' });
    if (req.method === 'GET' && recurso === 'tareas' && id && accion === 'medicion') return responder(res, 200, orquestador.medicion(id));
    if (req.method === 'GET' && recurso === 'carpetas' && !id) return responder(res, 200, await conAdjuntos(() => listarCarpetas(consulta.get('ruta') || '')));
    // Ver un adjunto (la miniatura de una imagen en la conversación): solo de la carpeta de adjuntos.
    if (req.method === 'GET' && recurso === 'adjuntos' && id === 'ver') {
      const ruta = path.resolve(consulta.get('ruta') ?? '');
      const rel = path.relative(path.resolve(baseAdjuntos), ruta);
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return responder(res, 404, { error: 'No existe ese adjunto.' });
      const tipo = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.pdf': 'application/pdf' }[path.extname(ruta).toLowerCase()];
      if (!tipo) return responder(res, 404, { error: 'Ese adjunto no se puede mostrar.' });
      try {
        const datos = await readFile(ruta);
        res.writeHead(200, { 'Content-Type': tipo, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
        return res.end(datos);
      } catch {
        return responder(res, 404, { error: 'No existe ese adjunto.' });
      }
    }
    if (req.method === 'GET' && recurso === 'tareas' && id && !accion) {
      const t = orquestador.tareas.get(id);
      return t ? responder(res, 200, t) : responder(res, 404, { error: 'No existe esa tarea.' });
    }

    if (req.method === 'POST') {
      const origen = req.headers.origin;
      if (!origen || !hostsValidos.has(origen.replace(/^http:\/\//, ''))) {
        return responder(res, 403, { error: 'Origen no permitido.' });
      }
      // Adjuntos: el cuerpo es el archivo mismo, no JSON.
      if (recurso === 'adjuntos' && !id) {
        const datos = await leerBinario(req, MAX_ADJUNTO);
        let nombre = 'adjunto';
        try {
          nombre = decodeURIComponent(String(req.headers['x-nombre'] ?? 'adjunto'));
        } catch {}
        return responder(res, 201, await conAdjuntos(() => guardarAdjunto({ base: baseAdjuntos, nombre, tipo: req.headers['content-type'], datos })));
      }
      const cuerpo = await leerJson(req);
      const orq = orquestador;
      const adjuntos = await conAdjuntos(() => validarAdjuntos(cuerpo.adjuntos, { base: baseAdjuntos }));
      if (recurso === 'peticiones' && !id) {
        if (Array.isArray(cuerpo.textos)) {
          const creadas = orq.crearVarias({ textos: cuerpo.textos, agente: cuerpo.agente, prioridad: cuerpo.prioridad, ensayo: cuerpo.ensayo === true, adjuntos });
          return responder(res, 201, creadas.map((t) => orq.resumen(t)));
        }
        const t = orq.crearPeticion({ texto: cuerpo.texto, agente: cuerpo.agente, titulo: cuerpo.titulo, prioridad: cuerpo.prioridad, ensayo: cuerpo.ensayo === true, adjuntos });
        return responder(res, 201, orq.resumen(t));
      }
      if (recurso === 'archivar-cerradas' && !id) return responder(res, 200, { archivadas: await orq.archivarCerradas() });
      if (recurso === 'equipo' && id === 'oficina' && editor) return responder(res, 200, { id: await editor.guardarOficina(cuerpo) });
      if (recurso === 'equipo' && id === 'agentes') {
        if (!editor) return responder(res, 404, { error: 'No existe.' });
        const [, , , idAgente, que] = ruta.split('/').filter(Boolean);
        if (!idAgente) return responder(res, 200, { id: await editor.guardarAgente({ ...cuerpo, id: cuerpo.id || null }) });
        if (que === 'retirar') return responder(res, 200, { id: await editor.retirarAgente(idAgente, { ocupado: (x) => orq.tieneTrabajoAbierto(x) }) });
        return responder(res, 404, { error: 'No existe.' });
      }
      if (recurso === 'ordenes' && !id) return responder(res, 200, orq.ordenar({ orden: cuerpo.orden, alcance: cuerpo.alcance, id: cuerpo.id }));
      if (recurso === 'cadenas' && !id) {
        const t = await orq.crearCadena({ titulo: cuerpo.titulo, instrucciones: cuerpo.instrucciones, participantes: cuerpo.participantes, prioridad: cuerpo.prioridad });
        return responder(res, 201, orq.resumen(t));
      }
      if (recurso === 'tareas' && id) {
        if (accion === 'archivar') return responder(res, 200, { archivadas: await orq.archivar(id) });
        if (accion === 'eliminar') return responder(res, 200, { eliminadas: await orq.eliminar(id) });
        if (accion === 'cancelar') return responder(res, 200, orq.resumen(orq.cancelar(id)));
        if (accion === 'reintentar') return responder(res, 200, orq.resumen(orq.reintentar(id)));
        if (accion === 'editar') return responder(res, 200, orq.resumen(orq.editar(id, { titulo: cuerpo.titulo, instrucciones: cuerpo.instrucciones, agente: cuerpo.agente })));
        if (accion === 'responder') return responder(res, 200, orq.resumen(orq.responder(id, cuerpo.texto, adjuntos)));
        if (accion === 'aprobar') return responder(res, 200, orq.resumen(orq.aprobar(id)));
        if (accion === 'cambios') return responder(res, 200, orq.resumen(orq.pedirCambios(id, cuerpo.texto, adjuntos)));
        if (accion === 'prioridad') return responder(res, 200, orq.resumen(orq.cambiarPrioridad(id, cuerpo.prioridad)));
        if (accion === 'mover') return responder(res, 200, orq.resumen(orq.moverEnCola(id, cuerpo.direccion === 'arriba' ? 'arriba' : 'abajo')));
      }
      if (agenda && recurso === 'programaciones') {
        if (!id) return responder(res, 201, agenda.publica(agenda.crear(cuerpo)));
        if (!accion) return responder(res, 200, agenda.publica(agenda.actualizar(id, cuerpo)));
        if (accion === 'ejecutar') {
          agenda._prog(id);
          if (agenda._corriendo.has(id)) throw new ErrorDeUso('Esa tarea programada ya se está ejecutando.', 409);
          agenda.ejecutar(id).catch((e) => registrar.error('[agenda]', e));
          return responder(res, 202, { ok: true });
        }
        if (accion === 'eliminar') {
          agenda.eliminar(id);
          return responder(res, 200, { ok: true });
        }
      }
      if (agenda && recurso === 'avisos' && id && accion === 'atender') return responder(res, 200, agenda.atenderAviso(id));
    }
    return responder(res, 404, { error: 'No existe.' });
  }

  const servidor = createServer(async (req, res) => {
    try {
      if (!hostsValidos.has(String(req.headers.host ?? ''))) {
        return responder(res, 421, 'Host no permitido', 'text/plain; charset=utf-8');
      }
      const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
      const ip = req.socket.remoteAddress ?? 'desconocida';

      // Entrada con el enlace de la terminal: guarda la cookie y limpia la URL.
      const acceso = url.searchParams.get('acceso');
      if (acceso !== null) {
        if (limitador.bloqueado(ip)) return responder(res, 429, 'Demasiados intentos. Espera un minuto.', 'text/plain; charset=utf-8');
        if (!igualesSeguro(acceso, token)) {
          limitador.fallo(ip);
          return responderSinAcceso(res, nombre);
        }
        res.writeHead(303, {
          ...CABECERAS_SEGURIDAD,
          'Set-Cookie': `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000`,
          Location: '/',
          'Cache-Control': 'no-store',
        });
        return res.end();
      }

      if (!igualesSeguro(leerCookies(req.headers.cookie)[COOKIE], token)) {
        if (url.pathname.startsWith('/api/')) return responder(res, 401, { error: 'Falta el acceso. Abre el enlace de la terminal.' });
        return responderSinAcceso(res, nombre);
      }

      if (url.pathname.startsWith('/api/')) return await api(req, res, url.pathname, url.searchParams);
      if (req.method !== 'GET' && req.method !== 'HEAD') return responder(res, 405, 'Método no permitido', 'text/plain; charset=utf-8');
      return await servirEstatico(req, res, url.pathname);
    } catch (err) {
      if (err instanceof ErrorDeUso) return responder(res, err.estadoHttp, { error: err.message });
      registrar.error('[http]', err);
      if (!res.headersSent) responder(res, 500, { error: 'Error interno. Revisa la terminal.' });
      else res.end();
    }
  });

  servidor.requestTimeout = 120_000; // una imagen grande puede tardar en subir
  servidor.headersTimeout = 15_000;
  servidor.on('close', () => {
    clearInterval(latido);
    clearInterval(vigia);
    for (const res of clientes) res.end();
    clientes.clear();
  });
  servidor.revisarHuella = revisarHuella;
  servidor.cerrarEventos = () => {
    clearInterval(vigia);
    for (const res of clientes) res.end();
    clientes.clear();
  };
  return servidor;
}
