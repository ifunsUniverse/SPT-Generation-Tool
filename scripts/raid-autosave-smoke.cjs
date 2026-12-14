const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const net = require('node:net');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { contentFixture, BANDAGE } = require('../tests/content-fixtures.cjs');
const { createRaidPacks } = require('../electron/services/raid-packs.cjs');
const root = path.resolve(__dirname, '..');
const exe = path.join(root, 'raid-viewer-unity/Build/SPT-Raid-Viewer.exe');
const manifest = path.join(root, '.test-output/raid-0234-factory/manifest.json');
const port = 47938;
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
const timer = (kind, progress = 0) => viewer('autosave-test', { kind, progress });
(async () => {
  const fixture = await contentFixture();
  const draftRoot = path.join(fixture.modPath, 'content', 'raid-editor-packs');
  const service = createRaidPacks(draftRoot);
  const pack = { id: randomUUID(), name: 'Autosave fixture', mapId: 'factory4_day', schemaVersion: 1,
    points: [{ id: randomUUID(), name: 'Original', kind: 'loot', sourceId: BANDAGE, position: [0, 1, 0], rotation: [0, 0, 0], scale: [1, 1, 1], probability: 100, minQuantity: 1, maxQuantity: 1, enabled: true }], groups: [] };
  const read = async () => (await service.load(pack.id, pack.mapId)).pack;
  const { path: saved } = await service.save(pack);
  const env = { ...process.env, SPT_GEN_TEST_DATA: path.join(fixture.root, 'settings'), SPT_GEN_TEST_HIDDEN: '1', SPT_RAID_VIEWER_PORT: String(port), SPT_RAID_VIEWER_TEST_INPUT: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  const player = spawn(exe, ['-batchmode', '-logFile', path.join(fixture.root, 'viewer.log')], { cwd: path.dirname(exe), env, windowsHide: true, stdio: 'ignore' });
  let app;
  try {
    await until('Unity startup', s => s.ok);
    app = await electron.launch({ args: ['.'], cwd: root, env });
    const page = await app.firstWindow();
    await page.waitForFunction(() => document.body?.dataset.ready === 'true', null, { timeout: 20000 });
    // Use the cached Factory scene and a temporary installation. The request, save IPC,
    // atomic draft write, pack snapshot and reply all run through the actual application.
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
    await sleep(1800);
    await timer('off');
    assert.equal((await timer('elapsed', 310)).autosaveDialog, 'None', 'No reminder for a clean pack');
    await viewer('queue-set', { id: pack.points[0].id, kind: 'name', payload: 'Changed before autosave' });
    await sleep(900);
    assert.equal((await timer('elapsed', 292)).autosaveDialog, 'None', 'Five-minute threshold is not early');
    assert.equal((await timer('elapsed', 301)).autosaveDialog, 'Offer');
    await timer('dismiss');
    assert.equal((await timer('elapsed', 500)).autosaveDialog, 'None', 'Declining does not nag again in this workspace');
    assert.equal((await read()).points[0].name, 'Original');
    await timer('off');
    assert.equal((await timer('elapsed', 301)).autosaveDialog, 'Offer');
    assert.equal((await timer('choose')).autosaveDialog, 'Interval');
    assert.equal((await timer('set', 3)).autosaveMinutes, 3);
    assert.equal((await timer('elapsed', 172)).autosaveDialog, 'None', 'Selected interval applies');
    assert.equal((await timer('elapsed', 181)).autosaveDialog, 'Saving');
    await sleep(400);
    assert.equal((await viewer('status')).autosaveDialog, 'Saving', 'The blocking save animation survives a fast write');
    await until('autosave reply and animation finish', s => s.autosaveDialog === 'None' && s.pendingRequests === 0);
    assert.equal((await read()).points[0].name, 'Changed before autosave');
    assert.equal(await service.publication(pack.id, pack.mapId), null, 'Autosave must not publish');
    assert.equal((await timer('elapsed', 301)).autosaveDialog, 'None', 'Clean draft is not saved again');
    const backup = saved + '.fixture-backup';
    await fs.rename(saved, backup);
    await fs.mkdir(saved);
    await viewer('queue-set', { id: pack.points[0].id, kind: 'name', payload: 'Still in editor after failure' });
    await sleep(800);
    assert.equal((await timer('elapsed', 181)).autosaveDialog, 'Saving');
    await until('save failure modal', s => s.autosaveDialog === 'Error');
    await timer('dismiss');
    await fs.rmdir(saved); await fs.rename(backup, saved);
    assert.equal((await read()).points[0].name, 'Changed before autosave');
    await timer('elapsed', 181);
    await until('failed draft retries successfully', async s => s.autosaveDialog === 'None' && (await read()).points[0].name === 'Still in editor after failure');
    assert.equal(await service.publication(pack.id, pack.mapId), null);
    console.log('PASS: five-minute opt-in, decline, interval, blocking animation, draft write, failure and recovery without publishing.');
  } finally {
    player.kill();
    if (app) { await app.evaluate(({ app }) => app.exit(0)).catch(() => {}); await app.close().catch(() => {}); }
  }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });

