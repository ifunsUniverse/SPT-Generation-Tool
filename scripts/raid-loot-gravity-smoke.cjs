const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const exe = process.env.SPT_TEST_VIEWER || path.join(root, 'raid-viewer-unity/Build/SPT-Raid-Viewer.exe');
const port = 47948;
const id = '040000000000000000000000000000a0';
const manifest = path.join(process.env.APPDATA, 'spt-generation-tool/raid-editor/item-previews/cef19719b73d8fda19d56b2c/item.json');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
function call(action, args = {}) {
  return new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1'); let text = '';
    s.on('error', reject); s.setTimeout(5000, () => s.destroy(new Error('Unity command timed out')));
    s.once('connect', () => s.write(JSON.stringify({ action, ...args }) + '\n'));
    s.on('data', chunk => {
      text += chunk; if (!text.includes('\n')) return; s.destroy();
      try { const reply = JSON.parse(text.split('\n')[0]); assert.equal(reply.ok, true, reply.message); resolve(reply); }
      catch (error) { reject(error); }
    });
  });
}
const control = (kind, position, progress) => call('loot-gravity-test', { kind, position, progress });
const close = (actual, expected, name) => assert.ok(Math.abs(actual - expected) < .025, name + ': ' + actual + ' vs ' + expected);
(async () => {
  const child = spawn(exe, ['-batchmode', '-logFile', path.join(root, '.test-output/loot-gravity-player.log')], {
    cwd: path.dirname(exe), windowsHide: true, stdio: 'ignore',
    env: { ...process.env, SPT_RAID_VIEWER_PORT: String(port), SPT_RAID_VIEWER_TEST_INPUT: '1' },
  });
  try {
    assert.ok(fs.existsSync(manifest), 'Needs a cached LEDX fixture');
    for (let i = 0; ; i++) { try { await call('status'); break; } catch (e) { if (i >= 60) throw e; await delay(200); } }
    await control('fixture');
    const point = { id, name: 'Gravity LEDX', kind: 'loot', gravity: true, enabled: true,
      position: [97, .005, 100], rotation: [0,0,0], scale: [1,1,1], snapDistance: 3 };
    await call('marker', point);
    await call('pack-snapshot', { payload: JSON.stringify({ id: 'test', mapId: 'factory4_day', selectedId: id, points: [point] }) });
    await call('preview-visibility', { kind: 'show' });
    await call('item-preview', { id, path: manifest });
    for (let i = 0; ; i++) {
      const s = await call('status');
      if (s.visibleLootPreviews === 1) break;
      if (i >= 80) throw new Error('No loot model: ' + s.lastDiagnostic);
      await delay(100);
    }
    const bottom = s => s.previewBoundsCenter[1] - s.previewBoundsSize[1] / 2;
    await control('begin', [97, 1.4, 100], 3);
    const floor = await control('move', [97, 1.4, 100]);
    close(bottom(floor), .005, 'Started on ground');
    close(floor.gizmoPosition[1], 1.4, 'Gizmo stays elevated');
    const table = await control('move', [101, 1.4, 100]);
    close(bottom(table), 1.005, 'Moves from floor onto mesh-only tabletop, ignoring trigger');
    close(table.selectedPosition[0], 101, 'Spawn follows handle horizontally');
    const upper = await control('move', [101, 2.1, 100]);
    close(bottom(upper), 1.755, 'Vertical-only motion moves onto upper shelf, not the roof');
    const lower = await control('move', [101, 1.45, 100]);
    close(bottom(lower), 1.005, 'Lowering beneath shelf picks tabletop again');
    const offTable = await control('move', [103.3, 1.45, 100]);
    close(bottom(offTable), .005, 'Moving off furniture goes back to the floor');
    const gap = await control('move', [114, 1.45, 100]);
    close(gap.selectedPosition[0], 103.3, 'Gap keeps last valid spawn');
    close(gap.gizmoPosition[0], 114, 'Floating handle still moves across gap');
    const again = await control('move', [101, 1.45, 100]);
    close(bottom(again), 1.005, 'Finds tabletop again after crossing gap');
    const released = await control('release');
    assert.deepEqual(released.selectedPosition, again.selectedPosition, 'Mouse-up does not resnap');
    assert.deepEqual(released.previewBoundsCenter, again.previewBoundsCenter, 'Model stays on the same surface');
    assert.deepEqual(released.gizmoPosition, again.gizmoPosition, 'Gizmo stays independent after release');
    console.log('PASS: ground -> mesh table -> shelf -> lower table -> floor -> gap -> table; spawn stays on release.');
  } finally { child.kill(); }
})().catch(e => { console.error(e.stack); process.exitCode = 1; });

