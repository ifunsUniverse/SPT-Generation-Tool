const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createRaidPacks } = require('../electron/services/raid-packs.cjs');

test('one Save Pack call publishes a verified revision and Save as New keeps both packs independent', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spt-raid-save-'));
  const mapId = 'bigmap';
  const catalog = { locations: new Map([[mapId, { id: mapId, gameId: mapId }]]), items: new Map(), bots: new Map() };
  const service = createRaidPacks(path.join(root, 'content', 'raid-editor-packs'),
    { catalog: async () => ({ catalog, generations: { items: [], bots: [] } }) });
  const first = { schemaVersion: 1, id: randomUUID(), name: 'Customs A', mapId, points: [] };
  try {
    const saved = await service.saveAndPublish(first);
    assert.equal(saved.publication.ok, true);
    assert.equal((await service.list(mapId)).packs.length, 1);
    assert.equal((await service.list(mapId)).packs[0].published.revision, saved.publication.revision);
    const again = await service.saveAndPublish({ ...first, description: 'Changed' });
    assert.equal(again.publication.ok, true);
    assert.equal((await service.list(mapId)).packs.length, 1, 'Save updates the current pack');
    const copy = { ...first, id: randomUUID(), name: 'Customs B' };
    const second = await service.saveAndPublish(copy);
    assert.equal(second.publication.ok, true);
    assert.equal((await service.list(mapId)).packs.length, 2);
    assert.notEqual(second.publication.revision, again.publication.revision);
    assert.equal((await service.load(first.id, mapId)).pack.description, 'Changed');
    assert.equal((await service.load(copy.id, mapId)).pack.name, 'Customs B');
    const rejected = await service.saveAndPublish({ ...first, points: [{ id: randomUUID(), kind: 'loot', name: 'Unavailable', sourceId: 'missing',
      position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], probability: 100, minQuantity: 1, maxQuantity: 1, enabled: true }] });
    assert.equal(rejected.publication.ok, false);
    assert.equal(rejected.previousPublished.revision, again.publication.revision);
    assert.equal((await service.list(mapId)).packs.find(pack => pack.id === first.id).published.revision, again.publication.revision);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('draft saves do not publish; publication validates references and preserves the previous revision on failure', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spt-raid-publish-'));
  const itemId = '5448e53e4bdc2d60728b4567';
  const catalog = { locations: new Map([['factory4_day', { id: 'factory4_day', gameId: 'factory4_day' }]]),
    items: new Map([[itemId, {}]]), bots: new Map([['assault', {}]]) };
  const service = createRaidPacks(path.join(root, 'content', 'raid-editor-packs'),
    { catalog: async () => ({ catalog, generations: { items: [], bots: [] } }) });
  const pack = { schemaVersion: 1, id: randomUUID(), name: 'Factory proof', mapId: 'factory4_day', points: [
    { id: randomUUID(), kind: 'loot', name: 'Table', sourceId: itemId, position: [1.5, 2, -3],
      rotation: [0, 45, 0], scale: [1, 1, 1], probability: 100, minQuantity: 1, maxQuantity: 1, enabled: true }
  ] };
  try {
    await service.save(pack);
    assert.equal((await service.list(pack.mapId)).packs[0].published, null);
    const published = await service.publish(pack.id, pack.mapId);
    assert.equal(published.ok, true);
    const saved = await fs.readFile(published.path, 'utf8');
    assert.equal(JSON.parse(saved).pack.points[0].position[0], 1.5);
    assert.equal((await service.list(pack.mapId)).packs[0].published.revision, published.revision);
    await service.save({ ...pack, points: [{ ...pack.points[0], sourceId: 'invalid-id' }] });
    const rejected = await service.publish(pack.id, pack.mapId);
    assert.equal(rejected.ok, false);
    assert.match(rejected.errors[0], /not registered/);
    assert.equal(await fs.readFile(published.path, 'utf8'), saved);
    await service.save({ ...pack, points: [{ ...pack.points[0], sourceId: itemId },
      { id: randomUUID(), kind: 'bot', name: 'Guard', sourceId: 'assault', position: [0, 0, 0],
        rotation: [0, 0, 0], scale: [1, 1, 1], probability: 100, enabled: true }] });
    const unsupported = await service.publish(pack.id, pack.mapId);
    assert.equal(unsupported.ok, false);
    assert.match(unsupported.errors.join(' '), /not yet verified/);
    assert.equal(await fs.readFile(published.path, 'utf8'), saved);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('door overrides publish; other native edits and added objects stay blocked', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spt-raid-publish-doors-'));
  const key = '5780cf7f2459777de4559322';
  const catalog = { locations: new Map([['factory4_day', { id: 'factory4_day', gameId: 'factory4_day' }]]),
    items: new Map([[key, {}]]), bots: new Map(), templates: { [key]: { _parent: '5c99f98d86f7745c314214b3' } } };
  const service = createRaidPacks(path.join(root, 'content', 'raid-editor-packs'),
    { catalog: async () => ({ catalog, generations: { items: [], bots: [] } }) });
  const door = { id: randomUUID(), sourceHash: '4844884472e24323', sourceFile: 'level530', sceneIndex: 530, transform: '31172',
    interactiveId: 'door_Factory_Rework_Admin_Office_00002', opening: 'closed', lockState: 'locked', requiredKeyId: key, enabled: true, alias: 'Office' };
  const moved = { ...door, id: randomUUID(), transform: '25241', interactiveId: '', opening: '', lockState: '', requiredKeyId: '', position: [1, 2, 3] };
  const pack = { schemaVersion: 1, id: randomUUID(), name: 'Doors', mapId: 'factory4_day', points: [], worldModifications: [door] };
  try {
    await service.save(pack);
    const published = await service.publish(pack.id, pack.mapId);
    assert.equal(published.ok, true, JSON.stringify(published.errors));
    assert.equal(JSON.parse(await fs.readFile(published.path, 'utf8')).pack.worldModifications[0].requiredKeyId, key);
    await service.save({ ...pack, worldModifications: [{ ...door, opening: 'open', lockState: 'unlocked', requiredKeyId: '', objectState: 'original' }] });
    const legacy = await service.publish(pack.id, pack.mapId);
    assert.equal(legacy.ok, true, JSON.stringify(legacy.errors));
    assert.equal(JSON.parse(await fs.readFile(legacy.path, 'utf8')).pack.worldModifications[0].opening, 'open');
    await service.save({ ...pack, worldModifications: [door, moved] });
    const rejected = await service.publish(pack.id, pack.mapId);
    assert.match(rejected.errors.join(' '), /Native object cache is unavailable/);
    assert.equal(rejected.issues[0].transform, moved.transform);
    await service.save({ ...pack, worldModifications: [door, moved, { ...moved, id: randomUUID(), transform: '25242', alias: 'Second mesh' }] });
    const multiple = await service.publish(pack.id, pack.mapId);
    assert.equal(multiple.issues.length, 2, 'Every unsupported world edit is reported');
    await service.save({ ...pack, worldModifications: [door, { ...moved, enabled: false }] });
    assert.equal((await service.publish(pack.id, pack.mapId)).ok, true, 'Disabled edits do not block publishing');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('static transforms and one native container publish with exact cached references', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spt-raid-native-'));
  const cacheRoot = path.join(root, 'cache');
  const mapId = 'factory4_day', sourceHash = '4844884472e24323', sourceFile = 'level530', sceneIndex = 530;
  const itemId = '5448e53e4bdc2d60728b4567';
  const catalog = { locations: new Map([[mapId, { id: mapId, gameId: mapId }]]),
    items: new Map([[itemId, {}]]), bots: new Map(), templates: {} };
  const service = createRaidPacks(path.join(root, 'content', 'raid-editor-packs'),
    { cacheRoot, catalog: async () => ({ catalog, generations: { items: [], bots: [] } }) });
  const parent = { transform: '1', parent: '', name: 'Room', localPosition: [0, 0, 0],
    localRotation: [0, 0, 0, 1], localScale: [1, 1, 1], components: [{ type: 'Transform' }] };
  const door = { transform: '2', parent: '1', name: 'Decorative_Door_LOD0', localPosition: [0, 0, 0],
    localRotation: [0, 0, 0, 1], localScale: [1, 1, 1], components: [{ type: 'MeshRenderer' }] };
  const collider = { ...door, transform: '3', name: 'Decorative_Door_COLLIDER',
    components: [{ type: 'MeshCollider', pathId: '88', isTrigger: false }] };
  const safe = { ...door, transform: '4', name: 'Safe', components: [{ type: 'MonoBehaviour', script: 'LootableContainer', pathId: '77',
    container: { id: 'container_test_1', keyId: '', operatable: true } }] };
  const folder = path.join(cacheRoot, 'maps', mapId, 'verified');
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(folder, 'scene-530-objects.json'), JSON.stringify({ sceneIndex, sceneName: 'Factory', sourceHash, sourceFile,
    objects: [parent, door, collider, safe] }));
  await fs.writeFile(path.join(folder, 'scene-530.json'), JSON.stringify({ sceneIndex,
    transforms: [parent, door, collider, safe].map(object => ({ id: object.transform, parent: object.parent,
      position: object.localPosition, rotation: object.localRotation, scale: object.localScale })) }));
  const base = { sourceHash, sourceFile, sceneIndex, opening: '', lockState: '', requiredKeyId: '', enabled: true };
  const pack = { schemaVersion: 1, id: randomUUID(), name: 'Native instance proof', mapId, points: [], worldModifications: [
    { ...base, id: randomUUID(), transform: '2', alias: 'Decorative door', rotation: [0, 90, 0] },
    { ...base, id: randomUUID(), transform: '4', interactiveId: 'container_test_1', alias: 'Safe', container: {
      componentPathId: '77', mode: 'custom', lockState: 'unlocked', requiredKeyId: '', activationChance: 100,
      minSelections: 1, maxSelections: 1, items: [{ sourceId: itemId, weight: 1, minQuantity: 1, maxQuantity: 1, enabled: true }] } }
  ] };
  try {
    const saved = await service.saveAndPublish(pack);
    const published = saved.publication;
    assert.equal(published.ok, true, JSON.stringify(published.errors));
    const changes = JSON.parse(await fs.readFile(published.path, 'utf8')).pack.worldModifications;
    assert.equal(changes[0].nativeReference.colliders[0].name, collider.name);
    assert.equal(changes[1].nativeContainer.id, 'container_test_1');
    assert.equal(changes[1].container.mode, 'custom');
    await service.save({ ...pack, worldModifications: [{ ...pack.worldModifications[0], transform: '999' }] });
    const rejected = await service.publish(pack.id, mapId);
    assert.equal(rejected.ok, false);
    assert.equal(JSON.parse(await fs.readFile(published.path, 'utf8')).revision, published.revision);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('unused loot groups remain reusable in the draft but never deploy non-spawning members', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spt-raid-reusable-groups-'));
  const mapId = 'bigmap', item = '544fb25a4bdc2dfb738b4567';
  const group = name => ({ id: randomUUID(), name, mapId, type: 'placement', enabled: true, probability: 80 });
  const empty = group('Empty'), dormant = group('Dormant'), active = group('Active');
  const point = (name, group, enabled, weight) => ({ id: randomUUID(), kind: 'loot', name, sourceId: item,
    position: [1,2,3], rotation: [0,0,0], scale: [1,1,1], enabled, probability: 100, minQuantity: 1, maxQuantity: 1,
    placementGroupId: group?.id || '', placementWeight: weight });
  const catalog = { locations: new Map([[mapId, { id: mapId }]]), items: new Map([[item, {}]]), bots: new Map() };
  const service = createRaidPacks(path.join(root, 'content', 'raid-editor-packs'), { catalog: async () => ({ catalog, generations: {} }) });
  const pack = { schemaVersion: 1, id: randomUUID(), name: 'Inspector group example', mapId, groups: [empty, dormant, active],
    points: [point('Zero weight', dormant, true, 0), point('Disabled', dormant, false, 1), point('Member', active, true, 2), point('Independent', null, true, 1)] };
  try {
    const saved = await service.saveAndPublish(pack);
    assert.ok(saved.publication.ok, JSON.stringify(saved.publication.errors));
    const published = JSON.parse(await fs.readFile(saved.publication.path, 'utf8')).pack;
    assert.deepEqual(published.groups.map(g => g.id), [active.id]);
    assert.deepEqual(published.points.map(p => p.name), ['Member', 'Independent']);
    const draft = (await service.load(pack.id, mapId)).pack;
    assert.deepEqual(draft.groups.map(g => g.id), [empty.id, dormant.id, active.id]);
    assert.equal(draft.points[0].placementGroupId, dormant.id);
    draft.points[3].placementGroupId = empty.id;
    const reused = await service.saveAndPublish(draft);
    assert.ok(reused.publication.ok, JSON.stringify(reused.publication.errors));
    const next = JSON.parse(await fs.readFile(reused.publication.path, 'utf8')).pack;
    assert.deepEqual(next.groups.map(g => g.id), [empty.id, active.id]);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

