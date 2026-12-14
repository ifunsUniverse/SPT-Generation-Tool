const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const manifest = path.join(root, '.test-output/raid-0234-factory/manifest.json');
const log = path.join(root, '.test-output/raid-interactable-uniform-scale.log');
const exe = path.join(root, 'raid-viewer-unity/Build/SPT-Raid-Viewer.exe');
const port = 47937;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function send(action, args = {}) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1');
    let buffer = '';
    socket.on('error', reject);
    socket.setTimeout(5000, () => socket.destroy(new Error('Viewer command timed out')));
    socket.on('connect', () => socket.write(JSON.stringify({ action, ...args }) + '\n'));
    socket.on('data', chunk => {
      buffer += chunk;
      if (!buffer.includes('\n')) return;
      socket.destroy();
      try { resolve(JSON.parse(buffer.split('\n')[0])); } catch (error) { reject(error); }
    });
  });
}
async function check(action, args) {
  const reply = await send(action, args);
  assert.equal(reply.ok, true, reply.message || action);
  return reply;
}
async function loaded() {
  for (let i = 0; i < 400; i++) {
    const state = await send('status').catch(() => null);
    if (state?.state === 'error') throw Error(state.message);
    if (state?.state === 'loaded') return;
    await sleep(250);
  }
  throw Error('Factory failed to load');
}
function near(actual, expected, message) {
  assert.ok(Array.isArray(actual), message + ': ' + actual);
  actual.forEach((x, i) => assert.ok(Math.abs(x - expected[i]) < 0.002, message + ': ' + actual + ' vs ' + expected));
}
async function drag(pixels) {
  await sleep(300);
  return check('uniform-scale-test-pointer', { progress: pixels });
}
async function event(action, id) {
  const updates = (await check('drain')).events.filter(row => row.action === action && (!id || row.id === id));
  assert.ok(updates.length, 'Missing saved event: ' + action);
  return JSON.parse(updates.at(-1).value);
}
(async () => {
  const scene = JSON.parse(fs.readFileSync(JSON.parse(fs.readFileSync(manifest)).scenes.find(s => s.index === 533).metadata));
  const byId = new Map(scene.objects.map(row => [row.transform, row]));
  const lid = scene.objects.find(row => /^container_supplyBox_opened_Cap$/i.test(row.name) && byId.has(row.parent) &&
    row.components?.some(c => c.script === 'LootableContainer'));
  assert.ok(lid, 'Expected a real native multi-part crate');
  const crate = byId.get(lid.parent), prefix = scene.sceneIndex + ':', key = prefix + crate.transform, lidKey = prefix + lid.transform;
  const origPack = { id: 'uniform-scale-test', name: 'Uniform Scale Test', mapId: 'factory4_day', points: [], groups: [], worldModifications: [], addedEnvironment: [] };
  const viewer = spawn(exe, ['-batchmode', '-screen-width', '1200', '-screen-height', '720', '-logFile', log], {
    cwd: path.dirname(exe), stdio: 'ignore', windowsHide: true,
    env: { ...process.env, SPT_RAID_VIEWER_PORT: String(port), SPT_RAID_VIEWER_TEST_INPUT: '1' }
  });
  try {
    for (let i = 0; i < 120; i++) {
      if ((await send('status').catch(() => null))?.ok) break;
      await sleep(250);
    }
    await check('load', { path: manifest });
    await loaded();
    const lidBefore = await check('native-select', { id: lidKey });
    const before = await check('native-select', { id: key });
    assert.equal(before.nativeCanTransform, true);
    await check('native-focus');
    await check('mode', { kind: 'scale' });
    await check('drain');
    near((await drag(0)).nativeLocalScale, before.nativeLocalScale, 'A click alone does not resize');
    assert.ok(!(await check('drain')).events.some(row => row.action === 'world-change'), 'A click must not mark the pack dirty');
    const grow = await drag(160);
    near(grow.nativeLocalScale, before.nativeLocalScale.map(x => 2 * x), 'Whole native crate doubles uniformly');
    near(grow.nativeBoundsSize, before.nativeBoundsSize.map(x => 2 * x), 'Whole crate world bounds double, including the lid');
    near(grow.nativeLocalPosition, before.nativeLocalPosition, 'Scaling must not translate the crate');
    const changed = await event('world-change');
    assert.equal(changed.transform, crate.transform, 'Only the verified root is authored');
    near(changed.scale, grow.nativeLocalScale, 'Serialized world modification preserves uniform scale');
    const lidAfter = await check('native-select', { id: lidKey });
    near(lidAfter.nativeLocalScale, lidBefore.nativeLocalScale, 'Do not directly scale the lid');
    near(lidAfter.nativeLocalPosition, lidBefore.nativeLocalPosition, 'Lid keeps its local attachment');
    assert.equal(lidAfter.gizmoActive, false, 'Do not show a separate scale handle for the lid');
    await check('world-reset-pending');
    await check('pack-snapshot', { payload: JSON.stringify({ ...origPack, worldModifications: [{
      ...changed, scale: [before.nativeLocalScale[0] * 4, ...before.nativeLocalScale.slice(1)]
    }] }) });
    await check('native-select', { id: key });
    await check('native-focus');
    near((await drag(-160)).nativeLocalScale, before.nativeLocalScale.map(x => x * .5), 'Resizing a previously stretched crate restores native proportions');
    await check('world-reset-pending');
    await check('pack-snapshot', { payload: JSON.stringify(origPack) });
    const cloned = await check('container-clone', { id: lidKey });
    assert.equal(cloned.addedSelectedContainer, 1);
    const id = cloned.selectedAddedId;
    const clone = await event('environment-add', id);
    await check('mode', { kind: 'scale' });
    const resized = await drag(160);
    near(resized.selectedAddedPosition, cloned.selectedAddedPosition, 'Resizing a clone must not translate it');
    const doubled = await event('environment-set', id);
    near(doubled.scale, [2, 2, 2], 'Clone saves a uniform source-relative multiplier');
    assert.equal(doubled.visualTransform, clone.visualTransform);
    await drag(-160);
    near((await event('environment-set', id)).scale, [1, 1, 1], 'Clone shrinks back to the native size');
    await drag(640);
    near((await event('environment-set', id)).scale, [3, 3, 3], 'Clone stops at the in-raid maximum');
    await drag(-960);
    near((await event('environment-set', id)).scale, [.25, .25, .25], 'Clone stops at the in-raid minimum');
    const mapRoot = path.join(process.env.APPDATA || '', 'spt-generation-tool/raid-editor/maps/bigmap');
    const cached = process.env.CRATE_TEST_MANIFEST || path.join(mapRoot, JSON.parse(fs.readFileSync(path.join(mapRoot, 'current.json'))).folder, 'manifest.json');
    const customs = JSON.parse(fs.readFileSync(cached, 'utf8'));
    const scene8 = customs.scenes.find(s => s.index === 8 && fs.existsSync(s.metadata));
    assert.ok(scene8, 'The verified Customs cache needs scene 8');
    const scene8Objects = JSON.parse(fs.readFileSync(scene8.metadata)).objects;
    const donor = scene8Objects.find(row => row.transform === '53888' && row.components?.some(c => c.pathId === '180782'));
    assert.ok(donor, 'Expected the user-reported native Customs crate donor');
    const subset = path.join(root, '.test-output/raid-supply-crate-scene-smoke.json');
    fs.writeFileSync(subset, JSON.stringify({ ...customs, scenes: [scene8] }));
    await check('unload');
    await check('load', { path: subset });
    await loaded();
    await check('pack-snapshot', { payload: JSON.stringify({ ...origPack, mapId: 'bigmap' }) });
    const exact = await check('container-clone', { id: '8:' + donor.transform });
    const crateId = exact.selectedAddedId;
    const crateEntry = await event('environment-add', crateId);
    assert.equal((await check('supply-crate-test', { id: crateId })).addedSelectedCrateType, 'medical', 'Existing copy defaults to its actual donor type');
    let persisted;
    for (const kind of ['technical', 'medical', 'ration']) {
      assert.equal((await check('supply-crate-test', { id: crateId, kind })).addedSelectedCrateType, kind);
      persisted = await event('environment-set', crateId);
      assert.equal(persisted.container.crateType, kind);
      assert.equal(persisted.container.componentPathId, '180782');
      assert.equal(persisted.visualTransform, crateEntry.visualTransform);
      near(persisted.position, exact.selectedAddedPosition, 'Changing crate type preserves position');
      near(persisted.scale, [1, 1, 1], 'Changing crate type preserves size');
    }
    await check('world-reset-pending');
    await check('pack-snapshot', { payload: JSON.stringify({ ...origPack, mapId: 'bigmap', addedEnvironment: [persisted] }) });
    assert.equal((await check('supply-crate-test', { id: crateId })).addedSelectedCrateType, 'ration', 'Choice survives reloading the saved draft');
    console.log(JSON.stringify({ crate: crate.name, lid: lid.name, nativeBounds: before.nativeBoundsSize, doubledBounds: grow.nativeBoundsSize, savedCloneScale: doubled.scale, customsOriginalType: 'medical', persistedType: persisted.container.crateType }));
  } finally { viewer.kill(); }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });

