import assert from 'node:assert/strict';
import { test } from 'node:test';
import { revisarRequisitos, versionAlMenos } from '../servidor/requisitos.mjs';

test('requisitos: Node 20.3 o más reciente; Windows avisa que use WSL', () => {
  assert.ok(versionAlMenos('20.3.0') && versionAlMenos('22.1.0') && versionAlMenos('v20.10.1'));
  assert.ok(!versionAlMenos('20.2.9') && !versionAlMenos('18.19.0'));
  assert.deepEqual(revisarRequisitos({ version: '22.0.0', plataforma: 'darwin' }), []);
  const viejo = revisarRequisitos({ version: '18.2.0', plataforma: 'linux' });
  assert.equal(viejo.length, 1);
  assert.ok(viejo[0].grave && /Node 20\.3 o más reciente; tienes 18\.2\.0/.test(viejo[0].texto));
  const win = revisarRequisitos({ version: '22.0.0', plataforma: 'win32' });
  assert.ok(!win[0].grave && /WSL/.test(win[0].texto));
});
