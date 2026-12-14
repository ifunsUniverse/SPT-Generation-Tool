const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const exe = path.join(root, 'raid-viewer-unity/Build/SPT-Raid-Viewer.exe');
const manifest = path.join(root, '.test-output/raid-0234-factory/manifest.json');
const output = path.join(root, '.test-output/raid-zone-gizmo');
const port = 47625;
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
  assert.ok(fs.existsSync(manifest), 'Factory test cache is missing');
  const viewer = spawn(exe, ['-popupwindow', '-screen-width', '1200', '-screen-height', '720', '-logFile', path.join(output, 'viewer.log')], {
    cwd: path.dirname(exe), stdio: 'ignore', windowsHide: true, env: { ...process.env, SPT_RAID_VIEWER_PORT: String(port) }
  });
  try {
    await until(async () => (await command({ action: 'status' })).ok, 30000);
    assert.equal((await command({ action: 'load', path: manifest })).ok, true);
    const ready = await until(async () => { const state = await command({ action: 'status' }); return state.state === 'loaded' ? state : null; });
    const id = '04000000000000000000000000000001';
    const position = ready.cameraPosition.map((value, axis) => value + ready.cameraForward[axis] * 5);
    const point = { id, kind: 'zone', name: 'Opacity test zone', sourceId: '', enabled: true, position, rotation: [0, 0, 0], scale: [3, 3, 3], dimensions: [3, 3, 3], probability: 100,
      behavior: { preset: 'hold', speed: 'walk', idleMin: 2, idleMax: 5, maxExcursion: 10, returnToZone: true, leaveForCombat: true, resumeAfterCombat: true }, patrolPoints: [], patrolMode: 'loop', notes: '' };
    assert.equal((await command({ action: 'pack-snapshot', payload: JSON.stringify({ id: 'test', name: 'Visual smoke', mapId: 'factory4_day', selectedId: id, dirty: true, points: [point], groups: [] }) })).ok, true);
    assert.equal((await command({ action: 'marker', id, kind: 'zone', name: point.name, position, rotation: point.rotation, scale: point.scale })).ok, true);
    await command({ action: 'select-marker', id });
    const screenshot = path.join(output, 'zone-opacity-and-arrows.png');
    assert.equal((await command({ action: 'screenshot', path: screenshot })).ok, true);
    await until(() => fs.existsSync(screenshot), 15000);
    assert.equal((await command({ action: 'mode', kind: 'scale' })).ok, true);
    const scaleScreenshot = path.join(output, 'zone-scale-center.png');
    assert.equal((await command({ action: 'screenshot', path: scaleScreenshot })).ok, true);
    await until(() => fs.existsSync(scaleScreenshot), 15000);
    console.log(JSON.stringify({ objects: ready.objects, screenshot, scaleScreenshot }));
  } finally { viewer.kill(); }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
