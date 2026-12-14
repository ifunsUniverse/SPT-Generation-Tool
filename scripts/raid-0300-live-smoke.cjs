const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const manifest = path.join(root, '.test-output', 'raid-0234-factory', 'manifest.json');
const executable = path.join(root, 'raid-viewer-unity', 'Build', 'SPT-Raid-Viewer.exe');
const output = path.join(root, '.test-output', 'raid-0300-live');
const port = 47623;
fs.mkdirSync(output, { recursive: true });

function command(input) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1');
    let data = '';
    socket.setTimeout(30000);
    socket.on('connect', () => socket.write(JSON.stringify(input) + '\n'));
    socket.on('data', chunk => { data += chunk; if (data.includes('\n')) socket.end(); });
    socket.on('end', () => { try { resolve(JSON.parse(data.trim())); } catch (error) { reject(error); } });
    socket.on('timeout', () => socket.destroy(new Error('Viewer command timed out')));
    socket.on('error', reject);
  });
}

async function until(check, timeout) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    try { const result = await check(); if (result) return result; } catch { /* viewer is starting */ }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error('Viewer did not reach the expected state in time.');
}

(async () => {
  assert.ok(fs.existsSync(manifest), 'Factory cache is required');
  const viewer = spawn(executable, ['-popupwindow', '-screen-width', '960', '-screen-height', '600', '-logFile', path.join(output, 'viewer.log')], {
    cwd: path.dirname(executable), stdio: 'ignore', windowsHide: true, env: { ...process.env, SPT_RAID_VIEWER_PORT: String(port) }
  });
  try {
    await until(async () => (await command({ action: 'status' })).ok, 30000);
    assert.equal((await command({ action: 'load', path: manifest })).ok, true);
    const ready = await until(async () => { const status = await command({ action: 'status' }); if (status.state === 'error') throw Error(status.message); return status.state === 'loaded' ? status : null; }, 180000);
    assert.ok(ready.objects > 0);
    await command({ action: 'create-marker', kind: 'zone' });
    const created = (await command({ action: 'drain' })).events.find(event => event.action === 'create');
    assert.ok(created, 'Zone creation must synchronize to Electron');
    const zone = JSON.parse(created.value);
    assert.equal(zone.kind, 'zone');
    assert.deepEqual(zone.dimensions, [10, 3, 10]);
    const expected = ready.cameraPosition.map((value, axis) => value + ready.cameraForward[axis] * 4);
    assert.ok(zone.position.every((value, axis) => Math.abs(value - expected[axis]) < .01));
    const selected = await command({ action: 'status' });
    assert.deepEqual(selected.selectedScale, [10, 3, 10]);
    const zoneShot = path.join(output, 'factory-zone.png');
    await command({ action: 'screenshot', path: zoneShot });
    await until(() => fs.existsSync(zoneShot), 15000);
    const loot = { id: '03000000000000000000000000000001', kind: 'loot', name: 'Float test', sourceId: 'ledx', enabled: true, gravity: false, snapDistance: 3, position: [0, 1000, 0], rotation: [0, 0, 0], scale: [1, 1, 1], probability: 100, minQuantity: 1, maxQuantity: 1 };
    await command({ action: 'pack-snapshot', payload: JSON.stringify({ id: 'test', name: 'Live smoke', mapId: 'factory4_day', selectedId: loot.id, dirty: true, points: [zone, loot], groups: [] }) });
    await command({ action: 'marker', id: loot.id, kind: 'loot', name: loot.name, position: loot.position, rotation: loot.rotation, scale: loot.scale });
    await command({ action: 'select-marker', id: loot.id });
    const snapped = await command({ action: 'snap-surface', id: loot.id, progress: 3 });
    assert.match(snapped.message, /No supporting surface/);
    assert.deepEqual((await command({ action: 'status' })).selectedPosition, loot.position);
    let supportSnap = null;
    for (const candidate of [ready.cameraPosition, ...[-5, 0, 5, 10].map(y => [ready.cameraPosition[0], y, ready.cameraPosition[2]]), [0, 12, -21], [0, 0, -21], [0, -5, -21], [0, -10, -21], [2, 0, -18], [0, 0, 0], [5, 0, 0], [10, 0, -20]]) {
      await command({ action: 'marker', id: loot.id, kind: 'loot', name: loot.name, position: candidate, rotation: loot.rotation, scale: loot.scale });
      const result = await command({ action: 'snap-surface', id: loot.id, progress: 10 });
      if (!/No supporting surface/.test(result.message)) { supportSnap = { from: candidate, to: result.selectedPosition }; break; }
    }
    assert.ok(supportSnap, 'Expected a nearby native Factory support surface');
    const nearby = [supportSnap.to[0], supportSnap.to[1] + 1, supportSnap.to[2]];
    await command({ action: 'marker', id: loot.id, kind: 'loot', name: loot.name, position: nearby, rotation: loot.rotation, scale: loot.scale });
    const closeSnap = await command({ action: 'snap-surface', id: loot.id, progress: 3 });
    assert.ok(closeSnap.selectedPosition?.length === 3, 'A surface within three metres must be snappable');
    assert.ok(Math.abs(closeSnap.selectedPosition[1] - supportSnap.to[1]) < .02);
    console.log(JSON.stringify({ map: 'Factory', objects: ready.objects, zoneCreatedAtFourMetres: true, zoneDimensions: selected.selectedScale, noSurfacePreservedPosition: true, supportSnap, closeSnap: closeSnap.selectedPosition, zoneShot }));
  } finally { viewer.kill(); }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
