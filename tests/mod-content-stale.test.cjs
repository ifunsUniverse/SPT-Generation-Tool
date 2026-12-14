const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { contentFixture, write } = require('./content-fixtures.cjs');
const { fingerprint } = require('../electron/services/mod-content.cjs');

test('runtime JSON changes do not hide saved mod clothing or block the workspace', async () => {
  const fixture = await contentFixture();
  const mods = path.join(fixture.server, 'user', 'mods');
  const runtimeFile = path.join(mods, 'OtherMod', 'data', 'stats.json');
  const feetId = '688dec1429e9479b850276b9';
  await write(runtimeFile, { raids: 0 });
  await fixture.service.install();
  await write(path.join(fixture.modPath, 'catalog-snapshot.json'), {
    schemaVersion: 1, fingerprint: await fingerprint(mods), templates: fixture.items,
    handbook: JSON.parse(await fs.readFile(path.join(fixture.db, 'templates', 'handbook.json'), 'utf8')),
    customization: { [feetId]: { _id: feetId, _type: 'Item', _name: 'Modded boots',
      _props: { BodyPart: 'Feet', Prefab: { path: 'assets/modded-boots.bundle' } } } },
    bots: {}, itemPresets: {}, prices: {}, traders: [], locale: {}
  });
  await fixture.service.refresh();
  const draft = (await fixture.service.draft('bots')).definition;
  Object.assign(draft, { name: 'Andrew', appearance: { feet: feetId } });
  await fixture.service.save({ kind: 'bots', definition: draft, expectedDocumentRevision: 0 });
  await write(runtimeFile, { raids: 1 });
  const result = await fixture.service.refresh();
  assert.equal(result.ok, true);
  assert.equal(result.catalog.modStatus.synced, false);
  assert.equal(result.catalog.modStatus.snapshotAvailable, true);
  assert.equal(result.document.bots[0].appearance.feet, feetId);
  assert.ok(result.catalog.clothing.some(entry => entry.id === feetId));
});
