// Live launcher workflow check against the real SPT install, Electron app and Unity viewer.
// Runs on an isolated control port and settings folder; created packs are deleted afterwards.
const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const SPT = process.env.SPT_ROOT || 'E:\\SPT 4.1.X';
const PORT = 47689;
const SHOTS = process.env.SMOKE_SHOTS || path.join(os.tmpdir(), 'raid-launcher-smoke');
const PACKS = path.join(SPT, 'SPT_Runtime', 'user', 'mods', 'SPT-Generation', 'content', 'raid-editor-packs');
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
  const started = Date.now();
  let last;
  while (Date.now() - started < timeout) {
    try { last = await viewer({ action: 'status' }); if (await check(last)) return last; } catch (error) { last = { error: error.message }; }
    await sleep(400);
  }
  throw new Error(`${label} timed out; last status ${JSON.stringify(last && { state: last.state, menuScreen: last.menuScreen, menuMessage: last.menuMessage, lastRequestReply: last.lastRequestReply })}`);
}
async function request(kind, args, timeout = 30000) {
  await viewer({ action: 'menu-request', kind, payload: JSON.stringify(args || {}) });
  const reply = await until(`${kind} reply`, status => status.lastRequestReply && status.lastRequestReply !== 'pending', timeout);
  return reply.lastRequestReply;
}
const shot = async name => { await viewer({ action: 'screenshot', path: path.join(SHOTS, `${name}.png`) }); await sleep(700); };

(async () => {
  await fs.mkdir(SHOTS, { recursive: true });
  const keepData = !!process.env.SMOKE_DATA;
  const data = keepData ? process.env.SMOKE_DATA : await fs.mkdtemp(path.join(os.tmpdir(), 'raid-launcher-data-'));
  await fs.mkdir(data, { recursive: true });
  await fs.writeFile(path.join(data, 'settings.json'), JSON.stringify({ schemaVersion: 1, directory: SPT, savedAt: new Date().toISOString() }));
  const env = { ...process.env, SPT_GEN_TEST_DATA: data, SPT_GEN_TEST_HIDDEN: '1', SPT_RAID_VIEWER_PORT: String(PORT) };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.'], cwd: path.resolve(__dirname, '..'), env });
  const created = [];
  const results = [];
  const pass = message => { results.push(message); console.log('PASS:', message); };
  try {
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.waitForFunction(() => document.body?.dataset.ready === 'true');
    await page.locator('[data-home-kind="raid"]').click();
    await page.getByRole('button', { name: 'Launch Map Editor' }).click();
    let status = await until('viewer start', value => value.state === 'idle' && value.menuScreen === 'main', 90000);
    assert.equal(status.objects, 0);
    await sleep(1500);
    await shot('00-unity-main-menu');
    pass('Launch Map Editor starts Unity on its main menu with no map loaded');
    await page.getByRole('button', { name: /Focus Map Editor|Launch Map Editor/ }).click();
    await sleep(1500);
    const viewers = require('node:child_process').execSync('tasklist /FI "IMAGENAME eq SPT-Raid-Viewer.exe" /FO CSV /NH').toString().trim().split(/\r?\n/).length;
    status = await viewer({ action: 'status' });
    assert.equal(status.menuScreen, 'main');
    pass(`Second launch click focuses the running editor (${viewers} viewer processes on the machine, including any opened outside this test)`);
    const exe = path.resolve(__dirname, '..', 'raid-viewer-unity', 'Build', 'SPT-Raid-Viewer.exe');
    const duplicate = spawn(exe, [], { env, stdio: 'ignore' });
    const exited = await Promise.race([new Promise(resolve => duplicate.on('exit', () => resolve(true))), sleep(20000).then(() => false)]);
    if (!exited) duplicate.kill();
    assert.equal(exited, true, 'a second viewer on the same control port quits');
    await viewer({ action: 'status' });
    pass('A second editor instance signals the running one and exits');

    await viewer({ action: 'menu', kind: 'locations', name: 'bigmap' });
    status = await until('locations', value => value.locationCount > 0 && value.selectedLocation === 'customs', 120000);
    await shot('01-location-picker-customs');
    await viewer({ action: 'menu', kind: 'locations', name: 'interchange' });
    status = await until('interchange select', value => value.selectedLocation === 'interchange');
    await shot('02-location-picker-interchange');
    await viewer({ action: 'menu', kind: 'create', name: 'laboratory' });
    await until('create window', value => value.selectedLocation === 'laboratory');
    await sleep(1200);
    await shot('02b-name-your-pack');
    await viewer({ action: 'menu', kind: 'locations', name: 'laboratory', path: 'manimal-halloween2026-labs' });
    await until('labs variant', value => value.selectedVariant === 'manimal-halloween2026-labs');
    await sleep(1200);
    await shot('02c-infected-labs-variant');
    assert.equal((await viewer({ action: 'status' })).selectedVariant, 'manimal-halloween2026-labs', 'preselected environment stays selected');
    pass(`Location picker shows ${status.locationCount} discovered locations and preselects from Electron shortcuts`);

    const name = `Launcher Smoke ${Date.now().toString(36)}`;
    assert.match(await request('create-pack', { name: '  ', mapId: 'factory4_day', variantId: 'original' }), /^error:.*name/i);
    assert.match(await request('create-pack', { name: 'x', mapId: 'bigmap', variantId: 'fumscustoms' }), /^error:.*cannot be loaded/i);
    pass('Pack creation rejects empty names and environments that cannot be loaded yet');
    const createReply = await request('create-pack', { name, description: 'Automated launcher check', author: 'smoke', mapId: 'factory4_day', variantId: 'original' });
    assert.match(createReply, /^ok:/);
    const packId = JSON.parse(createReply.slice(3)).id;
    created.push(['factory4_day', packId]);
    await until('loading screen', value => value.menuScreen === 'loading' || value.state === 'loaded', 20000);
    await sleep(1500);
    await shot('03-loading');
    status = await until('Factory loaded', value => value.state === 'loaded', 15 * 60000);
    assert.match(status.workspaceTitle, /Factory/);
    for (const stage of ['Validating pack metadata', 'Resolving selected environment', 'Checking required dependencies', 'Validating map cache'])
      assert.ok(status.completedStages.some(entry => entry.startsWith(stage)), `${stage} missing from ${JSON.stringify(status.completedStages)}`);
    await sleep(2500);
    const file = path.join(PACKS, 'factory4_day', `${packId}.json`);
    const saved = JSON.parse(await fs.readFile(file, 'utf8'));
    assert.equal(saved.name, name);
    assert.equal(saved.environment.variantId, 'original');
    assert.equal(saved.environment.locationId, 'factory');
    assert.ok(saved.gameVersion && saved.createdAt);
    await shot('04-editor');
    pass(`New pack loads Factory with real stages (${status.completedStages.length} completed) and is saved with its environment binding after load`);
    assert.match(await request('create-pack', { name: name.toUpperCase(), mapId: 'factory4_day', variantId: 'original' }), /^error:.*already exists/);
    pass('Duplicate pack names are rejected');
    assert.match(await request('main-menu', { save: false }), /^ok:/);
    status = await until('main menu', value => value.state === 'idle' && value.menuScreen === 'main' && value.objects === 0);
    pass('Return to main menu unloads the environment');

    const missingId = require('node:crypto').randomUUID();
    await fs.mkdir(path.join(PACKS, 'lighthouse'), { recursive: true });
    await fs.writeFile(path.join(PACKS, 'lighthouse', `${missingId}.json`), JSON.stringify({ schemaVersion: 1, id: missingId, name: `Missing backport ${missingId.slice(0, 6)}`, mapId: 'lighthouse', points: [],
      environment: { variantId: 'manimal-lighthouse', displayName: 'Manimal Lighthouse', kind: 'scene-replacement', sourceMod: 'Manimal', sourceVersion: '1.0.0', locationId: 'lighthouse' } }));
    created.push(['lighthouse', missingId]);
    const listed = JSON.parse((await request('packs')).slice(3)).packs;
    assert.ok(listed.some(entry => entry.id === packId) && listed.length >= 2);
    const blocked = listed.find(entry => entry.id === missingId);
    assert.equal(blocked.compatibility, 'blocked');
    assert.match(blocked.compatibilityNote, /not installed/);
    await viewer({ action: 'menu', kind: 'packs' });
    await sleep(1200);
    await shot('05-pack-browser');
    assert.match(await request('open-pack', { id: missingId, mapId: 'lighthouse' }), /^ok:/);
    status = await until('missing dependency error', value => value.menuScreen === 'loading' && /not installed/.test(value.menuMessage || ''), 60000);
    assert.notEqual(status.state, 'loaded');
    await shot('06-missing-dependency');
    assert.match(await request('main-menu', { save: false }), /^ok:/);
    pass('A pack bound to a missing map mod is reported and never loaded into the original environment');

    assert.match(await request('open-pack', { id: packId, mapId: 'factory4_day' }), /^ok:/);
    status = await until('reopen Factory', value => value.state === 'loaded', 10 * 60000);
    assert.match(status.workspaceTitle, new RegExp(name));
    assert.match(await request('main-menu', { save: false }), /^ok:/);
    await until('main menu again', value => value.state === 'idle' && value.menuScreen === 'main');
    pass('Existing pack reopens against its bound environment from the pack browser');

    // Modded environments build their own caches and packs keep their binding.
    const locations = JSON.parse((await request('locations', {}, 180000)).slice(3));
    const modded = [
      { mapId: 'laboratory', location: 'laboratory', variantId: 'manimal-halloween2026-labs', title: /Infected Labs/, kind: 'overlay', shot: '07-infected-labs-editor', camera: { position: [-170.5, 2.5, -262], rotation: [4, 0, 0] } },
      { mapId: 'interchange', location: 'interchange', variantId: 'manimal-interchangerework', title: /Interchange Rework/, kind: 'scene-replacement', shot: '08-interchange-rework-editor' }
    ];
    for (const target of modded) {
      const location = locations.locations.find(entry => entry.id === target.location);
      if (!location?.variants.some(entry => entry.id === target.variantId && entry.loadable)) { console.log(`SKIP: ${target.variantId} is not installed or not loadable here`); continue; }
      const packName = `Variant Smoke ${Date.now().toString(36)}`;
      const reply = await request('create-pack', { name: packName, mapId: target.mapId, variantId: target.variantId });
      assert.match(reply, /^ok:/);
      const id = JSON.parse(reply.slice(3)).id;
      created.push([target.mapId, id]);
      status = await until(`${target.variantId} loaded`, value => value.state === 'loaded', 20 * 60000);
      assert.match(status.workspaceTitle, target.title);
      if (target.camera) await viewer({ action: 'set-camera', ...target.camera }).catch(() => {});
      await sleep(2500);
      await shot(target.shot);
      await sleep(1500);
      const saved = JSON.parse(await fs.readFile(path.join(PACKS, target.mapId, `${id}.json`), 'utf8'));
      assert.equal(saved.environment.variantId, target.variantId);
      assert.equal(saved.environment.kind, target.kind);
      assert.match(await request('main-menu', { save: false }), /^ok:/);
      await until('menu after variant', value => value.state === 'idle' && value.menuScreen === 'main');
      pass(`${target.variantId} pack loads its own environment (${status.objects} renderers) and keeps the variant binding`);
    }

    await page.waitForTimeout(2000);
    await page.screenshot({ path: path.join(SHOTS, '00-electron-landing.png'), fullPage: true });
    assert.ok(await page.getByText(name).count() >= 1, 'recent pack appears on the launcher');
    pass('The launcher lists the pack under recent packs');
    assert.deepEqual(errors, []);
  } finally {
    for (const [mapId, id] of created) {
      // Fall back to removing the file when the editor cannot delete it (for example, while it is open).
      const reply = await request('delete-pack', { id, mapId }).catch(error => `error:${error.message}`);
      if (!reply.startsWith('ok:')) await fs.rm(path.join(PACKS, mapId, `${id}.json`), { force: true });
    }
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app.close().catch(() => {});
    // The test viewer listens on its own port; stop only that process.
    try {
      const owner = require('node:child_process').execSync(`powershell -NoProfile -Command "(Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue).OwningProcess"`).toString().trim();
      if (/^\d+$/.test(owner)) process.kill(Number(owner));
    } catch { /* already closed */ }
    if (!keepData) await fs.rm(data, { recursive: true, force: true }).catch(() => {});
  }
  console.log(`\n${results.length} checks passed. Screenshots: ${SHOTS}`);
})().catch(error => { console.error(error); process.exitCode = 1; });
