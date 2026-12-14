const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { contentFixture, write, BANDAGE } = require('./content-fixtures.cjs');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

test('companion rescans disk without loading catalogs, repairs missing binary, and keeps creations', async () => {
  const f = await contentFixture();
  const status = async () => (await f.service.rescan()).status;
  assert.equal((await status()).companionState, 'missing');
  await assert.rejects(fs.access(f.modPath), { code: 'ENOENT' });
  await assert.rejects(f.service.install(path.join(f.root, 'other')), /folder changed/i);
  await assert.rejects(fs.access(f.modPath), { code: 'ENOENT' });
  assert.equal((await f.service.install(f.server)).status.companionState, 'ready');
  const item = (await f.service.draft('items')).definition;
  Object.assign(item,{cloneFrom:BANDAGE,name:'Saved sample',shortName:'Sample',price:990});
  await f.service.save({kind:'items',definition:item,expectedDocumentRevision:0});
  const file = path.join(f.modPath, 'content', 'generations.json');
  const original = await fs.readFile(file);
  await fs.unlink(path.join(f.modPath, 'SPT.Generation.dll'));
  assert.equal((await status()).companionState, 'repair');
  await f.service.install(f.server);
  assert.deepEqual(await fs.readFile(file), original);
  assert.equal((await status()).companionState, 'ready');
  await fs.unlink(path.join(f.db, 'globals.json'));
  assert.equal((await status()).companionState, 'ready', 'startup detection does not depend on the catalog');
});

test('companion distinguishes update, unowned folder, and invalid bundle', async () => {
  const f = await contentFixture();
  const status = async () => (await f.service.rescan()).status;
  await f.service.install(f.server);
  const dll = path.join(f.modPath, 'SPT.Generation.dll');
  const prior = Buffer.from('previous genuine test companion');
  await fs.writeFile(dll, prior);
  await write(path.join(f.modPath, 'loader-manifest.json'), { modGuid: 'com.sptgeneration.server', version: '0.1.0', sha256: digest(prior) });
  assert.equal((await status()).companionState, 'update');
  await f.service.install(f.server);
  await write(path.join(f.modPath, 'loader-manifest.json'), { modGuid: 'another.mod' });
  assert.equal((await status()).canInstall, false);
  await assert.rejects(f.service.install(f.server), /different mod/);
  await fs.writeFile(path.join(f.bundle,'SPT.Generation.dll'),'corrupted test bundle');
  assert.equal((await status()).companionState, 'bundle-unavailable');
  assert.equal((await status()).canInstall, false);
});
