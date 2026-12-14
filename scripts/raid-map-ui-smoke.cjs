const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

(async () => {
  const directory = process.env.SPT_DIR || 'E:\\SPT 4.1.X';
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spt-map-ui-'));
  const settings = path.join(root, 'settings');
  await fs.mkdir(settings);
  await fs.writeFile(path.join(settings, 'settings.json'), JSON.stringify({ schemaVersion: 1, directory, savedAt: new Date().toISOString() }));
  const env = { ...process.env, SPT_GEN_TEST_DATA: settings, SPT_GEN_TEST_HIDDEN: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  const workspace = path.resolve(__dirname, '..');
  const options = process.env.RAID_SMOKE_PACKAGED
    ? { executablePath: path.join(workspace, 'release', 'win-unpacked', 'SPT Generation Tool.exe'), args: [], cwd: workspace, env }
    : { args: ['.'], cwd: workspace, env };
  const app = await electron.launch(options);
  const errors = [];
  try {
    const page = await app.firstWindow();
    page.on('pageerror', error => errors.push(error.message));
    await page.waitForFunction(() => document.body?.dataset.ready === 'true');
    await page.locator('#open-workspace').click();
    await page.locator('[data-workspace-shortcut="raid"]').click();
    await page.locator('.standalone-raid-discovery').waitFor({ state: 'visible' });
    assert.equal(await page.locator('.standalone-raid-maps').getAttribute('aria-busy'), 'true');
    assert.equal(await page.locator('.standalone-raid-map-skeleton').count(), 5);
    await page.waitForFunction(() => document.querySelectorAll('.standalone-raid-map-card').length >= 10, null, { timeout: 120000 });
    const cards = await page.locator('.standalone-raid-map-card').count();
    assert.ok(cards >= 10, `Expected native raid maps, found ${cards}`);
    assert.equal(await page.locator('.standalone-raid-maps').getAttribute('aria-busy'), 'false');
    assert.equal(await page.locator('.standalone-raid-map-skeleton').count(), 0);
    await page.locator('.standalone-raid-toolbar select').first().selectOption('woods');
    await page.waitForFunction(() => document.querySelector('.standalone-raid-map-card[aria-pressed="true"] strong')?.textContent === 'Woods');
    assert.deepEqual(errors, []);
    console.log(`PASS: ${cards} installed map cards discovered; Woods selection uses an independent pack.`);
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app.close().catch(() => {});
    await fs.rm(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
