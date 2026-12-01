// The page and the server must speak the same words: query parameters, headers and order scopes.
// A name that changes on one side only breaks a button without any test noticing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const app = await readFile(new URL('web/app.mjs', root), 'utf8');
const http = await readFile(new URL('server/http.mjs', root), 'utf8');
const orch = await readFile(new URL('server/orchestrator.mjs', root), 'utf8');

test('the query parameters the page sends are the ones the server reads', () => {
  const sent = new Set([...app.matchAll(/\/api\/[\w/-]+\?(\w+)=/g)].map((m) => m[1]));
  const read = new Set([...http.matchAll(/query\.get\('(\w+)'\)/g)].map((m) => m[1]));
  assert.ok(sent.size > 0);
  for (const p of sent) assert.ok(read.has(p), `the page sends ?${p}= and the server does not read it`);
});

test('the headers the page sends are the ones the server reads', () => {
  const sent = [...app.matchAll(/'(X-[\w-]+)':/g)].map((m) => m[1].toLowerCase());
  assert.ok(sent.length > 0);
  for (const h of sent) assert.ok(http.includes(`headers['${h}']`), `the page sends ${h} and the server does not read it`);
});

test('the order scopes the page offers are the ones the server accepts', () => {
  const offered = new Set([...app.matchAll(/value: [`'](\w+):/g)].map((m) => m[1]));
  const accepted = new Set([...orch.matchAll(/scope === '(\w+)'/g)].map((m) => m[1]));
  for (const s of ['office', 'area', 'agent']) assert.ok(offered.has(s), `the page does not offer the scope ${s}`);
  for (const s of offered) assert.ok(accepted.has(s), `the page offers the scope ${s} and the server does not accept it`);
});

test('the words the page uses when a theme does not bring its own are in Spanish', () => {
  const line = app.match(/const VOCABULARY_BASE = \{[^}]+\}/)?.[0];
  assert.ok(line);
  for (const [, key, value] of [...line.matchAll(/(\w+): '([^']+)'/g)]) {
    if (key === 'director') continue;
    assert.notEqual(value, key, `${key} is shown to people as «${value}»`);
  }
});
