const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const net = require('node:net');
const { randomUUID, createHash } = require('node:crypto');
const { spawn } = require('node:child_process');
const { createRaidPacks } = require('../electron/services/raid-packs.cjs');
const { contentFixture, BANDAGE } = require('../tests/content-fixtures.cjs');
const root = path.resolve(__dirname, '..');
const exe = process.env.SPT_TEST_VIEWER || path.join(root, 'raid-viewer-unity/Build/SPT-Raid-Viewer.exe');
const fullManifest = path.join(root, '.test-output/raid-0234-factory/manifest.json');
const port = 47949;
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
  const pack = { id: randomUUID(), name: 'Loot Group fixture', mapId: 'factory4_day', schemaVersion: 1,
    points: [{ id: randomUUID(), name: 'Original', kind: 'loot', sourceId: BANDAGE, position: [0, 1, 0], rotation: [0, 0, 0], scale: [1, 1, 1], probability: 100, minQuantity: 1, maxQuantity: 1, enabled: true }], groups: [] };
  pack.points.push({ ...pack.points[0], id: randomUUID(), name: 'Second occupied point', position: [1,1,0] });
  pack.points.push({ ...pack.points[0], id: randomUUID(), name: 'Empty point', sourceId: '', position: [-1,1,0] });
  const service = createRaidPacks(path.join(fixture.modPath, 'content', 'raid-editor-packs'));
  const existingId = randomUUID();
  pack.groups.push({ id: existingId, mapId: pack.mapId, type: 'placement', name: 'Existing group', probability: 75, enabled: true, notes: '' });
  pack.points[2] = { ...pack.points[2], sourceId: BANDAGE, placementGroupId: existingId, placementWeight: 3 };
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
    const control = (kind, payload = '') => viewer('loot-group-test', { kind, payload });
    const select = async index => {
      const point = pack.points[index];
      await viewer('go-to-loot', { id: point.id });
      await until('point selected from the app hierarchy', s => s.selectedId === point.id, 10000);
    };
    const report = async () => (await control('report')).lastDiagnostic;
    async function waitReport(label, pattern) {
      for (let n = 0; n < 100; n++) {
        if (pattern.test(await report())) return;
        await sleep(100);
      }
      assert.match(await report(), pattern, label);
    }
    await until('loot placements initialized', s => s.visibleLootPreviews === 3, 20000);
    await select(0);
    assert.match(await report(), /closed \| unassigned/);
    assert.match((await control('on')).lastDiagnostic, /open \| unassigned/);
    await control('create', 'Playground rotation');
    await waitReport('First point creates and joins the group', /open \| Playground rotation \| 1/);
    await select(1);
    assert.match(await report(), /closed \| unassigned/);
    await control('on');
    await control('join', 'Playground rotation');
    await waitReport('Second point joins through same selector logic', /open \| Playground rotation \| 2/);
    assert.match((await control('off')).lastDiagnostic, /closed \| unassigned/);
    await select(0); await waitReport('Switching off leaves the other member alone', /open \| Playground rotation \| 1/);
    await control('off');
    await select(2); await waitReport('Saved membership stayed intact', /open \| Existing group \| 1/);
    await select(0); await control('on'); await control('join', 'Playground rotation');
    await waitReport('A group with no members remains selectable', /open \| Playground rotation \| 1/);
    await viewer('menu-request', { kind: 'autosave', payload: JSON.stringify({ id: pack.id, mapId: pack.mapId }) });
    const saved = await until('group draft autosaved', s => /^(ok|error):/.test(s.lastRequestReply || ''), 15000);
    assert.match(saved.lastRequestReply, /^ok:/);
    const persisted = (await service.load(pack.id, pack.mapId)).pack;
    assert.equal(persisted.groups.length, 2);
    const assigned = persisted.groups.find(group => group.name === 'Playground rotation');
    assert.equal(persisted.points[0].placementGroupId, assigned.id);
    assert.equal(persisted.points[1].placementGroupId, '');
    assert.equal(persisted.points[2].placementGroupId, existingId);
    assert.equal(persisted.points[2].placementWeight, 3);
    console.log('PASS: Inspector switch, named group creation, join, detach, zero-member reuse, existing group, and saved draft.');
  } finally {
    player.kill();
    if (app) { await app.evaluate(({ app }) => app.exit(0)).catch(() => {}); await app.close().catch(() => {}); }
  }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });

