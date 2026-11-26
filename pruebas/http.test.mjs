import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Agenda } from '../servidor/agenda.mjs';
import { Almacen } from '../servidor/almacen.mjs';
import { crearServidorHttp } from '../servidor/http.mjs';
import { Orquestador } from '../servidor/orquestador.mjs';
import { configDePrueba, motorGuionado } from './apoyo/config-prueba.mjs';

const RAIZ_WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');
const TOKEN = 'a'.repeat(48);
let servidor;
let puerto;

before(async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-http-'));
  const almacen = new Almacen(path.join(dir, 'datos'));
  await almacen.cargar();
  const config = configDePrueba(dir);
  const orq = new Orquestador({ config, almacen, motor: motorGuionado({}, { demora: 300 }) });
  const agenda = new Agenda({ config, orquestador: orq, directorio: path.join(dir, 'datos') });
  await agenda.cargar();
  puerto = 4800 + Math.floor(Math.random() * 500);
  servidor = crearServidorHttp({ orquestador: orq, agenda, token: TOKEN, raizWeb: RAIZ_WEB, puerto, registrar: { error() {} } });
  await new Promise((r) => servidor.listen(puerto, '127.0.0.1', r));
});

after(() => servidor.close());

function pedir({ ruta = '/', metodo = 'GET', cabeceras = {}, cuerpo = null, host = null }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port: puerto, path: ruta, method: metodo, headers: { Host: host ?? `127.0.0.1:${puerto}`, ...cabeceras } },
      (res) => {
        let datos = '';
        res.on('data', (d) => (datos += d));
        res.on('end', () => resolve({ estado: res.statusCode, cabeceras: res.headers, datos }));
      },
    );
    req.on('error', reject);
    if (cuerpo) req.write(cuerpo);
    req.end();
  });
}

const cookie = { Cookie: `aw_acceso=${TOKEN}` };

test('sin cookie no se entra', async () => {
  assert.equal((await pedir({ ruta: '/api/estado' })).estado, 401);
  assert.equal((await pedir({ ruta: '/' })).estado, 401);
});

test('sin acceso: la página explica cómo entrar y su estilo pasa la CSP con nonce', async () => {
  const r = await pedir({ ruta: '/' });
  assert.match(r.datos, /npm run enlace/);
  const nonce = /style-src 'nonce-([^']+)'/.exec(r.cabeceras['content-security-policy'])?.[1];
  assert.ok(nonce, 'la CSP permite solo ese bloque de estilo');
  assert.ok(r.datos.includes(`<style nonce="${nonce}">`));
  assert.doesNotMatch(r.datos, / style="/, 'sin estilos en línea que la CSP bloquearía');
  assert.notEqual(nonce, /style-src 'nonce-([^']+)'/.exec((await pedir({ ruta: '/' })).cabeceras['content-security-policy'])?.[1], 'un nonce nuevo cada vez');
});

test('el enlace con token guarda una cookie HttpOnly y SameSite=Strict', async () => {
  const r = await pedir({ ruta: `/?acceso=${TOKEN}` });
  assert.equal(r.estado, 303);
  assert.match(r.cabeceras['set-cookie'][0], /aw_acceso=a+; HttpOnly; SameSite=Strict/);
  assert.equal(r.cabeceras.location, '/');
});

test('un token equivocado se rechaza y se limita tras varios intentos', async () => {
  let ultimo;
  for (let i = 0; i < 12; i++) ultimo = await pedir({ ruta: '/?acceso=malo' });
  assert.equal(ultimo.estado, 429);
});

test('un Host ajeno se rechaza aunque traiga cookie (protege de DNS rebinding)', async () => {
  const r = await pedir({ ruta: '/api/estado', cabeceras: cookie, host: `atacante.com:${puerto}` });
  assert.equal(r.estado, 421);
});

test('POST exige Origin propio y JSON', async () => {
  const cuerpo = JSON.stringify({ texto: 'hola' });
  const json = { 'Content-Type': 'application/json' };
  assert.equal((await pedir({ ruta: '/api/peticiones', metodo: 'POST', cabeceras: { ...cookie, ...json }, cuerpo })).estado, 403);
  assert.equal((await pedir({ ruta: '/api/peticiones', metodo: 'POST', cabeceras: { ...cookie, ...json, Origin: 'http://atacante.com' }, cuerpo })).estado, 403);
  assert.equal((await pedir({ ruta: '/api/peticiones', metodo: 'POST', cabeceras: { ...cookie, Origin: `http://127.0.0.1:${puerto}`, 'Content-Type': 'text/plain' }, cuerpo })).estado, 415);
  const ok = await pedir({ ruta: '/api/peticiones', metodo: 'POST', cabeceras: { ...cookie, ...json, Origin: `http://127.0.0.1:${puerto}` }, cuerpo });
  assert.equal(ok.estado, 201);
  assert.equal(JSON.parse(ok.datos).agente, 'jefa');
});

test('cuerpos demasiado grandes se rechazan', async () => {
  const cuerpo = JSON.stringify({ texto: 'x'.repeat(70 * 1024) });
  const r = await pedir({ ruta: '/api/peticiones', metodo: 'POST', cabeceras: { ...cookie, 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${puerto}` }, cuerpo });
  assert.equal(r.estado, 413);
});

test('no se puede salir de /web', async () => {
  for (const ruta of ['/../package.json', '/%2e%2e/package.json', '/..%2fservidor%2fhttp.mjs', '/oficina/../../config/agentes.json']) {
    const r = await pedir({ ruta, cabeceras: cookie });
    assert.equal(r.estado, 404, ruta);
  }
});

test('sirve la página con cabeceras de seguridad', async () => {
  const r = await pedir({ ruta: '/', cabeceras: cookie });
  assert.equal(r.estado, 200);
  assert.match(r.cabeceras['content-security-policy'], /default-src 'self'/);
  assert.equal(r.cabeceras['x-frame-options'], 'DENY');
  assert.match(r.datos, /<canvas id="lienzo"/);
});

test('los eventos en vivo empiezan con el estado completo', async () => {
  await new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: puerto, path: '/api/eventos', headers: { Host: `127.0.0.1:${puerto}`, ...cookie } }, (res) => {
      assert.equal(res.headers['content-type'], 'text/event-stream; charset=utf-8');
      res.once('data', (d) => {
        assert.match(String(d), /event: inicial\ndata: \{"oficina"/);
        req.destroy();
        resolve();
      });
    });
    req.on('error', (e) => (e.code === 'ECONNRESET' ? resolve() : reject(e)));
  });
});

const post = (ruta, datos) =>
  pedir({ ruta, metodo: 'POST', cabeceras: { ...cookie, 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${puerto}` }, cuerpo: JSON.stringify(datos) });

test('rutas nuevas: varias tareas, prioridad, fila, cadena y agenda', async () => {
  const varias = await post('/api/peticiones', { textos: ['uno', 'dos', 'tres'], agente: 'a', prioridad: 'baja' });
  assert.equal(varias.estado, 201);
  const [, dos, tres] = JSON.parse(varias.datos);
  assert.equal(dos.prioridad, 'baja');
  assert.equal((await post(`/api/tareas/${tres.id}/mover`, { direccion: 'arriba' })).estado, 200);
  assert.equal((await post(`/api/tareas/${dos.id}/prioridad`, { prioridad: 'urgente' })).estado, 200);
  assert.equal((await post(`/api/tareas/${dos.id}/prioridad`, { prioridad: 'ya' })).estado, 400);

  const cadena = await post('/api/cadenas', { instrucciones: 'Guion', participantes: ['a', 'b'] });
  assert.equal(cadena.estado, 201);
  assert.equal(JSON.parse(cadena.datos).tipo, 'cadena');
  assert.equal((await post('/api/cadenas', { instrucciones: 'Guion', participantes: ['a'] })).estado, 400);

  const prog = await post('/api/programaciones', { nombre: 'Eco', tipo: 'comando', horario: '0 9 * * 1-5', comando: 'eco' });
  assert.equal(prog.estado, 201);
  const { id, frecuencia } = JSON.parse(prog.datos);
  assert.equal(frecuencia, 'De lunes a viernes a las 09:00');
  assert.equal((await post('/api/programaciones', { nombre: 'Mal', tipo: 'comando', horario: '0 9 * * *', comando: 'rm' })).estado, 400);
  assert.equal((await post(`/api/programaciones/${id}`, { activa: false })).estado, 200);
  assert.equal((await post(`/api/programaciones/${id}/ejecutar`, {})).estado, 202);
  assert.equal((await post('/api/programaciones/no-existe/ejecutar', {})).estado, 404);
  assert.equal((await post(`/api/programaciones/${id}/eliminar`, {})).estado, 200);
  const estadoFinal = JSON.parse((await pedir({ ruta: '/api/estado', cabeceras: cookie })).datos);
  assert.ok(Array.isArray(estadoFinal.programaciones));
  assert.ok(estadoFinal.comandos.some((c) => c.id === 'eco'));
});

test('avisa que hay que reiniciar cuando cambia el código o la configuración en disco', async () => {
  const { writeFile } = await import('node:fs/promises');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aw-huella-'));
  const archivo = path.join(dir, 'algo.mjs');
  await writeFile(archivo, 'export const a = 1;\n');
  const almacen = new Almacen(path.join(dir, 'datos'));
  await almacen.cargar();
  const orq = new Orquestador({ config: configDePrueba(dir), almacen, motor: motorGuionado({}) });
  const otro = crearServidorHttp({ orquestador: orq, token: TOKEN, raizWeb: RAIZ_WEB, puerto: 1, registrar: { error() {} }, vigilar: [archivo], cadaMs: 60_000 });
  await otro.revisarHuella();
  const leer = () =>
    new Promise((resolve) => {
      const p = 5400 + Math.floor(Math.random() * 300);
      otro.listen(p, '127.0.0.1', () =>
        http.get({ host: '127.0.0.1', port: p, path: '/api/estado', headers: { Host: `127.0.0.1:1`, Cookie: `aw_acceso=${TOKEN}` } }, (res) => {
          let d = '';
          res.on('data', (x) => (d += x));
          res.on('end', () => otro.close(() => resolve(JSON.parse(d))));
        }),
      );
    });
  assert.equal((await leer()).reinicio, false);
  await writeFile(archivo, 'export const a = 2; // cambió\n');
  await otro.revisarHuella();
  assert.equal((await leer()).reinicio, true);
  otro.cerrarEventos();
});
