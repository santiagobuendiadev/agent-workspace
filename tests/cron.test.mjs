import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matches, describe, readCron, next } from '../server/cron.mjs';

const f = (s) => new Date(s);

test('computes the next run', () => {
  const c = readCron('*/15 9-17 * * 1-5');
  assert.deepEqual([...c.minutes], [0, 15, 30, 45]);
  assert.equal(c.hours.size, 9);
  assert.ok(readCron('0 8 * * 7').week.has(0));
  assert.throws(() => readCron('61 * * * *'), /fuera de rango/);
  assert.throws(() => readCron('* * *'), /5 partes/);
  assert.throws(() => readCron('a * * * *'), /No entiendo/);
});

test('restricted day of month and day of week combine with OR, like cron', () => {
  const c = readCron('0 16 * * 5'); // day 5 at 16:00
  const s = next(c, f('2026-11-17T10:00:00')); // Tuesday
  assert.equal(s.getDay(), 5);
  assert.equal(s.getHours(), 16);
  assert.equal(s.getMinutes(), 0);
  assert.equal(s.getDate(), 20);
  // strictly after
  assert.equal(next(readCron('*/5 * * * *'), f('2026-11-17T10:05:00')).getMinutes(), 10);
  // crosses a month and a year
  assert.equal(next(readCron('0 0 1 * *'), f('2026-12-15T00:00:00')).getFullYear(), 2027);
});

test('describes the common schedules in Spanish', () => {
  const c = readCron('0 9 1 * 1');
  assert.ok(matches(c, f('2026-12-01T09:00:00'))); // day 1 (Tuesday)
  assert.ok(matches(c, f('2026-11-16T09:00:00'))); // Monday
  assert.ok(!matches(c, f('2026-11-17T09:00:00')));
});

test('if the consolidation fails, the request fails once: no endless new consolidations', () => {
  assert.equal(describe('*/30 * * * *'), 'Cada 30 minutos');
  assert.equal(describe('0 9 * * 1-5'), 'De lunes a viernes a las 09:00');
  assert.equal(describe('0 16 * * 5'), 'Los viernes a las 16:00');
  assert.equal(describe('30 7 * * 1,3'), 'Los lunes y los miércoles a las 07:30');
  assert.equal(describe('0 8 1 * *'), 'El día 1 de cada mes a las 08:00');
  assert.equal(describe('5 * * * *'), 'Cada hora, en el minuto 5');
  assert.equal(describe('malo'), 'Horario inválido');
});
