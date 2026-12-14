const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { createRaidPacks } = require('../electron/services/raid-packs.cjs');
const { loadCatalog } = require('../electron/services/catalog.cjs');
const { weaponCatalog } = require('../electron/services/weapons.cjs');
const R = require('../app/weapon-rules.js');

const installation = process.env.SPT_RUNTIME_PATH || 'E:\\SPT 4.1.X';
test('exact in-game assembly round-trips and incompatible edits cannot replace a valid release', async props => {
  const catalog = await loadCatalog(installation).catch(() => null);
  if (!catalog) { props.skip('Requires local SPT weapon catalog'); return; }
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spt-raid-weapon-'));
  try {
    const data = weaponCatalog(catalog);
    const sourceId = '63088377b5cd696784087147';
    const build = R.factory(data, sourceId);
    assert.deepEqual(R.errors(data, build), []);
    const barrel = R.factory(data, '5447a9cd4bdc2dbd208b4567').parts.find(part => part.slot === 'mod_barrel');
    const instance = { id: randomUUID(), kind: 'loot', name: 'Authored Glock', sourceId, probability: 100, enabled: true,
      position: [3, 4, 5], rotation: [0, 90, 0], scale: [1, 1, 1], minQuantity: 1, maxQuantity: 1, weaponBuild: build };
    const pack = { schemaVersion: 1, id: randomUUID(), name: 'Assembly test', mapId: 'factory4_day', points: [instance] };
    const service = createRaidPacks(path.join(root, 'drafts'), { catalog: async () => ({ catalog, generations: {} }) });
    const saved = await service.saveAndPublish(pack);
    assert.equal(saved.publication.ok, true, JSON.stringify(saved.publication));
    assert.deepEqual((await service.load(pack.id, pack.mapId)).pack.points[0].weaponBuild, build);
    assert.deepEqual(JSON.parse(await fs.readFile(saved.publication.path, 'utf8')).pack.points[0].weaponBuild, build);
    const bad = structuredClone(pack);
    bad.points[0].weaponBuild.parts.find(part => part.slot === 'mod_barrel').tpl = barrel.tpl;
    assert.match((await service.saveAndPublish(bad)).publication.errors[0], /Incompatible/);
    assert.equal((await service.publication(pack.id, pack.mapId)).revision, saved.publication.revision);
    await assert.rejects(service.save({ ...pack, points: [{ ...instance, maxQuantity: 2 }] }), /authored weapon/);
    await assert.rejects(service.save({ ...pack, points: [{ ...instance, itemPool: [{ sourceId, enabled: true, weight: 1 }] }] }), /authored weapon/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

