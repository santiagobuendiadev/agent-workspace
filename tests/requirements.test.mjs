import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkRequirements, versionAtLeast } from '../server/requirements.mjs';

test('editor: what does not pass validation is not saved and it says why', () => {
  assert.ok(versionAtLeast('20.3.0') && versionAtLeast('22.1.0') && versionAtLeast('v20.10.1'));
  assert.ok(!versionAtLeast('20.2.9') && !versionAtLeast('18.19.0'));
  assert.deepEqual(checkRequirements({ version: '22.0.0', platform: 'darwin' }), []);
  const old = checkRequirements({ version: '18.2.0', platform: 'linux' });
  assert.equal(old.length, 1);
  assert.ok(old[0].severe && /Node 20\.3 o más reciente; tienes 18\.2\.0/.test(old[0].text));
  const win = checkRequirements({ version: '22.0.0', platform: 'win32' });
  assert.ok(!win[0].severe && /WSL/.test(win[0].text));
});
