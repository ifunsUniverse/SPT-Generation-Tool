const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const exe = process.env.SPT_TEST_VIEWER || path.join(root, 'raid-viewer-unity/Build/SPT-Raid-Viewer.exe');
const map = path.join(root, '.test-output/raid-0234-factory/manifest.json');
const item = path.join(process.env.APPDATA || '', 'spt-generation-tool/raid-editor/item-previews/cef19719b73d8fda19d56b2c/item.json');
const output = path.join(root, '.test-output/raid-item-preview');
const port = Number(process.env.SPT_TEST_PORT || 47626);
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
function closeTo(actual, expected, tolerance = .15) {
  assert.ok(actual.every((value, axis) => Math.abs(value - expected[axis]) < tolerance),
    `Preview ${actual} differs from marker ${expected}`);
}

(async () => {
  assert.ok(fs.existsSync(map) && fs.existsSync(item), 'Factory cache and cached LEDX preview are required');
  const viewer = spawn(exe, ['-popupwindow', '-screen-width', '1200', '-screen-height', '720', '-logFile', path.join(output, 'viewer.log')], {
    cwd: path.dirname(exe), stdio: 'ignore', windowsHide: true, env: { ...process.env, SPT_RAID_VIEWER_PORT: String(port) }
  });
  try {
    await until(async () => (await command({ action: 'status' })).ok, 30000);
    assert.equal((await command({ action: 'load', path: map })).ok, true);
    const ready = await until(async () => { const state = await command({ action: 'status' }); return state.state === 'loaded' ? state : null; });
    assert.equal((await command({ action: 'set-camera', position: [0, 50, -25], rotation: [0, 0, 0] })).ok, true);
    const camera = await command({ action: 'status' });
    const id = '04000000000000000000000000000002';
    const position = camera.cameraPosition.map((value, axis) => value + camera.cameraForward[axis] * 4);
    const point = { id, kind: 'loot', name: 'LEDX preview test', sourceId: '5c0530ee86f774697952d952', enabled: true,
      position, rotation: [0, 0, 0], scale: [1, 1, 1], probability: 100, gravity: false, snapDistance: 3, minQuantity: 1, maxQuantity: 1 };
    assert.equal((await command({ action: 'marker', id, kind: 'loot', name: point.name, position, rotation: point.rotation, scale: point.scale })).ok, true);
    assert.equal((await command({ action: 'pack-snapshot', payload: JSON.stringify({ id: 'test', name: 'Preview smoke', mapId: 'factory4_day', selectedId: id, dirty: true, points: [point], groups: [] }) })).ok, true);
    assert.equal((await command({ action: 'preview-visibility', kind: 'show' })).ok, true);
    assert.equal((await command({ action: 'marker-visibility', kind: 'show' })).ok, true);
    assert.equal((await command({ action: 'item-preview', id, path: item })).ok, true);
    const loaded = await until(async () => { const status = await command({ action: 'status' }); return status.previewBoundsCenter?.length === 3 && !status.itemPreviewLoading ? status : null; }, 30000);
    closeTo(loaded.previewBoundsCenter, position);
    assert.equal(loaded.selectedMarkerVisible, false, 'Loaded item must replace the placeholder sphere');
    const moved = [position[0] + .35, position[1] + .1, position[2] + .1];
    assert.equal((await command({ action: 'marker', id, kind: 'loot', name: point.name, position: moved, rotation: point.rotation, scale: point.scale })).ok, true);
    const afterMove = await command({ action: 'status' });
    closeTo(afterMove.previewBoundsCenter, moved);
    const screenshot = path.join(output, 'ledx-at-marker.png');
    fs.rmSync(screenshot, { force: true });
    assert.equal((await command({ action: 'screenshot', path: screenshot })).ok, true);
    await until(() => fs.existsSync(screenshot), 15000);
    assert.equal((await command({ action: 'mode', kind: 'rotate' })).ok, true);
    const rotateScreenshot = path.join(output, 'ledx-rotate-view.png');
    fs.rmSync(rotateScreenshot, { force: true });
    assert.equal((await command({ action: 'screenshot', path: rotateScreenshot })).ok, true);
    await until(() => fs.existsSync(rotateScreenshot), 15000);
    assert.equal((await command({ action: 'mode', kind: 'scale' })).ok, true);
    const scaleScreenshot = path.join(output, 'ledx-scale-view.png');
    fs.rmSync(scaleScreenshot, { force: true });
    assert.equal((await command({ action: 'screenshot', path: scaleScreenshot })).ok, true);
    await until(() => fs.existsSync(scaleScreenshot), 15000);
    assert.equal((await command({ action: 'gizmo-visibility', kind: 'hide' })).ok, true);
    const clearScreenshot = path.join(output, 'ledx-clear-view.png');
    fs.rmSync(clearScreenshot, { force: true });
    assert.equal((await command({ action: 'screenshot', path: clearScreenshot })).ok, true);
    await until(() => fs.existsSync(clearScreenshot), 15000);
    assert.equal((await command({ action: 'inspector-tab', kind: 'pool' })).ok, true);
    const poolScreenshot = path.join(output, 'loot-pool-inspector.png');
    fs.rmSync(poolScreenshot, { force: true });
    assert.equal((await command({ action: 'screenshot', path: poolScreenshot })).ok, true);
    await until(() => fs.existsSync(poolScreenshot), 15000);
    assert.equal((await command({ action: 'catalog-snapshot', payload: JSON.stringify({ items: [{ id: point.sourceId, name: 'LEDX Skin Transilluminator', internalTemplate: false }], bots: [] }) })).ok, true);
    point.itemPool = [{ sourceId: point.sourceId, weight: 100, enabled: true }];
    assert.equal((await command({ action: 'pack-snapshot', payload: JSON.stringify({ id: 'test', name: 'Preview smoke', mapId: 'factory4_day', selectedId: id, dirty: true, points: [point], groups: [] }) })).ok, true);
    const weightedScreenshot = path.join(output, 'loot-weighted-inspector.png');
    fs.rmSync(weightedScreenshot, { force: true });
    assert.equal((await command({ action: 'screenshot', path: weightedScreenshot })).ok, true);
    await until(() => fs.existsSync(weightedScreenshot), 15000);
    const id2 = '04000000000000000000000000000003';
    const id3 = '04000000000000000000000000000004';
    for (const [testId, x] of [[id2, 1], [id3, -1]]) {
      assert.equal((await command({ action: 'marker', id: testId, kind: 'loot', position: [x, 50, -21], scale: [1, 1, 1] })).ok, true);
    }
    assert.equal((await command({ action: 'item-preview', id: id2, path: item })).ok, true);
    const second = await until(async () => { const s = await command({ action: 'status' }); return s.visibleLootPreviews === 2 ? s : null; }, 10000);
    assert.equal(second.selectedId, id, 'Background model load must not steal selection');
    const deselected = await command({ action: 'select-marker', id: '' });
    assert.equal(deselected.selectedId, '');
    assert.equal(deselected.visibleLootPreviews, 2, 'Models remain visible with nothing selected');
    assert.equal((await command({ action: 'select-marker', id: id3 })).selectedMarkerVisible, true, 'Empty placement keeps fallback');
    assert.equal((await command({ action: 'select-marker', id: id2 })).selectedMarkerVisible, false, 'Another point retains its real item');
    assert.equal((await command({ action: 'preview-visibility', kind: 'hide' })).visibleLootPreviews, 0);
    assert.equal((await command({ action: 'status' })).selectedMarkerVisible, true, 'Hiding previews restores the sphere');
    assert.equal((await command({ action: 'preview-visibility', kind: 'show' })).visibleLootPreviews, 2);
    assert.equal((await command({ action: 'delete-marker', id: id2 })).visibleLootPreviews, 1);
    assert.equal((await command({ action: 'select-marker', id })).selectedMarkerVisible, false, 'Deleting another point leaves the first model alone');
    assert.equal((await command({ action: 'preview-state', id, kind: 'clear' })).selectedMarkerVisible, true);
    assert.equal((await command({ action: 'item-preview', id, path: item })).ok, true);
    assert.equal((await command({ action: 'clear-markers' })).visibleLootPreviews, 0, 'Reset cancels pending preview loads');
    console.log('PASS: two models, deselection, fallback, visibility, deletion, and reset.');
    console.log(JSON.stringify({ initial: loaded.previewBoundsCenter, moved: afterMove.previewBoundsCenter, screenshot, rotateScreenshot, scaleScreenshot, clearScreenshot, poolScreenshot, weightedScreenshot }));
  } finally { viewer.kill(); }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
