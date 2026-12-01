// A symbolic link left in the attachments folder must not open a file from outside it.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { attachmentFile, saveAttachment, validateAttachments } from '../server/attachments.mjs';

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');

test('a link inside the attachments folder that points outside is not an attachment', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'aw-links-'));
  const base = path.join(home, 'workspaces', 'attachments');
  await mkdir(path.join(base, '2026-01-01'), { recursive: true });
  await mkdir(path.join(home, '.ssh'), { recursive: true });
  await writeFile(path.join(home, '.ssh', 'id_ed25519'), 'secreto');
  const link = path.join(base, '2026-01-01', 'llave.png');
  await symlink(path.join(home, '.ssh', 'id_ed25519'), link);

  assert.equal(await attachmentFile(link, base), null);
  await assert.rejects(validateAttachments([{ type: 'image', path: link, name: 'llave.png' }], { base, home }), /Ya no existe/);

  const real = await saveAttachment({ base, name: 'foto.png', type: 'image/png', data: PNG });
  assert.ok(await attachmentFile(real.path, base));
  assert.equal(await attachmentFile(base, base), null, 'the folder itself is not a file');
  assert.equal(await attachmentFile(path.join(base, '..', '..', 'x.png'), base), null);
});
