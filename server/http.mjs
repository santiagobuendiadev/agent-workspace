// HTTP server with no dependencies. Security rules (learned from the
// open issues of Claw3D):
//  - Listens only on the local machine and checks the Host header, so that
//    a web page cannot reach it with DNS tricks.
//  - Everything requires an HttpOnly access cookie; the link with the token is
//    printed in the terminal at start. The token never reaches JavaScript.
//  - Requests that change something require our own Origin and JSON.
//  - Bodies are limited; event connections are limited and have a heartbeat.
//  - Static files never leave /web nor follow symbolic links.
//  - Internal errors are not sent to the browser with details.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { lstat, readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { UsageError } from './orchestrator.mjs';
import { AttachmentError, MAX_ATTACHMENT, saveAttachment, listFolders, validateAttachments } from './attachments.mjs';

const MAX_BODY = 64 * 1024;
const MAX_EVENTS_CLIENTS = 12;
const HEARTBEAT_MS = 20_000;
const COOKIE = 'aw_access';
const OLD_COOKIE = 'aw_acceso'; // versions before 0.3

const TYPES = {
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

const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

function safeEqual(a, b) {
  const ba = Buffer.from(String(a ?? ''));
  const bb = Buffer.from(String(b ?? ''));
  if (ba.length !== bb.length) {
    timingSafeEqual(ba, ba);
    return false;
  }
  return timingSafeEqual(ba, bb);
}

function readCookies(header) {
  const output = {};
  for (const part of String(header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) output[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return output;
}

function createLimiter(maximum = 10, windowMs = 60_000) {
  const attempts = new Map();
  return {
    blocked(ip) {
      const e = attempts.get(ip);
      return Boolean(e && Date.now() - e.start < windowMs && e.account >= maximum);
    },
    failure(ip) {
      const e = attempts.get(ip);
      if (!e || Date.now() - e.start > windowMs) attempts.set(ip, { account: 1, start: Date.now() });
      else e.account++;
    },
  };
}

function reply(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': type, 'Cache-Control': 'no-store', ...extra });
  res.end(data);
}

const escapeHtml = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Page for whoever arrives without the access link: what happened and how to get in. */
function noAccessPage(name, nonce) {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(name)}</title>
<style nonce="${nonce}">
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#141b2b;color:#e8edf5;font:16px/1.55 "Avenir Next",Avenir,"Segoe UI",system-ui,sans-serif}
main{max-width:34rem;padding:2.5rem 2rem;background:#1d2638;border:1px solid #2c3850;border-radius:16px;box-shadow:0 20px 60px rgba(0,0,0,.35)}
h1{font-size:1.35rem;margin:0 0 .5rem}p{margin:.6rem 0;color:#c5cfdf}ol{padding-left:1.2rem;color:#c5cfdf}li{margin:.4rem 0}
code{background:#0f1522;border:1px solid #2c3850;border-radius:6px;padding:.1rem .35rem;color:#fff;font-size:.92em}
.marca{display:flex;align-items:center;gap:.6rem;font-weight:700;margin-bottom:1.4rem;color:#fff}.marca span{width:12px;height:12px;border-radius:3px;background:#5b6cff}
</style></head><body><main>
<div class="marca"><span></span>${escapeHtml(name)}</div>
<h1>Falta el enlace de acceso</h1>
<p>Por seguridad, la oficina solo se abre con el enlace privado que aparece en la terminal donde la arrancaste. Así nadie más en tu red puede entrar.</p>
<ol>
<li>Busca en esa terminal la línea <code>Abre la oficina: http://127.0.0.1:…/?access=…</code> y ábrela.</li>
<li>Si ya cerraste la terminal, en la carpeta del proyecto corre <code>npm run enlace</code> y te lo vuelve a mostrar.</li>
<li>Después de entrar una vez, este navegador lo recuerda por 30 días.</li>
</ol>
</main></body></html>`;
}

function replyNoAccess(res, name) {
  const nonce = randomBytes(12).toString('base64');
  const csp = SECURITY_HEADERS['Content-Security-Policy'].replace("style-src 'self'", `style-src 'nonce-${nonce}'`);
  return reply(res, 401, noAccessPage(name, nonce), 'text/html; charset=utf-8', { 'Content-Security-Policy': csp });
}

async function readBinary(req, maximum) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maximum) throw new UsageError('El archivo pasa de 20 MB.', 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// Attachment errors are shown to the person using the office like any other usage error.
async function withAttachments(fn) {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof AttachmentError) throw new UsageError(e.message, e.code);
    throw e;
  }
}

async function readJson(req) {
  const type = String(req.headers['content-type'] ?? '');
  if (!type.startsWith('application/json')) throw new UsageError('Se esperaba JSON.', 415);
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY) throw new UsageError('El mensaje es demasiado grande.', 413);
    chunks.push(chunk);
  }
  if (!total) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new UsageError('El JSON no es válido.');
  }
}

// Fingerprint of what the server loaded at start (its code and the configuration).
// If it changes on disk, what runs is no longer what is there: time to restart.
export async function fingerprintOf(filePaths) {
  const parts = [];
  const note = async (filePath) => {
    const s = await stat(filePath).catch(() => null);
    if (!s) return;
    if (s.isDirectory()) {
      for (const name of (await readdir(filePath)).sort()) await note(path.join(filePath, name));
    } else if (/\.(mjs|json)$/.test(filePath)) parts.push(`${filePath}:${s.size}:${Math.round(s.mtimeMs)}`);
  };
  for (const r of filePaths) await note(r);
  return parts.join('|');
}

export function createHttpServer({ orchestrator, scheduler = null, editor = null, token, webRoot, port, name = 'Agent Workspace', log = console, watch = [], everyMs = 15_000, attachmentsBase = path.join(orchestrator.config?.workspace_root ?? os.tmpdir(), 'attachments') }) {
  const validHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
  const limiter = createLimiter();
  const clients = new Set();

  const broadcast = (event, data) => {
    const message = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) res.write(message);
  };
  orchestrator.on('task', (t) => broadcast('task', t));
  orchestrator.on('agent', (a) => broadcast('agent', a));
  orchestrator.on('activity', (a) => broadcast('activity', a));
  orchestrator.on('handoff', (t) => broadcast('handoff', t));
  orchestrator.on('pauses', (p) => broadcast('pauses', p));
  orchestrator.on('spend', (g) => broadcast('spend', g));
  orchestrator.on('deleted', (b) => broadcast('deleted', b));
  scheduler?.on('job', (p) => broadcast('job', p));
  scheduler?.on('job-deleted', (p) => broadcast('job-deleted', p));
  scheduler?.on('notice', (a) => broadcast('notice', a));
  let restart = false;
  let initialFingerprint = null;
  let watcher = null;
  const checkFingerprint = async () => {
    if (restart || editor?.writing) return;
    const current = await fingerprintOf(watch).catch(() => initialFingerprint);
    if (initialFingerprint === null) initialFingerprint = current;
    else if (current !== initialFingerprint) {
      restart = true;
      clearInterval(watcher);
      broadcast('restart', { restart: true });
    }
  };
  if (watch.length) {
    checkFingerprint();
    watcher = setInterval(checkFingerprint, everyMs);
    watcher.unref();
  }
  // A team edited from the interface is applied live: every screen reloads
  // and that change does not count as «needs a restart».
  orchestrator.on('team', async () => {
    broadcast('initial', snapshot());
    if (!restart && watch.length) initialFingerprint = await fingerprintOf(watch).catch(() => initialFingerprint);
  });
  const snapshot = () => ({ ...orchestrator.snapshot(), ...(scheduler?.snapshot() ?? { jobs: [], notices: [], commands: [] }), restart });

  const heartbeat = setInterval(() => {
    for (const res of clients) res.write(`: latido ${Date.now()}\n\n`);
  }, HEARTBEAT_MS);
  heartbeat.unref();

  async function serveStatic(req, res, filePath) {
    let relative;
    try {
      relative = decodeURIComponent(filePath === '/' ? '/index.html' : filePath);
    } catch {
      return reply(res, 400, 'Ruta inválida', 'text/plain; charset=utf-8');
    }
    if (relative.includes('\0')) return reply(res, 400, 'Ruta inválida', 'text/plain; charset=utf-8');
    const file = path.join(webRoot, path.normalize(relative));
    const rel = path.relative(webRoot, file);
    if (rel.startsWith('..') || path.isAbsolute(rel)) return reply(res, 404, 'No existe', 'text/plain; charset=utf-8');
    try {
      const info = await lstat(file);
      if (!info.isFile()) throw new Error('no es archivo');
      const type = TYPES[path.extname(file).toLowerCase()];
      if (!type) throw new Error('tipo no permitido');
      const content = await readFile(file);
      if (req.method === 'HEAD') return reply(res, 200, '', type, { 'Cache-Control': 'no-cache' });
      return reply(res, 200, content, type, { 'Cache-Control': 'no-cache' });
    } catch {
      return reply(res, 404, 'No existe', 'text/plain; charset=utf-8');
    }
  }

  function openEvents(req, res) {
    if (clients.size >= MAX_EVENTS_CLIENTS) return reply(res, 503, { error: 'Hay demasiadas pestañas abiertas con la oficina.' });
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write(`retry: 3000\nevent: initial\ndata: ${JSON.stringify(snapshot())}\n\n`);
    clients.add(res);
    req.on('close', () => clients.delete(res));
  }

  async function api(req, res, filePath, query) {
    const segments = filePath.split('/').filter(Boolean); // ['api', ...]
    const [, resource, id, action] = segments;

    if (req.method === 'GET' && resource === 'events' && !id) return openEvents(req, res);
    if (req.method === 'GET' && resource === 'status' && !id) return reply(res, 200, snapshot());
    if (req.method === 'GET' && resource === 'history' && !action) {
      if (id) return reply(res, 200, await orchestrator.readArchived(id));
      return reply(res, 200, orchestrator.searchHistory({ q: query.get('q') ?? '', page: query.get('page') ?? 0 }));
    }
    if (req.method === 'GET' && resource === 'team' && !id) return editor ? reply(res, 200, await editor.view()) : reply(res, 404, { error: 'No existe.' });
    if (req.method === 'GET' && resource === 'tasks' && id && action === 'metrics') return reply(res, 200, orchestrator.metrics(id));
    if (req.method === 'GET' && resource === 'folders' && !id) return reply(res, 200, await withAttachments(() => listFolders(query.get('path') || '')));
    // View an attachment (an image thumbnail in the conversation): only from the attachments folder.
    if (req.method === 'GET' && resource === 'attachments' && id === 'view') {
      const filePath = path.resolve(query.get('path') ?? '');
      const rel = path.relative(path.resolve(attachmentsBase), filePath);
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return reply(res, 404, { error: 'No existe ese adjunto.' });
      const type = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.pdf': 'application/pdf' }[path.extname(filePath).toLowerCase()];
      if (!type) return reply(res, 404, { error: 'Ese adjunto no se puede mostrar.' });
      try {
        const data = await readFile(filePath);
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
        return res.end(data);
      } catch {
        return reply(res, 404, { error: 'No existe ese adjunto.' });
      }
    }
    if (req.method === 'GET' && resource === 'tasks' && id && !action) {
      const t = orchestrator.tasks.get(id);
      return t ? reply(res, 200, t) : reply(res, 404, { error: 'No existe esa tarea.' });
    }

    if (req.method === 'POST') {
      const source = req.headers.origin;
      if (!source || !validHosts.has(source.replace(/^http:\/\//, ''))) {
        return reply(res, 403, { error: 'Origen no permitido.' });
      }
      // Attachments: the body is the file itself, not JSON.
      if (resource === 'attachments' && !id) {
        const data = await readBinary(req, MAX_ATTACHMENT);
        let name = 'attachment';
        try {
          name = decodeURIComponent(String(req.headers['x-name'] ?? 'attachment'));
        } catch {}
        return reply(res, 201, await withAttachments(() => saveAttachment({ base: attachmentsBase, name, type: req.headers['content-type'], data })));
      }
      const body = await readJson(req);
      const orch = orchestrator;
      const attachments = await withAttachments(() => validateAttachments(body.attachments, { base: attachmentsBase }));
      if (resource === 'requests' && !id) {
        if (Array.isArray(body.texts)) {
          const created = orch.createMany({ texts: body.texts, agent: body.agent, priority: body.priority, rehearsal: body.rehearsal === true, attachments });
          return reply(res, 201, created.map((t) => orch.summary(t)));
        }
        const t = orch.createRequest({ text: body.text, agent: body.agent, title: body.title, priority: body.priority, rehearsal: body.rehearsal === true, attachments });
        return reply(res, 201, orch.summary(t));
      }
      if (resource === 'archive-closed' && !id) return reply(res, 200, { archived: await orch.archiveClosed() });
      if (resource === 'team' && id === 'office' && editor) return reply(res, 200, { id: await editor.saveOffice(body) });
      if (resource === 'team' && id === 'agents') {
        if (!editor) return reply(res, 404, { error: 'No existe.' });
        const [, , , agentId, what] = filePath.split('/').filter(Boolean);
        if (!agentId) return reply(res, 200, { id: await editor.saveAgent({ ...body, id: body.id || null }) });
        if (what === 'retire') return reply(res, 200, { id: await editor.retireAgent(agentId, { busy: (x) => orch.hasOpenWork(x) }) });
        return reply(res, 404, { error: 'No existe.' });
      }
      if (resource === 'orders' && !id) return reply(res, 200, orch.sendOrder({ order: body.order, scope: body.scope, id: body.id }));
      if (resource === 'chains' && !id) {
        const t = await orch.createChain({ title: body.title, instructions: body.instructions, participants: body.participants, priority: body.priority });
        return reply(res, 201, orch.summary(t));
      }
      if (resource === 'tasks' && id) {
        if (action === 'archive') return reply(res, 200, { archived: await orch.archive(id) });
        if (action === 'remove') return reply(res, 200, { deleted: await orch.remove(id) });
        if (action === 'cancel') return reply(res, 200, orch.summary(orch.cancel(id)));
        if (action === 'retry') return reply(res, 200, orch.summary(orch.retry(id)));
        if (action === 'edit') return reply(res, 200, orch.summary(orch.edit(id, { title: body.title, instructions: body.instructions, agent: body.agent })));
        if (action === 'reply') return reply(res, 200, orch.summary(orch.reply(id, body.text, attachments)));
        if (action === 'approve') return reply(res, 200, orch.summary(orch.approve(id)));
        if (action === 'changes') return reply(res, 200, orch.summary(orch.askChanges(id, body.text, attachments)));
        if (action === 'priority') return reply(res, 200, orch.summary(orch.changePriority(id, body.priority)));
        if (action === 'move') return reply(res, 200, orch.summary(orch.moveInQueue(id, body.leadership === 'up' ? 'up' : 'down')));
      }
      if (scheduler && resource === 'jobs') {
        if (!id) return reply(res, 201, scheduler.isPublic(scheduler.create(body)));
        if (!action) return reply(res, 200, scheduler.isPublic(scheduler.update(id, body)));
        if (action === 'execute') {
          scheduler._job(id);
          if (scheduler._running.has(id)) throw new UsageError('Esa tarea programada ya se está ejecutando.', 409);
          scheduler.execute(id).catch((e) => log.error('[agenda]', e));
          return reply(res, 202, { ok: true });
        }
        if (action === 'remove') {
          scheduler.remove(id);
          return reply(res, 200, { ok: true });
        }
      }
      if (scheduler && resource === 'notices' && id && action === 'handle') return reply(res, 200, scheduler.handleNotice(id));
    }
    return reply(res, 404, { error: 'No existe.' });
  }

  const server = createServer(async (req, res) => {
    try {
      if (!validHosts.has(String(req.headers.host ?? ''))) {
        return reply(res, 421, 'Host no permitido', 'text/plain; charset=utf-8');
      }
      const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
      const ip = req.socket.remoteAddress ?? 'unknown';

      // Arrival with the terminal link: saves the cookie and cleans the URL.
      const access = url.searchParams.get('access') ?? url.searchParams.get('acceso');
      if (access !== null) {
        if (limiter.blocked(ip)) return reply(res, 429, 'Demasiados intentos. Espera un minuto.', 'text/plain; charset=utf-8');
        if (!safeEqual(access, token)) {
          limiter.failure(ip);
          return replyNoAccess(res, name);
        }
        res.writeHead(303, {
          ...SECURITY_HEADERS,
          'Set-Cookie': `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000`,
          Location: '/',
          'Cache-Control': 'no-store',
        });
        return res.end();
      }

      const cookies = readCookies(req.headers.cookie);
      if (!safeEqual(cookies[COOKIE] ?? cookies[OLD_COOKIE], token)) {
        if (url.pathname.startsWith('/api/')) return reply(res, 401, { error: 'Falta el acceso. Abre el enlace de la terminal.' });
        return replyNoAccess(res, name);
      }

      if (url.pathname.startsWith('/api/')) return await api(req, res, url.pathname, url.searchParams);
      if (req.method !== 'GET' && req.method !== 'HEAD') return reply(res, 405, 'Método no permitido', 'text/plain; charset=utf-8');
      return await serveStatic(req, res, url.pathname);
    } catch (err) {
      if (err instanceof UsageError) return reply(res, err.httpStatus, { error: err.message });
      log.error('[http]', err);
      if (!res.headersSent) reply(res, 500, { error: 'Error interno. Revisa la terminal.' });
      else res.end();
    }
  });

  server.requestTimeout = 120_000; // a large image can take a while to upload
  server.headersTimeout = 15_000;
  server.on('close', () => {
    clearInterval(heartbeat);
    clearInterval(watcher);
    for (const res of clients) res.end();
    clients.clear();
  });
  server.checkFingerprint = checkFingerprint;
  server.closeEvents = () => {
    clearInterval(watcher);
    for (const res of clients) res.end();
    clients.clear();
  };
  return server;
}
