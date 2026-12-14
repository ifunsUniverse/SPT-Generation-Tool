const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const exe = path.join(root, 'raid-viewer-unity/Build/SPT-Raid-Viewer.exe');
const manifest = path.join(root, '.test-output/raid-0234-factory/manifest.json');
const output = path.join(root, '.test-output/raid-loot-catalog');
const port = 47628;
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
  const started = Date.now();
  while (Date.now() - started < timeout) {
    try { const value = await check(); if (value) return value; } catch { /* viewer starting */ }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error('Viewer did not become ready');
}

(async () => {
  assert.ok(fs.existsSync(manifest), 'Factory cache is required');
  const viewer = spawn(exe, ['-popupwindow', '-screen-width', '1200', '-screen-height', '720', '-logFile', path.join(output, 'viewer.log')], {
    cwd: path.dirname(exe), stdio: 'ignore', windowsHide: true, env: { ...process.env, SPT_RAID_VIEWER_PORT: String(port) }
  });
  try {
    await until(async () => (await command({ action: 'status' })).ok, 30000);
    assert.equal((await command({ action: 'load', path: manifest })).ok, true);
    await until(async () => (await command({ action: 'status' })).state === 'loaded');
    const id = '04000000000000000000000000000003';
    const point = { id, kind: 'loot', name: 'Catalog test', sourceId: '', enabled: true,
      position: [0, 50, -21], rotation: [0, 0, 0], scale: [1, 1, 1], probability: 100,
      gravity: false, snapDistance: 3, minQuantity: 1, maxQuantity: 1 };
    assert.equal((await command({ action: 'marker', id, kind: 'loot', name: point.name, position: point.position, rotation: point.rotation, scale: point.scale })).ok, true);
    assert.equal((await command({ action: 'pack-snapshot', payload: JSON.stringify({ id: 'test', name: 'Catalog smoke', mapId: 'factory4_day', selectedId: id, dirty: true, points: [point], groups: [] }) })).ok, true);
    const catalog = { categories: [{ id: 'medical', name: 'Medical supplies' }, { id: 'valuables', name: 'Valuables & jewelry' }],
      items: [{ id: '5c0530ee86f774697952d952', name: 'LEDX Skin Transilluminator', category: 'medical', internalTemplate: false },
        { id: '59faff1d86f7746c51718c9c', name: 'Physical bitcoin', category: 'valuables', internalTemplate: false },
        { id: '5af0534a86f7743b6f354284', name: 'Ophthalmoscope', category: 'medical', internalTemplate: false }], bots: [] };
    assert.equal((await command({ action: 'catalog-snapshot', payload: JSON.stringify(catalog) })).ok, true);
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAOElEQVR4nO3QQREAMAgDQYp/C+jgVW1lqoLPxsBl9tyuF4vLzbgDBAgQIECAAAECBAgQIECAwBcYcR8DUFzIwbwAAAAASUVORK5CYII=';
    assert.equal((await command({ action: 'catalog-icons', payload: JSON.stringify({ icons: catalog.items.map(item => ({ id: item.id, dataUrl: png })) }) })).ok, true);
    assert.equal((await command({ action: 'item-browser-open', id, kind: 'multiple' })).ok, true);
    const screenshot = path.join(output, 'multiple-items.png');
    assert.equal((await command({ action: 'screenshot', path: screenshot })).ok, true);
    await until(() => fs.existsSync(screenshot), 15000);
    assert.ok(fs.statSync(screenshot).size > 10000, 'Catalog screenshot must contain rendered UI');
    console.log(JSON.stringify({ screenshot, items: catalog.items.length, categories: catalog.categories.length }));
  } finally { viewer.kill(); }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
