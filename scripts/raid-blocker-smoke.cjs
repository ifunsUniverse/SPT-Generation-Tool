const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const exe = path.join(root, 'raid-viewer-unity/Build/SPT-Raid-Viewer.exe');
const manifest = path.join(root, '.test-output/raid-0234-factory/manifest.json');
const port = 47633;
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
  const started = Date.now();
  while (Date.now() - started < timeout) {
    try { const found = await check(); if (found) return found; } catch { /* viewer is starting */ }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error('Viewer did not become ready');
}
(async () => {
  const cache = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  assert.ok(cache.scenes.every(scene => JSON.parse(fs.readFileSync(scene.metadata, 'utf8')).schemaVersion === 3));
  const areaScene = cache.scenes.find(scene => scene.index === 527);
  const areaGeometry = JSON.parse(fs.readFileSync(areaScene.path, 'utf8'));
  const areaIndex = JSON.parse(fs.readFileSync(areaScene.metadata, 'utf8'));
  const geometryTransforms = new Set(areaGeometry.transforms.map(item => item.id));
  const colliderOnly = areaIndex.objects.find(item => !geometryTransforms.has(item.transform) &&
    item.components.some(part => part.type === 'BoxCollider' && !part.isTrigger));
  assert.ok(colliderOnly, 'Factory needs an indexed collider-only object for this smoke test');
  const viewer = spawn(exe, ['-popupwindow', '-screen-width', '1920', '-screen-height', '1080',
    '-logFile', path.join(root, '.test-output/raid-blocker-smoke.log')], {
    cwd: path.dirname(exe), stdio: 'ignore', windowsHide: true,
    env: { ...process.env, SPT_RAID_VIEWER_PORT: String(port) }
  });
  try {
    await until(async () => (await command({ action: 'status' })).ok, 30000);
    await command({ action: 'load', path: manifest });
    const loaded = await until(async () => { const result = await command({ action: 'status' }); return result.state === 'loaded' ? result : null; });
    assert.ok(loaded.nativeObjects > 100000, `Expected collider-only metadata, received ${loaded.nativeObjects}`);
    await command({ action: 'blocker-scan', kind: 'full' });
    const scanned = await until(async () => {
      const result = await command({ action: 'status' });
      return !result.blockerScanRunning && result.blockerScanMs > 0 ? result : null;
    });
    assert.ok(scanned.blockerResults > 1000, `Expected authentic collider metadata, received ${scanned.blockerResults}`);
    assert.equal(scanned.blockerTriggers, 0, 'Default scan must exclude triggers');
    const zoneId = '04000000000000000000000000000005';
    await command({ action: 'pack-snapshot', payload: JSON.stringify({ id: 'test', name: 'Area scan', mapId: 'factory4_day',
      points: [{ id: zoneId, kind: 'zone', name: 'Small scan area', position: [0, 0, 0],
        rotation: [0, 0, 0], dimensions: [10, 10, 10], scale: [1, 1, 1], enabled: true }], groups: [] }) });
    await command({ action: 'blocker-scan', kind: 'area', id: zoneId });
    const area = await until(async () => { const result = await command({ action: 'status' });
      return !result.blockerScanRunning && result.blockerScanMs > 0 && result.blockerResults < scanned.blockerResults ? result : null; });
    assert.ok(area.blockerResults < scanned.blockerResults, 'Bounded area scan must exclude out-of-area components');
    const selected = await command({ action: 'native-select', id: `${areaScene.index}:${colliderOnly.transform}` });
    assert.equal(selected.nativeSelectedKey, `${areaScene.index}:${colliderOnly.transform}`);
    const screenshot = path.join(root, '.test-output/raid-blocker-smoke.png');
    fs.rmSync(screenshot, { force: true });
    await new Promise(resolve => setTimeout(resolve, 1500));
    await command({ action: 'screenshot', path: screenshot });
    await until(() => fs.existsSync(screenshot) && fs.statSync(screenshot).size > 10000, 15000);
    await new Promise(resolve => setTimeout(resolve, 1500));
    const memoryMB = Number(execFileSync('powershell', ['-NoProfile', '-Command',
      `(Get-Process -Id ${viewer.pid}).WorkingSet64 / 1MB`], { encoding: 'utf8' }).trim());
    const cleared = await command({ action: 'blocker-clear' });
    assert.equal(cleared.blockerResults, 0);
    console.log(JSON.stringify({ nativeObjects: loaded.nativeObjects, scanResults: scanned.blockerResults,
      invisibleCandidates: scanned.blockerInvisible, colliderOnlySelected: selected.nativeSelectedKey,
      scanMs: scanned.blockerScanMs, areaResults: area.blockerResults, memoryMB, screenshot }));
  } finally { viewer.kill(); }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
