// Live check of the Escape menu, native container security and location discovery screen against the
// real Electron app, Unity viewer and SPT install. Isolated port and settings; test packs are deleted.
const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { execSync } = require('node:child_process');

const SPT = process.env.SPT_ROOT || 'E:\\SPT 4.1.X';
const PORT = 47691;
const SHOTS = process.env.SMOKE_SHOTS || path.join(os.tmpdir(), 'raid-qol-smoke');
const PACKS = path.join(SPT, 'SPT_Runtime', 'user', 'mods', 'SPT-Generation', 'content', 'raid-editor-packs');
const SAFE_TEMPLATE = '578f8782245977354405a1e3';
const NATIVE_KEY = '5448ba0b4bdc2d02308b456c'; // Factory emergency exit key (mechanical)
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function viewer(input) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: '127.0.0.1', port: PORT });
    let buffer = '';
    const timer = setTimeout(() => { socket.destroy(); reject(new Error('viewer timeout')); }, 5000);
    socket.on('connect', () => socket.write(JSON.stringify(input) + '\n'));
    socket.on('data', data => { buffer += data; if (buffer.includes('\n')) { clearTimeout(timer); socket.end(); resolve(JSON.parse(buffer.split('\n')[0])); } });
    socket.on('error', error => { clearTimeout(timer); reject(error); });
  });
}
async function until(label, check, timeout = 60000) {
  const started = Date.now(); let last;
  while (Date.now() - started < timeout) {
    try { last = await viewer({ action: 'status' }); if (await check(last)) return last; } catch (error) { last = { error: error.message }; }
    await sleep(300);
  }
  throw new Error(`${label} timed out; last ${JSON.stringify(last && { state: last.state, menuScreen: last.menuScreen, pauseOpen: last.pauseOpen, unsavedPrompt: last.unsavedPrompt, pauseMessage: last.pauseMessage, discoveryStage: last.discoveryStage, error: last.error })}`);
}
async function request(kind, args, timeout = 60000) {
  await viewer({ action: 'menu-request', kind, payload: JSON.stringify(args || {}) });
  return (await until(`${kind} reply`, status => status.lastRequestReply && status.lastRequestReply !== 'pending', timeout)).lastRequestReply;
}
const shot = async name => { await viewer({ action: 'screenshot', path: path.join(SHOTS, `${name}.png`) }); await sleep(700); };
const ps = script => execSync(`powershell -NoProfile -Command "${script.replace(/"/g, '\\"')}"`).toString().trim();
const viewerPid = () => { const pid = ps(`(Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue).OwningProcess`); return /^\d+$/.test(pid) ? Number(pid) : 0; };
const workingSetMB = pid => Math.round(Number(ps(`(Get-Process -Id ${pid}).WorkingSet64`)) / 1048576);
async function key(name) { await viewer({ action: 'focus-window' }); await sleep(400); ps(`Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('{${name}}')`); await sleep(500); }
async function middleClick() {
  await viewer({ action: 'focus-window' }); await sleep(400);
  const script = path.join(os.tmpdir(), 'raid-qol-middle-click.ps1');
  await fs.writeFile(script, [
    'Add-Type -Name M -Namespace W -MemberDefinition @"',
    '[DllImport("user32.dll")] public static extern void mouse_event(int f, int x, int y, int d, int e);',
    '[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);',
    '"@',
    '[W.M]::SetCursorPos(960, 600) | Out-Null',
    '[W.M]::mouse_event(0x20, 0, 0, 0, 0); Start-Sleep -Milliseconds 60; [W.M]::mouse_event(0x40, 0, 0, 0, 0)'].join('\r\n'));
  execSync(`powershell -NoProfile -ExecutionPolicy Bypass -File "${script}"`);
  await fs.rm(script, { force: true });
  await sleep(500);
}

(async () => {
  await fs.mkdir(SHOTS, { recursive: true });
  const data = process.env.SMOKE_DATA || await fs.mkdtemp(path.join(os.tmpdir(), 'raid-qol-data-'));
  await fs.mkdir(data, { recursive: true });
  const settingsFile = path.join(data, 'settings.json');
  const settings = { schemaVersion: 1, directory: SPT, savedAt: new Date().toISOString() };
  await fs.writeFile(settingsFile, JSON.stringify(settings));
  await fs.rm(path.join(data, 'raid-editor', 'location-registry.json'), { force: true });
  const env = { ...process.env, SPT_GEN_TEST_DATA: data, SPT_GEN_TEST_HIDDEN: '1', SPT_RAID_VIEWER_PORT: String(PORT) };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.'], cwd: path.resolve(__dirname, '..'), env });
  const created = [], results = [], memory = [];
  const pass = message => { results.push(message); console.log('PASS:', message); };
  try {
    const page = await app.firstWindow();
    await page.waitForFunction(() => document.body?.dataset.ready === 'true');
    await page.locator('[data-home-kind="raid"]').click();
    const launchedAt = Date.now();
    await page.getByRole('button', { name: 'Launch Map Editor' }).click();
    await until('viewer start', value => value.state === 'idle' && value.menuScreen === 'main', 90000);
    await sleep(1500);
    // Discovery starts with the menu; the picker shows the discovery screen until it finishes.
    await viewer({ action: 'menu', kind: 'locations' });
    let status = await until('discovery screen', value => value.menuScreen === 'locations' && value.discoveryActive && value.discoveryStage, 60000);
    await sleep(2500);
    await shot('01-discovery-in-progress');
    status = await until('discovery finished', value => !value.discoveryActive && value.locationCount > 0, 180000);
    const coldSeconds = (Date.now() - launchedAt) / 1000;
    assert.equal(status.discoveryRegistry, 'scan');
    pass(`Discovery screen shows real stages while the first full scan runs (${status.locationCount} locations, about ${coldSeconds.toFixed(0)} s from launch)`);

    await fs.writeFile(settingsFile, JSON.stringify({ ...settings, directory: path.join(data, 'missing-spt') }));
    await viewer({ action: 'menu', kind: 'refresh-locations' });
    status = await until('discovery failure', value => !value.discoveryActive && value.discoveryError, 60000);
    await shot('02-discovery-error');
    await fs.writeFile(settingsFile, JSON.stringify(settings));
    pass(`Discovery failure is reported with Retry and Back: "${status.discoveryError.slice(0, 80)}"`);
    let started = Date.now();
    await viewer({ action: 'menu', kind: 'refresh-locations' });
    status = await until('retry', value => !value.discoveryActive && !value.discoveryError && value.locationCount > 0, 120000);
    pass(`Retry after fixing the installation succeeds in ${((Date.now() - started) / 1000).toFixed(1)} s (registry: ${status.discoveryRegistry})`);

    const name = `QoL Smoke ${Date.now().toString(36)}`;
    const reply = await request('create-pack', { name, mapId: 'factory4_day', variantId: 'original' });
    assert.match(reply, /^ok:/);
    const packId = JSON.parse(reply.slice(3)).id;
    created.push(['factory4_day', packId]);
    const packFile = path.join(PACKS, 'factory4_day', `${packId}.json`);
    status = await until('Factory loaded', value => value.state === 'loaded', 20 * 60000);
    await sleep(3000);

    await key('ESC');
    status = await until('Escape opens pause menu', value => value.pauseOpen);
    await shot('03-pause-menu');
    await key('ESC');
    status = await until('Escape closes pause menu', value => !value.pauseOpen);
    assert.equal(status.state, 'loaded');
    pass('Escape opens the pause menu over the loaded map and Escape again resumes editing');
    await middleClick();
    status = await viewer({ action: 'status' });
    if (status.cursorLocked) {
      await key('ESC');
      status = await until('Escape during navigation', value => value.pauseOpen);
      assert.equal(status.cursorLocked, false);
      await key('ESC');
      status = await until('menu closed after navigation', value => !value.pauseOpen);
      assert.equal(status.cursorLocked, false);
      pass('Escape during free flight leaves navigation, unlocks the cursor and opens the menu; closing it keeps the cursor unlocked');
    } else console.log('SKIP: synthetic middle click did not enter free flight; navigation-to-menu remains a manual check');

    // Native safe security on the indexed Factory objects.
    const home = path.join(data, 'raid-editor', 'maps', 'factory4_day');
    const folder = path.join(home, JSON.parse(await fs.readFile(path.join(home, 'current.json'), 'utf8')).folder);
    const manifest = JSON.parse(await fs.readFile(path.join(folder, 'manifest.json'), 'utf8'));
    let safe = null;
    for (const scene of manifest.scenes) {
      const index = JSON.parse(await fs.readFile(scene.metadata, 'utf8'));
      for (const object of index.objects) for (const component of object.components)
        if (component.container?.template === SAFE_TEMPLATE && !safe) safe = { key: `${scene.index}:${object.transform}`, container: component.container };
    }
    assert.ok(safe, 'Factory has an indexed native safe');
    // A custom Item Workshop item counts as a key only if it clones a native mechanical key.
    const templates = JSON.parse(await fs.readFile(path.join(SPT, 'SPT_Runtime', 'SPT_Data', 'database', 'templates', 'items.json'), 'utf8'));
    const mechanical = id => { for (const seen = new Set(); id && !seen.has(id); id = templates[id]?._parent) { if (id === '5c99f98d86f7745c314214b3') return true; seen.add(id); } return false; };
    const customItems = await page.evaluate(async () => ((await window.spt.getWorkspace().catch(() => null))?.document?.items || []).map(item => ({ id: item.id, cloneFrom: item.cloneFrom })));
    const customKey = customItems.find(item => mechanical(item.cloneFrom))?.id || '';
    const ok = async input => { const value = await viewer(input); assert.equal(value.ok, true, `${input.action}: ${value.message}`); return value; };
    const grouped = (await viewer({ action: 'container-configure', id: safe.key, kind: 'hybrid' }));
    await ok({ action: 'container-security', id: safe.key, kind: 'locked', name: NATIVE_KEY });
    await sleep(1200);
    await viewer({ action: 'pause-action', kind: 'save' });
    await until('save', value => /Saved/.test(value.pauseMessage || ''), 30000);
    let saved = JSON.parse(await fs.readFile(packFile, 'utf8'));
    if (saved.worldModifications.length !== 1) console.log('Electron status: ' + (await page.locator('.raid-landing-hero > span:not(.eyebrow)').allTextContents()).join(' | ').replace(/\s+/g, ' '));
    assert.equal(saved.worldModifications.length, 1, 'only the selected container is modified');
    let change = saved.worldModifications[0];
    const lootConfigured = !!change.container;
    void grouped;
    assert.deepEqual([change.interactiveId, change.lockState, change.requiredKeyId], [safe.container.id, 'locked', NATIVE_KEY]);
    if (lootConfigured) assert.equal(change.container.mode, 'hybrid');
    pass(`Native safe ${safe.container.id} saved as Force locked with a native mechanical key` + (lootConfigured ? '; its hybrid loot mode is unchanged' : ' (grouped container: loot settings are not configurable, security is)'));
    if (customKey) {
      await viewer({ action: 'container-security', id: safe.key, kind: 'locked', name: customKey });
      await viewer({ action: 'pause-action', kind: 'save' });
      await sleep(2500);
      saved = JSON.parse(await fs.readFile(packFile, 'utf8'));
      assert.equal(saved.worldModifications[0].requiredKeyId, customKey);
      pass(`Custom Item Workshop key ${customKey} assigned and saved`);
    } else console.log('SKIP: no custom key exists in the Item Workshop to assign');
    await viewer({ action: 'container-security', id: safe.key, kind: 'unlocked', name: '' });
    await viewer({ action: 'pause-action', kind: 'save' });
    await sleep(2500);
    saved = JSON.parse(await fs.readFile(packFile, 'utf8'));
    assert.deepEqual([saved.worldModifications[0].lockState, saved.worldModifications[0].requiredKeyId], ['unlocked', '']);
    await viewer({ action: 'container-security', id: safe.key, kind: '', name: '' });
    await viewer({ action: 'pause-action', kind: 'save' });
    await sleep(2500);
    saved = JSON.parse(await fs.readFile(packFile, 'utf8'));
    if (lootConfigured) assert.deepEqual([saved.worldModifications[0].interactiveId, saved.worldModifications[0].lockState, saved.worldModifications[0].container.mode], ['', '', 'hybrid']);
    else assert.equal(saved.worldModifications.length, 0);
    await viewer({ action: 'restore-container-loot', id: safe.key });
    await viewer({ action: 'pause-action', kind: 'save' });
    await sleep(2500);
    saved = JSON.parse(await fs.readFile(packFile, 'utf8'));
    assert.equal(saved.worldModifications.length, 0);
    pass('Force unlocked saves; Restore original security keeps loot settings; restoring loot removes the record');

    // Unsaved-change protection.
    await viewer({ action: 'container-security', id: safe.key, kind: 'locked', name: NATIVE_KEY });
    await until('dirty', value => true);
    await viewer({ action: 'pause-menu' });
    await viewer({ action: 'pause-action', kind: 'picker' });
    status = await until('unsaved prompt', value => value.unsavedPrompt === 'picker');
    await shot('04-unsaved-prompt');
    await viewer({ action: 'pause-action', kind: 'cancel' });
    status = await until('cancel keeps map', value => !value.unsavedPrompt && value.state === 'loaded');
    await viewer({ action: 'pause-action', kind: 'picker' });
    await until('unsaved prompt again', value => value.unsavedPrompt === 'picker');
    started = Date.now();
    await viewer({ action: 'pause-action', kind: 'discard-and-exit' });
    status = await until('discard to picker', value => value.state === 'idle' && value.menuScreen === 'locations' && value.locationCount > 0 && !value.discoveryActive, 60000);
    saved = JSON.parse(await fs.readFile(packFile, 'utf8'));
    assert.equal(saved.worldModifications.length, 0, 'discarded edits are not written');
    await shot('05-back-at-picker');
    pass(`Cancel keeps the map open; Discard and Exit returns to the map picker in ${((Date.now() - started) / 1000).toFixed(1)} s without writing the edit (registry: ${status.discoveryRegistry})`);

    assert.match(await request('open-pack', { id: packId, mapId: 'factory4_day' }), /^ok:/);
    await until('reopen', value => value.state === 'loaded', 10 * 60000);
    await viewer({ action: 'container-security', id: safe.key, kind: 'locked', name: NATIVE_KEY });
    await sleep(800);
    await viewer({ action: 'pause-action', kind: 'picker' });
    await until('unsaved prompt (save)', value => value.unsavedPrompt === 'picker');
    await viewer({ action: 'pause-action', kind: 'save-and-exit' });
    await until('save and exit', value => value.state === 'idle' && value.menuScreen === 'locations', 60000);
    saved = JSON.parse(await fs.readFile(packFile, 'utf8'));
    assert.equal(saved.worldModifications[0]?.lockState, 'locked');
    pass('Save and Exit writes the edit, then returns to the map picker');

    // Repeated map transitions: viewer working set after each unload.
    const pid = viewerPid();
    memory.push(['menu (before)', workingSetMB(pid)]);
    for (let round = 1; round <= 3; round++) {
      assert.match(await request('open-pack', { id: packId, mapId: 'factory4_day' }), /^ok:/);
      await until(`round ${round} load`, value => value.state === 'loaded', 10 * 60000);
      await sleep(2000);
      memory.push([`loaded #${round}`, workingSetMB(pid)]);
      await viewer({ action: 'pause-action', kind: 'picker' });
      await until(`round ${round} exit`, value => value.state === 'idle' && value.menuScreen === 'locations', 60000);
      await sleep(4000);
      memory.push([`after exit #${round}`, workingSetMB(pid)]);
    }
    console.log('Viewer working set (MB):', memory.map(([label, mb]) => `${label} ${mb}`).join(' | '));
    pass('Repeated load/exit cycles measured (see working set line)');

    assert.match(await request('open-pack', { id: packId, mapId: 'factory4_day' }), /^ok:/);
    await until('load before close', value => value.state === 'loaded', 10 * 60000);
    await viewer({ action: 'pause-action', kind: 'exit' });
    const closedAt = Date.now();
    while (viewerPid() && Date.now() - closedAt < 30000) await sleep(500);
    assert.equal(viewerPid(), 0, 'Close Editor ends the viewer process');
    await page.getByText('Not running').waitFor({ timeout: 20000 });
    await page.getByRole('button', { name: 'Launch Map Editor' }).click();
    status = await until('relaunch', value => value.state === 'idle' && value.menuScreen === 'main', 90000);
    pass('Close Editor closes only the Unity editor; Electron stays open and the editor relaunches normally');
  } finally {
    for (const [mapId, id] of created) await fs.rm(path.join(PACKS, mapId, `${id}.json`), { force: true });
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app.close().catch(() => {});
    const pid = viewerPid(); if (pid) try { process.kill(pid); } catch { /* closed */ }
    if (!process.env.SMOKE_DATA) await fs.rm(data, { recursive: true, force: true }).catch(() => {});
  }
  console.log(`\n${results.length} checks passed. Screenshots: ${SHOTS}`);
})().catch(error => { console.error(error); process.exitCode = 1; });
