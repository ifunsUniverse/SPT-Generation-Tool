const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createRaidPacks } = require('../electron/services/raid-packs.cjs');

test('editor packs round-trip native coordinates without touching game assets', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spt-raid-pack-'));
  const service = createRaidPacks(async () => path.join(root, 'server-mod', 'content', 'raid-editor-packs'));
  const id = randomUUID();
  const point = { id: randomUUID(), kind: 'loot', name: 'Upper shelf', sourceId: '5448e53e4bdc2d60728b4567',
    position: [12.125, 3.5, -24.75], rotation: [5, 91.25, 0], scale: [1.2, 1, .8],
    probability: 43, minQuantity: 1, maxQuantity: 3, enabled: true };
  const pack = { schemaVersion: 1, id, name: 'Factory test', mapId: 'factory4_day', points: [point] };
  try {
    assert.deepEqual((await service.list()).packs, []);
    await assert.rejects(() => fs.access(path.join(root, 'server-mod')), /ENOENT/);
    const saved = await service.save(pack);
    assert.equal(saved.runtimeReady, false);
    assert.match(saved.path, /server-mod[\\/]content[\\/]raid-editor-packs[\\/]factory4_day/);
    assert.deepEqual((await service.load(id)).pack, pack);
    assert.equal((await service.list()).active, null);
    assert.equal((await service.list()).packs[0].points, 1);
    await assert.rejects(() => service.save({ ...pack, points: [{ ...point, position: [Infinity, 0, 0] }] }), /invalid/i);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('draft packs remain isolated by map and do not activate on save', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spt-raid-maps-'));
  const service = createRaidPacks(root);
  const factory = { schemaVersion: 1, id: randomUUID(), name: 'Factory', mapId: 'factory4_day', points: [] };
  const customs = { ...factory, id: randomUUID(), name: 'Customs', mapId: 'bigmap' };
  try {
    await service.save(factory);
    await service.save(customs);
    assert.deepEqual((await service.list('factory4_day')).packs.map(pack => pack.id), [factory.id]);
    assert.deepEqual((await service.list('bigmap')).packs.map(pack => pack.id), [customs.id]);
    assert.equal((await service.list('factory4_day')).active, null);
    assert.equal((await service.list('bigmap')).active, null);
    await assert.rejects(() => service.load(factory.id, 'bigmap'));
    await assert.rejects(() => service.save({ ...customs, mapId: '../factory4_day' }), /invalid/i);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('deleted loot and bot placements stay deleted after saving and reopening a pack', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spt-raid-deletion-'));
  const service = createRaidPacks(root);
  const loot = { id: randomUUID(), kind: 'loot', name: 'Shelf loot', sourceId: '5448e53e4bdc2d60728b4567',
    position: [2, 3, 4], rotation: [0, 0, 0], scale: [1, 1, 1], probability: 100,
    minQuantity: 1, maxQuantity: 1, enabled: true };
  const bot = { id: randomUUID(), kind: 'bot', name: 'Guard', sourceId: 'assault',
    position: [5, 6, 7], rotation: [0, 90, 0], scale: [1, 1, 1], probability: 100, enabled: true };
  const pack = { schemaVersion: 1, id: randomUUID(), name: 'Deletion test', mapId: 'factory4_day', points: [loot, bot] };
  try {
    await service.save(pack);
    pack.points = pack.points.filter(point => point.id !== loot.id);
    await service.save(pack);
    assert.deepEqual((await service.load(pack.id)).pack.points.map(point => point.id), [bot.id]);
    pack.points = [];
    await service.save(pack);
    assert.deepEqual((await service.load(pack.id)).pack.points, []);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('native door overrides persist, remain pack-isolated, and reject duplicate targets', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spt-raid-world-'));
  const service = createRaidPacks(root);
  const change = { id: randomUUID(), sourceHash: '4844884472e24323', sourceFile: 'level530',
    sceneIndex: 530, transform: '25241', interactiveId: 'door_Factory_Rework_Admin_Office_00006',
    opening: 'open', lockState: '', enabled: true, alias: 'Office door' };
  const first = { schemaVersion: 1, id: randomUUID(), name: 'Door open', mapId: 'factory4_day', points: [], worldModifications: [change] };
  const second = { ...first, id: randomUUID(), name: 'No changes', worldModifications: [] };
  try {
    await service.save(first);
    await service.save(second);
    assert.deepEqual((await service.load(first.id)).pack.worldModifications, [change]);
    assert.deepEqual((await service.load(second.id)).pack.worldModifications, []);
    await assert.rejects(() => service.save({ ...first, worldModifications: [change, { ...change, id: randomUUID() }] }), /invalid/i);
    change.lockState = 'locked';
    await assert.rejects(() => service.save(first), /invalid/i, 'A locked door cannot start open');
    change.opening = 'closed';
    await service.save(first);
    assert.equal((await service.load(first.id)).pack.worldModifications[0].lockState, 'locked');
    first.worldModifications = [];
    await service.save(first);
    assert.deepEqual((await service.load(first.id)).pack.worldModifications, []);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('door lock overrides store a registered mechanical key and reject keycards or stray keys', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spt-raid-door-key-'));
  const mechanical = '5780cf7f2459777de4559322', keycard = '5c1d0efb86f7744baf2e7b7b', customKey = 'a1b2c3d4e5f6a7b8c9d0e1f2', loot = '5448e53e4bdc2d60728b4567';
  const templates = { [mechanical]: { _parent: '5c99f98d86f7745c314214b3' }, [keycard]: { _parent: '5c164d2286f774194c5e69fa' }, [loot]: { _parent: 'x' } };
  const catalog = { items: new Map([[mechanical, {}], [keycard, {}], [loot, {}]]), templates };
  const service = createRaidPacks(root, { catalog: async () => ({ catalog, generations: { items: [{ id: customKey, cloneFrom: mechanical }] } }) });
  const door = { id: randomUUID(), sourceHash: '4844884472e24323', sourceFile: 'level530', sceneIndex: 530, transform: '25241',
    interactiveId: 'door_Factory_Rework_Admin_Office_00002', opening: 'closed', lockState: 'locked', requiredKeyId: customKey, enabled: true, alias: 'Office door' };
  const pack = { schemaVersion: 1, id: randomUUID(), name: 'Locked office', mapId: 'factory4_day', points: [], worldModifications: [door] };
  try {
    await service.save(pack);
    assert.equal((await service.load(pack.id)).pack.worldModifications[0].requiredKeyId, customKey);
    for (const requiredKeyId of [keycard, loot, 'ffffffffffffffffffffffff'])
      await assert.rejects(() => service.save({ ...pack, worldModifications: [{ ...door, requiredKeyId }] }), /mechanical key/);
    await assert.rejects(() => service.save({ ...pack, worldModifications: [{ ...door, lockState: 'unlocked' }] }), /invalid/i);
    await service.save({ ...pack, worldModifications: [{ ...door, lockState: 'unlocked', requiredKeyId: '' }] });
    assert.equal((await service.load(pack.id)).pack.worldModifications[0].lockState, 'unlocked');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('static world and native collider edits round-trip as draft data without publishing', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spt-raid-static-'));
  const service = createRaidPacks(root);
  const change = { id: randomUUID(), sourceHash: '4844884472e24323', sourceFile: 'level530',
    sceneIndex: 530, transform: '25241', interactiveId: '', opening: '', lockState: '',
    enabled: true, alias: 'Crate', objectState: 'removed', scope: 'selected',
    position: [5, 2, -3], rotation: [0, 90, 0], scale: [1, 1, 1],
    colliderOverrides: [{ pathId: '77123', enabled: false }] };
  const pack = { schemaVersion: 1, id: randomUUID(), name: 'World edit', mapId: 'factory4_day',
    points: [], worldModifications: [change] };
  try {
    assert.equal((await service.save(pack)).runtimeReady, false);
    assert.deepEqual((await service.load(pack.id)).pack.worldModifications, [change]);
    await assert.rejects(() => service.save({ ...pack, worldModifications: [{ ...change,
      colliderOverrides: [{ pathId: '../bad', enabled: false }] }] }), /invalid/i);
    const mirrored = { ...change, scale: [-1, 1, 1] };
    await service.save({ ...pack, worldModifications: [mirrored] });
    assert.deepEqual((await service.load(pack.id)).pack.worldModifications, [mirrored]);
    await assert.rejects(() => service.save({ ...pack, worldModifications: [{ ...change, scale: [0, 1, 1] }] }), /invalid/i);
    pack.worldModifications = [];
    await service.save(pack);
    assert.deepEqual((await service.load(pack.id)).pack.worldModifications, []);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('added scene objects persist independently and can be deleted without changing the source', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spt-raid-added-'));
  const service = createRaidPacks(root);
  const source = { sourceHash: '4844884472e24323', sourceFile: 'level530', sceneIndex: 530, transform: '25241' };
  const added = { id: randomUUID(), name: 'Second crate', ...source,
    position: [4, 2, 7], rotation: [0, 45, 0], scale: [1, 1, 1], enabled: true };
  const pack = { schemaVersion: 1, id: randomUUID(), name: 'Placed props', mapId: 'factory4_day',
    points: [], addedEnvironment: [added] };
  try {
    assert.equal((await service.save(pack)).runtimeReady, false);
    assert.deepEqual((await service.load(pack.id)).pack.addedEnvironment, [added]);
    await assert.rejects(() => service.save({ ...pack, addedEnvironment: [{ ...added, scale: [1, 0, 1] }] }), /invalid/i);
    pack.addedEnvironment = [];
    await service.save(pack);
    assert.deepEqual((await service.load(pack.id)).pack.addedEnvironment, []);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('searchable container drafts preserve independent clones, loot modes, and registered key requirements', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spt-raid-container-'));
  const keyId = '111111111111111111111111';
  const lootId = '222222222222222222222222';
  const templates = { [keyId]: { _parent: '5c99f98d86f7745c314214b3' } };
  const catalog = { items: new Map([[keyId, {}], [lootId, {}]]), templates };
  const service = createRaidPacks(root, { catalog: async () => ({ catalog, generations: { items: [] } }) });
  const source = { sourceHash: '4844884472e24323', sourceFile: 'level533', sceneIndex: 533,
    transform: '2760', visualTransform: '3121' };
  const settings = { componentPathId: '6722', mode: 'vanilla', lockState: 'original', requiredKeyId: '',
    activationChance: 100, minSelections: 1, maxSelections: 1, items: [] };
  const first = { id: randomUUID(), name: 'Safe copy 1', ...source,
    position: [1, 2, 3], rotation: [0, 0, 0], scale: [1, 1, 1], enabled: true, container: structuredClone(settings) };
  const second = { ...first, id: randomUUID(), name: 'Safe copy 2', position: [5, 2, 3], container: structuredClone(settings) };
  const pack = { schemaVersion: 1, id: randomUUID(), name: 'Searchable drafts', mapId: 'factory4_day',
    points: [], addedEnvironment: [first, second] };
  try {
    await service.save(pack);
    assert.equal((await service.load(pack.id)).pack.addedEnvironment.length, 2);
    second.container = { ...settings, mode: 'hybrid', lockState: 'locked', requiredKeyId: keyId,
      activationChance: 75, minSelections: 0, maxSelections: 2,
      items: [{ sourceId: lootId, weight: 10, minQuantity: 1, maxQuantity: 2, enabled: true }] };
    await service.save(pack);
    assert.equal((await service.load(pack.id)).pack.addedEnvironment[1].container.mode, 'hybrid');
    assert.equal((await service.load(pack.id)).pack.addedEnvironment[0].container.mode, 'vanilla');
    second.container.mode = 'custom';
    await service.save(pack);
    assert.equal((await service.load(pack.id)).pack.addedEnvironment[1].container.mode, 'custom');
    const nativeOverride = { id: randomUUID(), sourceHash: source.sourceHash, sourceFile: source.sourceFile,
      sceneIndex: source.sceneIndex, transform: source.transform, interactiveId: '', opening: '', lockState: '',
      enabled: true, alias: 'Original safe', container: { ...settings, mode: 'custom', items: [] } };
    pack.worldModifications = [nativeOverride];
    await service.save(pack);
    assert.deepEqual((await service.load(pack.id)).pack.worldModifications, [nativeOverride]);
    pack.worldModifications = [];
    await service.save(pack);
    assert.deepEqual((await service.load(pack.id)).pack.worldModifications, []);
    await assert.rejects(() => service.save({ ...pack, addedEnvironment: [{ ...second,
      container: { ...second.container, requiredKeyId: lootId } }] }), /keycard|mechanical key/i);
    await assert.rejects(() => service.save({ ...pack, addedEnvironment: [{ ...second,
      container: { ...second.container, items: [{ ...second.container.items[0], sourceId: 'missing' }] } }] }), /not registered/i);
    pack.addedEnvironment = [];
    await service.save(pack);
    assert.deepEqual((await service.load(pack.id)).pack.addedEnvironment, []);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('new packs bind an environment, require unique valid names and keep stable ids across renames', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spt-raid-create-'));
  const recentFile = path.join(root, 'recent.json');
  const service = createRaidPacks(path.join(root, 'packs'), { recentFile });
  const environment = { variantId: 'original', displayName: 'Original', kind: 'original', sourceMod: '', sourceVersion: '', locationId: 'customs' };
  try {
    const { pack } = await service.create({ name: '  Blackwood Logistics ', description: 'Supply run', author: 'ifun', mapId: 'bigmap', environment, gameVersion: '0.16.9.40743' });
    assert.equal(pack.name, 'Blackwood Logistics');
    assert.deepEqual(pack.environment, environment);
    assert.ok(pack.createdAt && pack.updatedAt);
    // Creation alone writes nothing, so a failed first map load leaves no pack record behind.
    assert.deepEqual(await service.catalogPacks(), []);
    await service.save(pack);
    for (const name of ['', '   ', 'a/b', 'bad:name', 'CON', 'x'.repeat(101)])
      await assert.rejects(() => service.create({ name, mapId: 'bigmap', environment }), /name|reserved|characters/i);
    await assert.rejects(() => service.create({ name: 'blackwood LOGISTICS', mapId: 'factory4_day', environment }), /already exists/);
    await assert.rejects(() => service.create({ name: 'Bad env', mapId: 'bigmap', environment: { variantId: 'Not Valid!' } }), /metadata/);
    const renamed = await service.rename(pack.id, 'bigmap', 'Supply Operations');
    assert.equal(renamed.name, 'Supply Operations');
    const reloaded = (await service.load(pack.id, 'bigmap')).pack;
    assert.equal(reloaded.id, pack.id);
    assert.equal(reloaded.createdAt, pack.createdAt);
    const copy = (await service.duplicate(pack.id, 'bigmap')).pack;
    assert.notEqual(copy.id, pack.id);
    assert.equal(copy.name, 'Supply Operations copy');
    assert.equal((await service.duplicate(pack.id, 'bigmap')).pack.name, 'Supply Operations copy 2');
    assert.deepEqual(copy.environment, environment);
    await service.touchRecent({ packId: copy.id, mapId: 'bigmap', variantId: 'original' });
    await service.touchRecent({ packId: pack.id, mapId: 'bigmap', variantId: 'original' });
    assert.deepEqual((await service.recent()).packs.map(entry => entry.id), [pack.id, copy.id]);
    const removed = await service.remove(copy.id, 'bigmap');
    assert.equal(removed.unpublished, false);
    assert.deepEqual((await service.recent()).packs.map(entry => entry.id), [pack.id]);
    assert.equal((await service.catalogPacks()).length, 2);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('environment edits may target objects from a variant scene bundle but not arbitrary file names', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spt-raid-bundle-'));
  const service = createRaidPacks(root);
  const change = { id: randomUUID().replace(/-/g, ''), sourceHash: 'a1b2c3d4e5f60718', sourceFile: 'manimal_halloween2026_labs.bundle', sceneIndex: 9001,
    transform: '4242', interactiveId: '', alias: '', opening: '', lockState: '', enabled: true, objectState: 'disabled', scope: 'selected' };
  const pack = { schemaVersion: 1, id: randomUUID(), name: 'Infected', mapId: 'laboratory', points: [], worldModifications: [change],
    environment: { variantId: 'manimal-halloween2026-labs', displayName: 'Infected Labs (Halloween 2026)', kind: 'overlay', sourceMod: 'Manimal-Halloween2026', sourceVersion: '1.0.0', locationId: 'laboratory' } };
  try {
    await service.save(pack);
    assert.deepEqual((await service.load(pack.id, 'laboratory')).pack.worldModifications, [change]);
    for (const sourceFile of ['../level1', 'evil/x.bundle', 'level1.exe'])
      await assert.rejects(() => service.save({ ...pack, worldModifications: [{ ...change, sourceFile }] }), /invalid/i);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('legacy packs without environment metadata still load and are listed as legacy', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spt-raid-legacy-'));
  const service = createRaidPacks(root);
  const legacy = { schemaVersion: 1, id: randomUUID(), name: 'Raid placements', mapId: 'factory4_day', points: [] };
  try {
    await service.save(legacy);
    assert.deepEqual((await service.load(legacy.id)).pack, legacy);
    const [entry] = await service.catalogPacks();
    assert.equal(entry.legacy, true);
    assert.equal(entry.environment, null);
    // Existing duplicate legacy names never block saving the legacy pack itself.
    await service.save({ ...legacy, id: randomUUID() });
    await service.save(legacy);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('native container lock overrides share the loot settings record and publish without custom loot', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spt-raid-safe-'));
  const mechanical = '5780cf7f2459777de4559322', keycard = '5c1d0efb86f7744baf2e7b7b';
  const templates = { [mechanical]: { _parent: '5c99f98d86f7745c314214b3' }, [keycard]: { _parent: '5c164d2286f774194c5e69fa' } };
  const catalog = { items: new Map([[mechanical, {}], [keycard, {}]]), templates, locations: new Map([['factory4_day', { id: 'factory4_day' }]]), bots: new Map() };
  const service = createRaidPacks(path.join(root, 'packs'), { publishedRoot: path.join(root, 'published'), catalog: async () => ({ catalog, generations: { items: [], bots: [] } }) });
  const loot = { componentPathId: '42', mode: 'vanilla', lockState: 'original', requiredKeyId: '', activationChance: 100, minSelections: 1, maxSelections: 1, items: [] };
  const safe = { id: randomUUID().replace(/-/g, ''), sourceHash: 'a1b2c3d4e5f60718', sourceFile: 'level12', sceneIndex: 12, transform: '777',
    interactiveId: 'container_Factory_DesignStuff_00052', alias: 'Safe', opening: '', lockState: 'locked', requiredKeyId: mechanical, enabled: true, container: loot };
  const pack = { schemaVersion: 1, id: randomUUID(), name: 'Safes', mapId: 'factory4_day', points: [], worldModifications: [safe] };
  try {
    await service.save(pack);
    assert.deepEqual((await service.load(pack.id)).pack.worldModifications[0].container, loot, 'security keeps the loot settings unchanged');
    assert.equal((await service.publish(pack.id)).ok, true);
    await service.save({ ...pack, worldModifications: [{ ...safe, container: { ...loot, mode: 'custom' } }] });
    assert.match((await service.publish(pack.id)).errors.join(' '), /Native object cache is unavailable/);
    await assert.rejects(() => service.save({ ...pack, worldModifications: [{ ...safe, requiredKeyId: keycard }] }), /mechanical key/);
    // Restored security with untouched vanilla loot settings is a no-op in a raid.
    await service.save({ ...pack, worldModifications: [{ ...safe, interactiveId: '', lockState: '', requiredKeyId: '' }] });
    assert.equal((await service.publish(pack.id)).ok, true);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('re-publishing updates one server file, keeps the last valid revision on failure and reports registry refresh', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spt-raid-sync-'));
  const item = '5780cf7f2459777de4559322';
  const catalog = { items: new Map([[item, {}]]), templates: { [item]: { _parent: '5c99f98d86f7745c314214b3' } }, locations: new Map([['factory4_day', { id: 'factory4_day' }]]), bots: new Map() };
  const mod = path.join(root, 'SPT-Generation');
  const service = createRaidPacks(path.join(mod, 'content', 'raid-editor-packs'), { catalog: async () => ({ catalog, generations: { items: [], bots: [] } }) });
  const point = id => ({ id: randomUUID(), kind: 'loot', name: id, sourceId: item, position: [1, 2, 3], rotation: [0, 0, 0], scale: [1, 1, 1], probability: 50, minQuantity: 1, maxQuantity: 1, enabled: true });
  const pack = { schemaVersion: 1, id: randomUUID(), name: 'Sync', mapId: 'factory4_day', points: [point('first')] };
  try {
    await service.save(pack);
    const first = await service.publish(pack.id);
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.path, path.join(mod, 'content', 'raid-published', 'factory4_day', `${pack.id}.json`));
    const second = { ...pack, points: [...pack.points, point('second')] };
    await service.save(second);
    const updated = await service.publish(pack.id);
    assert.equal(updated.path, first.path);
    assert.notEqual(updated.revision, first.revision);
    assert.deepEqual(await fs.readdir(path.dirname(first.path)), [`${pack.id}.json`]);
    assert.equal(JSON.parse(await fs.readFile(first.path, 'utf8')).pack.points.length, 2);
    await service.save({ ...second, points: [...second.points, { ...point('bot'), kind: 'bot', sourceId: 'assault' }] });
    assert.equal((await service.publish(pack.id)).ok, false);
    assert.equal((await service.publication(pack.id, 'factory4_day')).revision, updated.revision, 'a rejected save keeps the last valid published pack');
    assert.equal((await service.registryStatus(pack.id, updated.revision, 0)).state, 'stale');
    await fs.writeFile(path.join(mod, 'raid-registry.json'), JSON.stringify({ schemaVersion: 1, loadedAt: new Date().toISOString(), packs: [{ id: pack.id, revision: updated.revision }], errors: [] }));
    assert.equal((await service.registryStatus(pack.id, updated.revision, 0)).state, 'refreshed');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
