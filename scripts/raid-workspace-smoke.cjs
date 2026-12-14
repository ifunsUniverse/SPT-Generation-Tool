const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const { contentFixture } = require('../tests/content-fixtures.cjs');

(async () => {
  const fixture = await contentFixture(true);
  const env = { ...process.env, SPT_GEN_TEST_DATA: path.join(fixture.root, 'settings'), SPT_GEN_TEST_HIDDEN: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.'], cwd: path.resolve(__dirname, '..'), env });
  const errors = [];
  try {
    const page = await app.firstWindow();
    page.on('pageerror', error => errors.push(error.message));
    await page.waitForFunction(() => document.body?.dataset.ready === 'true');
    await page.locator('[data-home-kind="raid"]').click();
    await page.locator('.raid-landing').waitFor();
    await page.getByRole('button', { name: 'Launch Map Editor' }).waitFor();
    for (const heading of ['Recent packs', 'Recent locations', 'Quick access']) await page.getByRole('heading', { name: heading }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Create new raid pack' }).count(), 1);
    assert.equal(await page.getByRole('button', { name: 'Browse saved packs' }).count(), 1);
    // Editing tools now live in the Unity map editor; none remain on the launcher page.
    for (const removed of ['.standalone-raid-hierarchy', '.standalone-raid-inspector', '.standalone-raid-toolbar', '.standalone-raid-map-cards'])
      assert.equal(await page.locator(removed).count(), 0, removed);
    for (const name of ['+ Loot point', '+ Activity zone', 'Save pack', 'Publish raid pack', 'Load map'])
      assert.equal(await page.getByRole('button', { name, exact: true }).count(), 0, name);
    const advanced = page.locator('.raid-landing-advanced');
    assert.equal(await advanced.getByRole('button', { name: 'Validate cache' }).isVisible(), false);
    await advanced.locator('summary').click();
    await advanced.getByRole('button', { name: 'Validate cache' }).waitFor();
    assert.equal(await advanced.getByRole('button', { name: 'Rebuild cache' }).count(), 1);
    await page.screenshot({ path: path.join(fixture.root, 'raid-landing.png'), fullPage: true });
    assert.deepEqual(errors, []);
    console.log('PASS: Raid Editor launcher page renders with recent packs, locations, quick access and collapsed advanced cache tools.');
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app.close().catch(() => {});
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
