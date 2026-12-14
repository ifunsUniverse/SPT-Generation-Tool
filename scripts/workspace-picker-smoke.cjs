const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { contentFixture } = require('../tests/content-fixtures.cjs');

const project = path.resolve(__dirname, '..');
const shots = path.join(project, '.test-output', 'workspace-picker-review');
const environment = settings => {
  const env = { ...process.env, SPT_GEN_TEST_DATA: settings, SPT_GEN_TEST_HIDDEN: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
};

async function launch(settings) {
  const app = await electron.launch({ args: ['.'], cwd: project, env: environment(settings), timeout: 30000 });
  const page = await app.firstWindow();
  await page.waitForFunction(() => document.body?.dataset.ready === 'true');
  return { app, page };
}

async function close(app) {
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await app.close().catch(() => {});
}

(async () => {
  await fs.mkdir(shots, { recursive: true });
  const fixture = await contentFixture(true);
  const { app, page } = await launch(path.join(fixture.root, 'settings'));
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.setViewportSize({ width: 1280, height: 828 });
    const folder = await page.locator('#gallery-folder-text').innerText();
    assert.equal(await page.locator('[data-home-kind]').count(),5);
    await page.locator('#picker-title').waitFor();
    await page.screenshot({path:path.join(shots,'launch-gallery-1280x828.png')});
    const destinations = [['traders', '.trader-gallery'], ['items', '#item-catalog-search'], ['bots', '.npc-gallery'], ['raid', '.raid-landing']];
    const nav = page.locator('.workshop-shell-nav');
    async function assertShell(kind, target) {
      await page.locator(target).waitFor({ timeout: 30000 });
      assert.equal(await page.locator('#generation-workspace').getAttribute('data-generator'), kind);
      assert.equal(await nav.isVisible(), true);
      assert.equal(await page.locator('.desktop-rail').isVisible(), false);
      assert.equal(await page.locator('.breadcrumb').isVisible(), false);
      assert.equal(await nav.locator('[aria-current="page"]').getAttribute("data-trader-nav"), kind);
    }
    for (const [kind, target] of destinations) {
      await page.locator(`[data-home-kind="${kind}"]`).click();
      await assertShell(kind, target);
      for (const [nextKind, nextTarget] of destinations.filter(([key]) => key !== kind)) {
        await nav.locator('[data-trader-nav="' + nextKind + '"]').click();
        await assertShell(nextKind, nextTarget);
        await nav.locator('[data-trader-nav="' + kind + '"]').click();
        await assertShell(kind, target);
      }
      await page.screenshot({ path: path.join(shots, `workshop-shell-${kind}.png`) });
      await page.locator('[data-trader-nav="home"]').click();
      assert.equal(await nav.isVisible(), false);
      assert.equal(await page.locator('#gallery-folder-text').innerText(), folder);
      await page.getByRole('heading', { name: 'Build your Tarkov.' }).waitFor();
    }

    await page.locator('[data-home-kind="traders"]').focus();
    await page.keyboard.press('Enter');
    await page.locator('.trader-gallery').waitFor();
    await page.locator('[data-trader-nav="home"]').click();
    await page.locator('[data-home-kind="items"]').focus();
    await page.keyboard.press('Space');
    await page.locator('#item-catalog-search').waitFor();
    await page.locator('[data-trader-nav="home"]').click();

    await page.setViewportSize({ width: 960, height: 720 });
    const small = await page.evaluate(() => ({ body: document.body.scrollWidth, viewport: innerWidth, cards: [...document.querySelectorAll('[data-home-kind]')].map(card => card.getBoundingClientRect().toJSON()) }));
    assert.ok(small.body <= small.viewport, `horizontal overflow at 960px: ${small.body} > ${small.viewport}`);
    assert.ok(small.cards[0].right <= small.viewport && small.cards[1].right <= small.viewport);
    await page.screenshot({ path: path.join(shots, 'choose-a-workspace-small.png') });
    await page.setViewportSize({ width: 720, height: 720 });
    const narrow = await page.evaluate(() => ({ body: document.body.scrollWidth, viewport: innerWidth, cards: [...document.querySelectorAll('[data-home-kind]')].map(card => card.getBoundingClientRect().toJSON()) }));
    assert.ok(narrow.body <= narrow.viewport, `horizontal overflow at 720px: ${narrow.body} > ${narrow.viewport}`);
    assert.ok(narrow.cards[4].top > narrow.cards[0].top, 'cards should reflow into multiple rows');
    assert.deepEqual(errors, []);
  } finally { await close(app); }

  const emptySettings = path.join(fixture.root, 'empty-settings');
  await fs.mkdir(emptySettings, { recursive: true });
  const empty = await launch(emptySettings);
  try {
    await empty.page.locator('#folder-dialog').waitFor();
    await empty.page.keyboard.press('Escape');
    await empty.page.locator('[data-home-kind="raid"]').click();
    await empty.page.locator('#folder-dialog').waitFor();
    assert.equal(await empty.page.locator('#generation-workspace').isVisible(),false);
  } finally { await close(empty.app); }
  console.log('PASS: folder retention, four card routes, 960px and 720px layouts, and direct-entry guard.');
})().catch(error => { console.error(error); process.exitCode = 1; });
