const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises'), path = require('node:path'), net = require('node:net');
const root = path.resolve(__dirname, '..'), debugPort = 47978, unityPort = 47979;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const read = async file => JSON.parse(await fs.readFile(file, 'utf8'));
const write = async (file, value) => fs.writeFile(file, JSON.stringify(value));
function viewer(input) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(unityPort, '127.0.0.1');
    let body = '';
    socket.setTimeout(6000, () => socket.destroy(new Error('Viewer command timed out')));
    socket.on('error', reject);
    socket.on('connect', () => socket.write(JSON.stringify(input) + '\n'));
    socket.on('data', chunk => {
      body += chunk;
      if (!body.includes('\n')) return;
      socket.destroy();
      try {
        const result = JSON.parse(body.split('\n')[0]);
        if (!result.ok) throw new Error(result.message || input.action);
        resolve(result);
      } catch (error) { reject(error); }
    });
  });
}
async function until(label, fn, timeout = 40000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try { const value = await fn(); if (value) return value; }
    catch (error) { last = error; }
    await pause(300);
  }
  throw new Error(label + ' timed out: ' + (last?.message || 'no result'));
}
async function verifyExtraction(home, pointer, baseline, manifest) {
  const current = await read(path.join(home, 'current.json'));
  assert.notEqual(current.folder, pointer.folder, 'Old cache must be replaced');
  const next = await read(path.join(home, current.folder, 'manifest.json'));
  assert.equal(next.complete, true);
  assert.equal(next.scenes.length, manifest.scenes.length);

  let corrected = 0;
  const textures = new Set();
  for (const scene of next.scenes) {
    assert.equal(scene.extractionRevision, 7);
    const old = await read(path.join(baseline, path.basename(scene.path)));
    const patched = await read(scene.path);
    const changed = new Set();
    for (const mat of patched.materials) if (mat.texture?.endsWith('-rock-albedo.png')) {
      textures.add(mat.texture);
      changed.add(mat.id);
    }
    for (const mat of old.materials) if (changed.has(mat.id)) assert.equal(mat.texture, '');
    const textured = new Set(patched.materials.filter(mat => mat.texture).map(mat => mat.id));
    for (const item of patched.instances) {
      if (item.materials.some(id => changed.has(id))) corrected++;
      if (/^Lighthouse_Mountain|^Rock_group|^RockGr_/i.test(item.name))
        assert.ok(item.materials.some(id => textured.has(id)), item.name + ' still has no diffuse texture');
    }
  }
  assert.ok(corrected > 1800 && textures.size >= 20, JSON.stringify({ corrected, textures: textures.size }));
  return { current, corrected, textures, next };
}
async function verifyRecorded(out) {
  const home = path.join(out, 'profile/raid-editor/maps/lighthouse');
  const current = await read(path.join(home, 'current.json'));
  const old = (await fs.readdir(home, { withFileTypes: true })).find(dir => dir.isDirectory() && dir.name !== current.folder);
  const baseline = path.join(home, old.name);
  const manifest = await read(path.join(baseline, 'manifest.json'));
  const { corrected, textures, next } = await verifyExtraction(home, { folder: old.name }, baseline, manifest);
  const log = await fs.readFile(path.join(out, 'profile/raid-editor/raid-editor.log'), 'utf8');
  const expectedObjects = manifest.scenes.reduce((sum, scene) => sum + scene.instances + (scene.terrains || 0), 0);
  assert.ok(log.includes('Viewer loaded; ' + expectedObjects + ' objects'));
  assert.ok((await fs.stat(path.join(out, 'after.png'))).size > 10000);
  console.log('PASS recorded viewer and cache', { corrected, textures: textures.size, objects: expectedObjects, scenes: next.scenes.length });
}
async function main() {
  const source = process.env.SPT_LIGHTHOUSE_OLD_CACHE;
  if (!source) throw new Error('Set SPT_LIGHTHOUSE_OLD_CACHE to a Lighthouse cache home containing an old current.json.');
  const out = path.join(root, '.test-output', 'lighthouse-rocks-' + randomUUID().slice(0, 8));
  const profile = path.join(out, 'profile'), home = path.join(profile, 'raid-editor/maps/lighthouse');
  const pointer = await read(path.join(source, 'current.json'));
  const from = path.join(source, pointer.folder), baseline = path.join(home, pointer.folder);
  await fs.mkdir(baseline, { recursive: true });
  await write(path.join(profile, 'settings.json'), { schemaVersion: 1, directory: process.env.SPT_DIR || 'E:\\SPT 4.1.X' });
  await write(path.join(home, 'current.json'), pointer);
  const manifest = await read(path.join(from, 'manifest.json'));
  assert.ok(manifest.scenes.every(s => s.extractionRevision === 5), 'Expected an unpatched revision 5 cache');
  for (const dir of ['meshes', 'textures', 'terrains']) {
    await fs.mkdir(path.join(baseline, dir), { recursive: true });
    for (const name of await fs.readdir(path.join(from, dir))) {
      await fs.link(path.join(from, dir, name), path.join(baseline, dir, name));
    }
  }
  for (const s of manifest.scenes) {
    s.path = path.join(baseline, path.basename(s.path));
    await fs.copyFile(path.join(from, path.basename(s.path)), s.path);
    if (s.metadata) {
      s.metadata = path.join(baseline, path.basename(s.metadata));
      await fs.copyFile(path.join(from, path.basename(s.metadata)), s.metadata);
    }
  }
  const oldManifest = path.join(baseline, 'manifest.json');
  await write(oldManifest, manifest);
  const npm = process.env.SPT_NPM_CLI || path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
  const env = { ...process.env, SPT_GEN_TEST_HIDDEN: '1', SPT_GEN_TEST_DATA: profile, SPT_RAID_VIEWER_PORT: String(unityPort) };
  delete env.ELECTRON_RUN_AS_NODE;
  const task = spawn(process.execPath, [npm, 'start', '--', '--remote-debugging-port=' + debugPort], { cwd: root, env, windowsHide: true, stdio: 'ignore' });
  let browser;
  try {
    const host = 'http://127.0.0.1:' + debugPort;
    await until('Electron', async () => (await fetch(host + '/json/version')).ok);
    browser = await chromium.connectOverCDP(host);
    const page = await until('App window', () => browser.contexts()[0].pages().find(p => p.url().endsWith('/app/index.html')));
    await page.waitForFunction(() => document.body?.dataset.ready === 'true');
    await page.locator('#open-workspace').evaluate(button => button.click());
    await page.locator('[data-workspace-shortcut="raid"]').evaluate(button => button.click());
    await page.locator('button[aria-label="Launch Map Editor"]').evaluate(button => button.click());
    await until('Viewer menu', async () => (await viewer({ action: 'status' })).menuScreen === 'main');
    const waitLoaded = () => until('Lighthouse geometry', async () => {
      const s = await viewer({ action: 'status' });
      return s.state === 'loaded' && s;
    }, 180000);
    const shoot = async name => {
      const cam = manifest.cameraPosition;
      await viewer({ action: 'set-camera', position: [cam[0], cam[1] + 50, cam[2]], rotation: [25, manifest.cameraYaw] });
      await pause(1000);
      const file = path.join(out, name + '.png');
      await viewer({ action: 'screenshot', path: file });
      await until('Screenshot', async () => (await fs.stat(file)).size > 10000, 15000);
    };
    console.log('Loading pre-fix Lighthouse through the launched viewer:', out);
    const compared = process.env.SPT_LIGHTHOUSE_BEFORE_SCREENSHOT;
    const expectedObjects = manifest.scenes.reduce((sum, scene) => sum + scene.instances + (scene.terrains || 0), 0);
    if (compared) {
      await fs.copyFile(compared, path.join(out, 'before.png'));
    } else {
      await viewer({ action: 'load', path: oldManifest });
      assert.equal((await waitLoaded()).objects, expectedObjects);
      await shoot('before');
      await viewer({ action: 'unload' });
    }
    console.log('Loading Lighthouse via Electron’s normal extraction path');
    await page.evaluate(async () => {
      const result = await window.spt.raidLoadMap('lighthouse');
      if (!result?.ok) throw new Error(JSON.stringify(result));
    });
    const after = await waitLoaded();
    await shoot('after');
    assert.equal(after.objects, expectedObjects);
    const { current, corrected, textures, next } = await verifyExtraction(home, pointer, baseline, manifest);
    const maps = await page.evaluate(() => window.spt.raidDiscoverMaps());
    const map = maps.find(x => x.id === 'lighthouse');
    assert.ok(['Ready to load', 'Experimental support'].includes(map.cache.status), map.cache.status);
    assert.equal((await read(path.join(home, 'current.json'))).folder, current.folder);
    console.log('PASS', { corrected, textures: textures.size, objects: after.objects, scenes: next.scenes.length, screenshots: out });
  } finally {
    if (browser) {
      const cdp = await browser.newBrowserCDPSession().catch(() => null);
      if (cdp) await cdp.send('Browser.close').catch(() => {});
      await browser.close().catch(() => {});
    }
    if (task.exitCode === null) {
      await Promise.race([new Promise(resolve => task.once('exit', resolve)), pause(3000)]);
      if (task.exitCode === null) task.kill();
    }
  }
}
(process.argv[2] ? verifyRecorded(path.resolve(process.argv[2])) : main()).catch(error => { console.error(error); process.exitCode = 1; });
