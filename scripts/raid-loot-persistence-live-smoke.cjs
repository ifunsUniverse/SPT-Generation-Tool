const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const net = require('node:net');
const { randomUUID, createHash } = require('node:crypto');
const { spawn } = require('node:child_process');
const { contentFixture, BANDAGE } = require('../tests/content-fixtures.cjs');
const root = path.resolve(__dirname, '..');
const exe = process.env.SPT_TEST_VIEWER || path.join(root, 'raid-viewer-unity/Build/SPT-Raid-Viewer.exe');
const fullManifest = path.join(root, '.test-output/raid-0234-factory/manifest.json');
const port = 47941;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function send(input, portNumber = port) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(portNumber, '127.0.0.1'); let text = '';
    socket.on('error', reject);
    socket.setTimeout(5000, () => socket.destroy(new Error('Viewer timeout')));
    socket.on('connect', () => socket.write(JSON.stringify(input) + '\n'));
    socket.on('data', b => {
      text += b;
      if (!text.includes('\n')) return;
      socket.destroy();
      try { resolve(JSON.parse(text.split('\n')[0])); } catch (error) { reject(error); }
    });
  });
}
async function viewer(action, args = {}) {
  const result = await send({ action, ...args });
  assert.equal(result.ok, true, result.message || action);
  return result;
}
async function until(label, predicate, timeout = 90000) {
  const stop = Date.now() + timeout; let last;
  while (Date.now() < stop) {
    try { last = await send({ action: 'status' }); } catch { last = null; }
    if (last && await predicate(last)) return last;
    await sleep(80);
  }
  throw Error(label + ' timed out: ' + JSON.stringify(last));
}
(async () => {
  const fixture = await contentFixture();
  const pack = { id: randomUUID(), name: 'Loot preview fixture', mapId: 'factory4_day', schemaVersion: 1,
    points: [{ id: randomUUID(), name: 'Original', kind: 'loot', sourceId: BANDAGE, position: [0, 1, 0], rotation: [0, 0, 0], scale: [1, 1, 1], probability: 100, minQuantity: 1, maxQuantity: 1, enabled: true }], groups: [] };
  pack.points.push({ ...pack.points[0], id: randomUUID(), name: 'Second occupied point', position: [1,1,0] });
  pack.points.push({ ...pack.points[0], id: randomUUID(), name: 'Empty point', sourceId: '', position: [-1,1,0] });
  const cache = createHash('sha256').update(JSON.stringify(['native-v3', BANDAGE, null])).digest('hex').slice(0, 24);
  const cachedModel = path.join(process.env.APPDATA, 'spt-generation-tool/raid-editor/item-previews/cef19719b73d8fda19d56b2c');
  const cachedTarget = path.join(fixture.root, 'settings', 'raid-editor', 'item-previews', cache);
  // A cached real mesh fixture tests the renderer/IPC/player path without extracting from the live installation.
  await fs.mkdir(path.dirname(cachedTarget), { recursive: true });
  await fs.cp(cachedModel, cachedTarget, { recursive: true });
  const scene = JSON.parse(await fs.readFile(fullManifest, 'utf8'));
  scene.scenes = scene.scenes.slice(0,2);
  const manifest = path.join(fixture.root, 'factory-fixture.json');
  await fs.writeFile(manifest, JSON.stringify(scene));
  const env = { ...process.env, SPT_GEN_TEST_DATA: path.join(fixture.root, 'settings'), SPT_GEN_TEST_HIDDEN: '1', SPT_RAID_VIEWER_PORT: String(port), SPT_RAID_VIEWER_TEST_INPUT: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  const player = spawn(exe, ['-batchmode', '-logFile', path.join(fixture.root, 'viewer.log')], { cwd: path.dirname(exe), env, windowsHide: true, stdio: 'ignore' });
  let app;
  try {
    await until('Unity startup', s => s.ok);
    app = await electron.launch({ args: ['.'], cwd: root, env });
    const page = await app.firstWindow();
    await page.waitForFunction(() => document.body?.dataset.ready === 'true', null, { timeout: 20000 });
    // Use an isolated map and catalog fixture; real preview IPC and Unity renderer remain in place.
    await app.evaluate(({ ipcMain }, args) => {
      const replace = (channel, handler) => { ipcMain.removeHandler(channel); ipcMain.handle(channel, handler); };
      replace('raid:locations', () => ({ ok: true, locations: [{ id: 'factory', name: 'Factory', variants: [{ id: 'original', mapId: 'factory4_day', displayName: 'Standard', loadable: true, compatibility: 'ready', kind: 'original' }] }] }));
      replace('raid:ui-assets', () => ({ ok: true, banners: {} }));
      replace('raid:cache-action', () => ({ ok: true, status: 'Fixture' }));
      replace('raid:list-packs', () => ({ ok: true, packs: [] }));
      replace('raid:load-pack', () => ({ ok: true, pack: args.pack }));
      replace('raid:load-map', () => ({ ok: true, state: 'starting' }));
    }, { pack, port, manifest });
    await page.locator('#open-workspace').click();
    await page.locator('[data-home-kind="raid"]').click();
    await page.locator('.raid-landing').waitFor();
    await viewer('menu-request', { kind: 'open-pack', payload: JSON.stringify({ id: pack.id, mapId: pack.mapId }) });
    const opened = await until('open pack requested', s => /^(ok|error):/.test(s.lastRequestReply || ''), 20000);
    assert.match(opened.lastRequestReply, /^ok:/);
    await viewer('load', { path: manifest });
    await until('Factory loaded', s => s.state === 'loaded');
    await viewer('preview-visibility', { kind: 'show' });
    const loaded = await until('occupied placements auto-load with no selection', s => s.visibleLootPreviews === 2, 25000);
    assert.equal(loaded.selectedId, '');
    assert.equal((await viewer('select-marker', { id: pack.points[0].id })).selectedMarkerVisible, false);
    assert.equal((await viewer('select-marker', { id: pack.points[2].id })).selectedMarkerVisible, true);
    assert.equal((await viewer('select-marker', { id: '' })).visibleLootPreviews, 2);
    assert.equal((await viewer('preview-visibility', { kind: 'hide' })).visibleLootPreviews, 0);
    assert.equal((await viewer('preview-visibility', { kind: 'show' })).visibleLootPreviews, 2);
    await viewer('queue-set', { id: pack.points[0].id, kind: 'enabled', payload: 'false' });
    await until('disabled loot model clears while the other model stays', s => s.visibleLootPreviews === 1, 10000);
    await viewer('queue-set', { id: pack.points[0].id, kind: 'enabled', payload: 'true' });
    await until('re-enabled point restores its model unselected', s => s.visibleLootPreviews === 2 && !s.selectedId, 10000);
    console.log('PASS: saved loot points auto-load models via Electron and Unity, empty points fall back, and previews persist without selection.');
  } finally {
    player.kill();
    if (app) { await app.evaluate(({ app }) => app.exit(0)).catch(() => {}); await app.close().catch(() => {}); }
  }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });

