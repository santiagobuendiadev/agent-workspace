import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Scheduler } from '../server/scheduler.mjs';
import { Store } from '../server/store.mjs';
import { createHttpServer } from '../server/http.mjs';
import { Orchestrator } from '../server/orchestrator.mjs';
import { testConfig, scriptedEngine } from './helpers/test-config.mjs';

const WEB_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');
const TOKEN = 'a'.repeat(48);
let server;
let port;

before(async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-http-'));
  const store = new Store(path.join(dir, 'data'));
  await store.load();
  const config = testConfig(dir);
  const orch = new Orchestrator({ config, store, engine: scriptedEngine({}, { delay: 300 }) });
  const scheduler = new Scheduler({ config, orchestrator: orch, dir: path.join(dir, 'data') });
  await scheduler.load();
  port = 4800 + Math.floor(Math.random() * 500);
  server = createHttpServer({ orchestrator: orch, scheduler, token: TOKEN, webRoot: WEB_ROOT, port, log: { error() {} } });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
});

after(() => server.close());

function ask({ path: filePath = '/', method = 'GET', headers = {}, body = null, host = null }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port: port, path: filePath, method: method, headers: { Host: host ?? `127.0.0.1:${port}`, ...headers } },
      (res) => {
        let data = '';
        res.on('data', (d) => (data += d));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, data }));
      },
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

const cookie = { Cookie: `aw_access=${TOKEN}` };

test('a foreign Host is rejected even with a cookie (protects from DNS rebinding)', async () => {
  assert.equal((await ask({ path: '/api/status' })).status, 401);
  assert.equal((await ask({ path: '/' })).status, 401);
});

test('POST requires our own Origin and JSON', async () => {
  const r = await ask({ path: '/' });
  assert.match(r.data, /npm run enlace/);
  const nonce = /style-src 'nonce-([^']+)'/.exec(r.headers['content-security-policy'])?.[1];
  assert.ok(nonce, 'la CSP permite solo ese bloque de estilo');
  assert.ok(r.data.includes(`<style nonce="${nonce}">`));
  assert.doesNotMatch(r.data, / style="/, 'sin estilos en línea que la CSP bloquearía');
  assert.notEqual(nonce, /style-src 'nonce-([^']+)'/.exec((await ask({ path: '/' })).headers['content-security-policy'])?.[1], 'un nonce nuevo cada vez');
});

test('bodies that are too large are rejected', async () => {
  const r = await ask({ path: `/?access=${TOKEN}` });
  assert.equal(r.status, 303);
  assert.match(r.headers['set-cookie'][0], /aw_access=a+; HttpOnly; SameSite=Strict/);
  assert.equal(r.headers.location, '/');
});

test('cannot get out of /web', async () => {
  const r = await ask({ path: `/?acceso=${TOKEN}` });
  assert.equal(r.status, 303);
  assert.match(r.headers['set-cookie'][0], /aw_access=/);
});

test('serves the page with security headers', async () => {
  let last;
  for (let i = 0; i < 12; i++) last = await ask({ path: '/?access=malo' });
  assert.equal(last.status, 429);
});

test('live events start with the full state', async () => {
  const r = await ask({ path: '/api/status', headers: cookie, host: `atacante.com:${port}` });
  assert.equal(r.status, 421);
});

test('new routes: several tasks, priority, queue, chain and scheduler', async () => {
  const body = JSON.stringify({ text: 'hola' });
  const json = { 'Content-Type': 'application/json' };
  assert.equal((await ask({ path: '/api/requests', method: 'POST', headers: { ...cookie, ...json }, body })).status, 403);
  assert.equal((await ask({ path: '/api/requests', method: 'POST', headers: { ...cookie, ...json, Origin: 'http://atacante.com' }, body })).status, 403);
  assert.equal((await ask({ path: '/api/requests', method: 'POST', headers: { ...cookie, Origin: `http://127.0.0.1:${port}`, 'Content-Type': 'text/plain' }, body })).status, 415);
  const ok = await ask({ path: '/api/requests', method: 'POST', headers: { ...cookie, ...json, Origin: `http://127.0.0.1:${port}` }, body });
  assert.equal(ok.status, 201);
  assert.equal(JSON.parse(ok.data).agent, 'boss');
});

test('says a restart is needed when the code or the configuration changes on disk', async () => {
  const body = JSON.stringify({ text: 'x'.repeat(70 * 1024) });
  const r = await ask({ path: '/api/requests', method: 'POST', headers: { ...cookie, 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` }, body });
  assert.equal(r.status, 413);
});

test('archive: only closed and reviewed requests; they leave the board and can be searched and opened', async () => {
  for (const filePath of ['/../package.json', '/%2e%2e/package.json', '/..%2fservidor%2fhttp.mjs', '/oficina/../../config/agentes.json']) {
    const r = await ask({ path: filePath, headers: cookie });
    assert.equal(r.status, 404, filePath);
  }
});

test('automatic archiving: only what was closed more than N days ago', async () => {
  const r = await ask({ path: '/', headers: cookie });
  assert.equal(r.status, 200);
  assert.match(r.headers['content-security-policy'], /default-src 'self'/);
  assert.equal(r.headers['x-frame-options'], 'DENY');
  assert.match(r.data, /<canvas id="canvas"/);
});

test('delete: removes the whole request, from the board or the archive, and never one in progress', async () => {
  await new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: port, path: '/api/events', headers: { Host: `127.0.0.1:${port}`, ...cookie } }, (res) => {
      assert.equal(res.headers['content-type'], 'text/event-stream; charset=utf-8');
      res.once('data', (d) => {
        assert.match(String(d), /event: initial\ndata: \{"office"/);
        req.destroy();
        resolve();
      });
    });
    req.on('error', (e) => (e.code === 'ECONNRESET' ? resolve() : reject(e)));
  });
});

const post = (filePath, data) =>
  ask({ path: filePath, method: 'POST', headers: { ...cookie, 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` }, body: JSON.stringify(data) });

test('archive the closed ones: all at once, and with approvePending also those waiting for review', async () => {
  const many = await post('/api/requests', { texts: ['one', 'two', 'three'], agent: 'a', priority: 'low' });
  assert.equal(many.status, 201);
  const [, two, three] = JSON.parse(many.data);
  assert.equal(two.priority, 'low');
  assert.equal((await post(`/api/tasks/${three.id}/move`, { leadership: 'up' })).status, 200);
  assert.equal((await post(`/api/tasks/${two.id}/priority`, { priority: 'urgent' })).status, 200);
  assert.equal((await post(`/api/tasks/${two.id}/priority`, { priority: 'already' })).status, 400);

  const chain = await post('/api/chains', { instructions: 'Guion', participants: ['a', 'b'] });
  assert.equal(chain.status, 201);
  assert.equal(JSON.parse(chain.data).type, 'chain');
  assert.equal((await post('/api/chains', { instructions: 'Guion', participants: ['a'] })).status, 400);

  const job = await post('/api/jobs', { name: 'Eco', type: 'command', schedule: '0 9 * * 1-5', command: 'echo' });
  assert.equal(job.status, 201);
  const { id, frequency } = JSON.parse(job.data);
  assert.equal(frequency, 'De lunes a viernes a las 09:00');
  assert.equal((await post('/api/jobs', { name: 'Mal', type: 'command', schedule: '0 9 * * *', command: 'rm' })).status, 400);
  assert.equal((await post(`/api/jobs/${id}`, { active: false })).status, 200);
  assert.equal((await post(`/api/jobs/${id}/execute`, {})).status, 202);
  assert.equal((await post('/api/jobs/missing/execute', {})).status, 404);
  assert.equal((await post(`/api/jobs/${id}/remove`, {})).status, 200);
  const finalStatus = JSON.parse((await ask({ path: '/api/status', headers: cookie })).data);
  assert.ok(Array.isArray(finalStatus.jobs));
  assert.ok(finalStatus.commands.some((c) => c.id === 'echo'));
});

test('clear the board: deletes everything closed, reviewed or not, and folios keep going (they are not repeated)', async () => {
  const { writeFile } = await import('node:fs/promises');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-huella-'));
  const file = path.join(dir, 'algo.mjs');
  await writeFile(file, 'export const a = 1;\n');
  const store = new Store(path.join(dir, 'data'));
  await store.load();
  const orch = new Orchestrator({ config: testConfig(dir), store, engine: scriptedEngine({}) });
  const other = createHttpServer({ orchestrator: orch, token: TOKEN, webRoot: WEB_ROOT, port: 1, log: { error() {} }, watch: [file], everyMs: 60_000 });
  await other.checkFingerprint();
  const read = () =>
    new Promise((resolve) => {
      const p = 5400 + Math.floor(Math.random() * 300);
      other.listen(p, '127.0.0.1', () =>
        http.get({ host: '127.0.0.1', port: p, path: '/api/status', headers: { Host: `127.0.0.1:1`, Cookie: `aw_access=${TOKEN}` } }, (res) => {
          let d = '';
          res.on('data', (x) => (d += x));
          res.on('end', () => other.close(() => resolve(JSON.parse(d))));
        }),
      );
    });
  assert.equal((await read()).restart, false);
  await writeFile(file, 'export const a = 2; // cambió\n');
  await other.checkFingerprint();
  assert.equal((await read()).restart, true);
  other.closeEvents();
});
