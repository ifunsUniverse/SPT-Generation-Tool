const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const exe = path.join(root, 'raid-viewer-unity/Build/SPT-Raid-Viewer.exe');
const manifest = path.join(root, '.test-output/raid-0234-factory/manifest.json');
const output = path.join(root, '.test-output/raid-native-selection');
const port = 47627;
fs.mkdirSync(output, { recursive: true });

function command(data) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1');
    let response = '';
    socket.setTimeout(30000);
    socket.on('connect', () => socket.write(JSON.stringify(data) + '\n'));
    socket.on('data', chunk => { response += chunk; if (response.includes('\n')) socket.end(); });
    socket.on('end', () => { try { resolve(JSON.parse(response.trim())); } catch (error) { reject(error); } });
    socket.on('error', reject);
    socket.on('timeout', () => socket.destroy(new Error('Viewer timed out')));
  });
}
async function until(check, timeout = 180000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try { const value = await check(); if (value) return value; } catch { /* viewer starting */ }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error('Viewer did not become ready');
}

(async () => {
  const cache = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  assert.ok(cache.scenes.every(scene => fs.existsSync(scene.metadata)), 'Native metadata sidecars are required');
  const door = JSON.parse(fs.readFileSync(cache.scenes.find(scene => scene.index === 530).metadata, 'utf8'));
  const target = door.objects.find(item => item.components?.some(component => component.script === 'Door'));
  assert.ok(target, 'An actual native Door component is required for the selection test');
  const key = `${door.sceneIndex}:${target.transform}`;
  let doorPartPicked = '';
  const viewer = spawn(exe, ['-popupwindow', '-screen-width', '1200', '-screen-height', '720', '-logFile', path.join(output, 'viewer.log')], {
    cwd: path.dirname(exe), stdio: 'ignore', windowsHide: true, env: { ...process.env, SPT_RAID_VIEWER_PORT: String(port) }
  });
  try {
    await until(async () => (await command({ action: 'status' })).ok, 30000);
    const loadStarted = Date.now();
    assert.equal((await command({ action: 'load', path: manifest })).ok, true);
    const loaded = await until(async () => { const state = await command({ action: 'status' }); return state.state === 'loaded' ? state : null; });
    const loadSeconds = Math.round((Date.now() - loadStarted) / 1000);
    const processMemoryMB = Number(execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${viewer.pid}).WorkingSet64 / 1MB`], { encoding: 'utf8' }).trim());
    assert.ok(loaded.nativeObjects > 50000, `Expected native objects, received ${loaded.nativeObjects}`);
    assert.equal(loaded.interactionMode, 'placement');
    const selected = await command({ action: 'native-select', id: key });
    assert.equal(selected.interactionMode, 'environment');
    assert.equal(selected.nativeSelectedKey, key);
    assert.equal((await command({ action: 'native-focus' })).ok, true);
    const childPick = await command({ action: 'native-pick', position: [0.5, 0.5], kind: 'exact' });
    const childKey = childPick.nativeSelectedKey;
    const childTransform = childKey?.split(':')[1];
    const childRecord = door.objects.find(item => item.transform === childTransform);
    assert.ok(childRecord && childKey !== key, `Exact pick should hit a door part, received ${childKey}`);
    const parents = new Map(door.objects.map(item => [item.transform, item.parent]));
    let ancestor = childTransform; while (ancestor && ancestor !== target.transform) ancestor = parents.get(ancestor);
    assert.equal(ancestor, target.transform, `${childRecord.name} must be part of ${target.name}`);
    const rootPick = await command({ action: 'native-pick', position: [0.5, 0.5] });
    assert.equal(rootPick.nativeSelectedKey, key, `Clicking ${childRecord.name} must select the door root ${target.name}`);
    doorPartPicked = childRecord.name;
    const component = target.components.find(entry => entry.door);
    assert.ok(component?.door && !component.door.keepRotation && component.door.operatable);
    const change = { id: '04000000000000000000000000000003', sourceHash: door.sourceHash, sourceFile: door.sourceFile,
      sceneIndex: door.sceneIndex, transform: target.transform, interactiveId: component.door.id,
      opening: 'open', lockState: '', alias: target.name, enabled: true };
    const basePack = { id: 'test', name: 'World preview smoke', mapId: 'factory4_day', selectedId: '', dirty: true, points: [], groups: [] };
    const opened = await command({ action: 'pack-snapshot', payload: JSON.stringify({ ...basePack, worldModifications: [change] }) });
    assert.equal(opened.worldModifications, 1);
    const angle = Math.abs(opened.nativeLocalRotation[2] - selected.nativeLocalRotation[2]);
    assert.ok(Math.min(angle, 360 - angle) > 60, `Door opening did not change its native axis: ${selected.nativeLocalRotation} -> ${opened.nativeLocalRotation}`);
    assert.equal((await command({ action: 'native-focus' })).ok, true);
    const screenshot = path.join(output, 'factory-door-selection.png');
    fs.rmSync(screenshot, { force: true });
    assert.equal((await command({ action: 'screenshot', path: screenshot })).ok, true);
    await until(() => fs.existsSync(screenshot), 15000);
    const lockKey = component.door.keyId || '5780cf7f2459777de4559322';
    await command({ action: 'catalog-snapshot', payload: JSON.stringify({ items: [{ id: lockKey, name: 'Smoke test key', category: 'keys', keyType: 'mechanical', internalTemplate: false }], bots: [], categories: [] }) });
    const locked = await command({ action: 'pack-snapshot', payload: JSON.stringify({ ...basePack, worldModifications: [{ ...change, opening: 'closed', lockState: 'locked', requiredKeyId: lockKey }] }) });
    const lockedAngle = Math.abs(locked.nativeLocalRotation[2] - selected.nativeLocalRotation[2]);
    assert.ok(Math.min(lockedAngle, 360 - lockedAngle) < 1, 'A locked door override must preview closed');
    await command({ action: 'native-select', id: key });
    const lockedShot = path.join(output, 'factory-door-locked.png');
    fs.rmSync(lockedShot, { force: true });
    await command({ action: 'screenshot', path: lockedShot });
    await until(() => fs.existsSync(lockedShot), 15000);
    const closed = await command({ action: 'pack-snapshot', payload: JSON.stringify({ ...basePack, worldModifications: [] }) });
    assert.equal(closed.worldModifications, 0);
    const restoredAngle = Math.abs(closed.nativeLocalRotation[2] - selected.nativeLocalRotation[2]);
    assert.ok(Math.min(restoredAngle, 360 - restoredAngle) < 1, 'Removing the modification must restore the original door pose');
    assert.ok(loaded.sceneTemplates > 0, 'Expected usable static scene templates');
    const [sourceSceneIndex, sourceTransform] = loaded.sampleSceneTemplate.split(':');
    const sourceScene = JSON.parse(fs.readFileSync(cache.scenes.find(scene => String(scene.index) === sourceSceneIndex).metadata, 'utf8'));
    const staticSource = sourceScene.objects.find(item => item.transform === sourceTransform);
    assert.ok(staticSource, 'Expected an authentic static scene object');
    const staticSelected = await command({ action: 'native-select', id: loaded.sampleSceneTemplate });
    assert.equal(staticSelected.nativeCanTransform, true);
    assert.ok(staticSelected.nativeVisibleRenderers > 0);
    const staticChange = { id: '04000000000000000000000000000006', sourceHash: sourceScene.sourceHash,
      sourceFile: sourceScene.sourceFile, sceneIndex: sourceScene.sceneIndex, transform: staticSource.transform,
      interactiveId: '', opening: '', lockState: '', alias: staticSource.name, enabled: true,
      objectState: 'removed', scope: 'selected' };
    const removedStatic = await command({ action: 'pack-snapshot', payload: JSON.stringify({ ...basePack,
      worldModifications: [staticChange] }) });
    assert.equal(removedStatic.nativeVisibleRenderers, 0, 'Removed static source should hide its own rendered geometry');
    const movedPosition = [...staticSelected.nativeLocalPosition]; movedPosition[0] += 1;
    const movedStatic = await command({ action: 'pack-snapshot', payload: JSON.stringify({ ...basePack,
      worldModifications: [{ ...staticChange, objectState: '', position: movedPosition }] }) });
    assert.ok(Math.abs(movedStatic.nativeLocalPosition[0] - movedPosition[0]) < .01, 'Static source should move in local coordinates');
    const resetStatic = await command({ action: 'pack-snapshot', payload: JSON.stringify({ ...basePack,
      worldModifications: [] }) });
    assert.equal(resetStatic.nativeVisibleRenderers, staticSelected.nativeVisibleRenderers);
    assert.ok(Math.abs(resetStatic.nativeLocalPosition[0] - staticSelected.nativeLocalPosition[0]) < .01,
      'Clearing the modification must restore the source transform');
    const containerScene = JSON.parse(fs.readFileSync(cache.scenes.find(scene => scene.index === 533).metadata, 'utf8'));
    const searchable = containerScene.objects.filter(item => item.components?.some(part => part.script === 'LootableContainer'));
    assert.ok(loaded.cloneableLootContainers > 0, 'Expected verified native loot container sources');
    async function cloneMatching(name) {
      for (const item of searchable.filter(item => item.name.includes(name))) {
        const before = (await command({ action: 'status' })).addedEnvironment;
        const result = await command({ action: 'container-clone', id: `533:${item.transform}` });
        if (result.addedEnvironment === before + 1) return result;
      }
      throw new Error(`No cloneable ${name} source in the Factory cache`);
    }
    const safeClone = await cloneMatching('safe_01');
    const bagClone = await cloneMatching('scontainer_bag_sport');
    assert.notEqual(safeClone.selectedAddedId, bagClone.selectedAddedId, 'Containers need independent placement IDs');
    assert.equal(bagClone.addedEnvironment, 2);
    const separation = Math.hypot(...bagClone.selectedAddedPosition.map((coordinate, axis) =>
      coordinate - bagClone.cameraPosition[axis]));
    assert.ok(Math.abs(separation - 4) < .01, 'Container should appear four metres in front of the camera');
    await command({ action: 'world-reset-pending' });
    assert.equal((await command({ action: 'pack-snapshot', payload: JSON.stringify({ ...basePack,
      worldModifications: [], addedEnvironment: [] }) })).addedEnvironment, 0);
    const added = { id: '04000000000000000000000000000004', name: 'Case shower copy',
      sourceHash: sourceScene.sourceHash, sourceFile: sourceScene.sourceFile, sceneIndex: sourceScene.sceneIndex,
      transform: staticSource.transform, position: [42, 2, 8], rotation: [0, 0, 0], scale: [1, 1, 1], enabled: true };
    const withAdded = await command({ action: 'pack-snapshot', payload: JSON.stringify({ ...basePack,
      worldModifications: [], addedEnvironment: [added] }) });
    assert.equal(withAdded.addedEnvironment, 1,
      `Added environment object should instantiate from the native scene source: ${withAdded.lastDiagnostic}`);
    const vanilla = await command({ action: 'pack-snapshot', payload: JSON.stringify({ ...basePack,
      worldModifications: [], addedEnvironment: [] }) });
    assert.equal(vanilla.addedEnvironment, 0, 'Vanilla snapshot should clear added objects');
    const restored = await command({ action: 'interaction-mode', kind: 'placement' });
    assert.equal(restored.interactionMode, 'placement');
    assert.ok(!restored.nativeSelectedKey);
    console.log(JSON.stringify({ nativeObjects: loaded.nativeObjects, selectedKey: key, doorPartPicked, originalRotation: selected.nativeLocalRotation,
      openedRotation: opened.nativeLocalRotation, restoredRotation: closed.nativeLocalRotation,
      addedAndCleared: [withAdded.addedEnvironment, vanilla.addedEnvironment],
      staticRemovalRestored: resetStatic.nativeVisibleRenderers,
      cloneableLootContainers: loaded.cloneableLootContainers, safeAndBagCloned: bagClone.addedEnvironment,
      screenshot, loadSeconds, processMemoryMB }));
  } finally { viewer.kill(); }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
