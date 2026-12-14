const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createRaidPacks } = require('../electron/services/raid-packs.cjs');
const { seededRandom, resolvePack, simulate } = require('../electron/services/raid-selection.cjs');

const zone = () => ({ id: randomUUID(), kind: 'zone', name: 'Warehouse patrol', sourceId: '', position: [20, 3, -8], rotation: [0, 45, 0], scale: [1, 1, 1], dimensions: [10, 3, 10], probability: 100, enabled: true, notes: '', patrolMode: 'loop', patrolPoints: [{ id: randomUUID(), position: [21, 3, -7], rotation: [0, 90, 0], waitSeconds: 2 }], behavior: { preset: 'patrol', speed: 'walk', idleMin: 2, idleMax: 5, maxExcursion: 10, returnToZone: true, leaveForCombat: true, resumeAfterCombat: true } });
const loot = (name, sourceId) => ({ id: randomUUID(), kind: 'loot', name, sourceId, position: [1, 2, 3], rotation: [0, 0, 0], scale: [1, 1, 1], probability: 100, minQuantity: 1, maxQuantity: 1, enabled: true, gravity: false, snapDistance: 3 });

test('advanced pack saves and reloads without changing native coordinates or old packs', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spt-raid-advanced-'));
  const service = createRaidPacks(root);
  const activity = zone();
  const guard = { id: randomUUID().replaceAll('-', ''), kind: 'bot', name: 'Guard', sourceId: 'assault', position: [22, 3, -8], rotation: [0, 0, 0], scale: [1, 1, 1], probability: 50, enabled: true, zoneId: activity.id };
  const shelf = loot('Shelf', 'ledx'); shelf.itemPool = [{ sourceId: 'ledx', weight: 5, enabled: true }, { sourceId: 'gpu', weight: 20, enabled: true }];
  const crate = loot('Crate', 'bitcoin');
  const group = { id: randomUUID(), name: 'One warehouse reward', mapId: 'interchange', type: 'placement', enabled: true, probability: 65, notes: '' };
  shelf.placementGroupId = group.id; shelf.placementWeight = 20;
  crate.placementGroupId = group.id; crate.placementWeight = 80;
  const pack = { schemaVersion: 1, id: randomUUID(), name: 'Advanced', mapId: 'interchange', points: [activity, guard, shelf, crate], groups: [group] };
  try {
    await service.save(pack);
    assert.deepEqual((await service.load(pack.id, pack.mapId)).pack, pack);
    await assert.rejects(() => service.save({ ...pack, points: [activity, { ...guard, zoneId: randomUUID() }, shelf, crate] }), /missing activity zone/);
    await assert.rejects(() => service.save({ ...pack, points: [activity, guard, { ...shelf, itemPool: [{ sourceId: 'ledx', weight: 0, enabled: true }] }, crate] }), /weighted item pool/);
    const legacy = { schemaVersion: 1, id: randomUUID(), name: 'Old pack', mapId: 'interchange', points: [loot('Old loot', 'bitcoin')] };
    await service.save(legacy);
    assert.deepEqual((await service.load(legacy.id, legacy.mapId)).pack, legacy);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('one-of placement and item weights follow the declared probability rules', () => {
  const groupId = randomUUID();
  const shelf = loot('Shelf', 'ledx'); shelf.placementGroupId = groupId; shelf.placementWeight = 20; shelf.probability = 0;
  shelf.itemPool = [{ sourceId: 'ledx', weight: 1, enabled: true }, { sourceId: 'gpu', weight: 3, enabled: true }];
  const crate = loot('Crate', 'bitcoin'); crate.placementGroupId = groupId; crate.placementWeight = 80; crate.probability = 0;
  const pack = { points: [shelf, crate], groups: [{ id: groupId, enabled: true, probability: 50 }] };
  const sample = simulate(pack, 50000, 42);
  const counts = Object.fromEntries(sample.selections.map(entry => [entry.key, entry.count]));
  assert.ok(Math.abs(sample.noSpawn / 50000 - .5) < .01);
  assert.ok(Math.abs((counts[`${shelf.id}:gpu`] || 0) / 50000 - .075) < .01);
  assert.ok(Math.abs((counts[`${crate.id}:bitcoin`] || 0) / 50000 - .4) < .01);
  assert.deepEqual(resolvePack(pack, seededRandom(12)), resolvePack(pack, seededRandom(12)));
});

test('viewer bridge forwards world-reset-pending and still rejects unknown commands', async t => {
  const net = require('node:net');
  const { createRaidViewer } = require('../electron/services/raid-viewer.cjs');
  const received = [];
  const server = net.createServer(socket => socket.on('data', data => {
    received.push(JSON.parse(String(data).split('\n')[0]).action);
    socket.end(JSON.stringify({ ok: true, state: 'loaded' }) + '\n');
  }));
  try { await new Promise((resolve, reject) => { server.once('error', reject); server.listen(47612, '127.0.0.1', resolve); }); }
  catch { t.skip('Raid viewer port 47612 is in use.'); return; }
  const cacheRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'spt-raid-bridge-'));
  try {
    const viewer = createRaidViewer({ load: async () => ({}) }, cacheRoot, 'viewer.exe', 'reader.exe');
    assert.equal((await viewer.send({ action: 'world-reset-pending' })).ok, true);
    await assert.rejects(() => viewer.send({ action: 'not-a-command' }), /Invalid viewer command/);
    assert.deepEqual(received, ['world-reset-pending']);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await fs.rm(cacheRoot, { recursive: true, force: true });
  }
});
