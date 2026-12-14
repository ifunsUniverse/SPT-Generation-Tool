const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { contentFixture } = require('../tests/content-fixtures.cjs');

(async () => {
  const fixture = await contentFixture(true);
  await fixture.service.install();
  const env = { ...process.env, SPT_GEN_TEST_DATA: path.join(fixture.root, 'settings'), SPT_GEN_TEST_HIDDEN: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.'], cwd: path.resolve(__dirname, '..'), env, timeout: 30000 });
  try {
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.hide(); w.setSize(1200, 760); });
    await page.waitForFunction(() => document.body?.dataset.ready === 'true');
    const savedPath = await page.locator('#connected-path').innerText();
    await page.locator('#open-workspace').click();
    await page.locator('[data-home-kind="traders"]').click();
    await page.getByRole('heading', { name: 'Trader Browser' }).waitFor();
    assert.equal(await page.locator('.desktop-rail').isVisible(), false);
    assert.equal(await page.locator('.trader-shell-nav').isVisible(), true);
    assert.equal(await page.locator('.breadcrumb').isVisible(), false);
    const out = path.resolve('.test-output/trader-shell-revision');
    await fs.mkdir(out, { recursive: true });
    await page.screenshot({ path: path.join(out, 'browser.png') });
    await page.getByRole('button', { name: 'Add new trader' }).click();
    await page.locator('#edit-name').waitFor();
    for (const tab of ['general','loyalty','assortment','quests']) {
      await page.locator(`#trader-tab-${tab}`).click();
      assert.equal(await page.locator(`#trader-tab-${tab}`).getAttribute('aria-selected'), 'true');
    }
    await page.locator('#trader-tab-general').click();
    const tabState = await page.evaluate(() => Object.fromEntries(['general','loyalty','assortment','quests'].map(name => {
      const tab = document.querySelector(`#trader-tab-${name}`);
      return [name, { selected: tab.getAttribute('aria-selected'), background: getComputedStyle(tab).backgroundColor }];
    })));
    assert.equal(tabState.general.selected, 'true');
    assert.notEqual(tabState.general.background, tabState.quests.background, JSON.stringify(tabState));
    await page.screenshot({ path: path.join(out, 'general.png') });
    await page.getByRole('button', { name: 'Trader Browser' }).click();
    for (const kind of ['items', 'bots', 'raid']) {
      await page.locator(`[data-trader-nav="${kind}"]`).click();
      await page.waitForFunction(target => document.querySelector('#generation-workspace')?.dataset.kind === target, kind);
      assert.equal(await page.locator('.workshop-shell-nav').isVisible(), true);
      assert.equal(await page.locator('.desktop-rail').isVisible(), false);
      await page.locator('[data-trader-nav="traders"]').click();
      await page.getByRole('heading', { name: 'Trader Browser' }).waitFor();
    }
    await page.locator('[data-trader-nav="home"]').click();
    await page.getByRole('heading', { name: 'Choose a workspace' }).waitFor();
    await page.locator('#picker-home').click();
    assert.equal(await page.locator('#connected-path').innerText(), savedPath);
    assert.deepEqual(errors, []);
    console.log('PASS trader shell, browser, General, four tabs, Workspaces return, saved folder');
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app.close().catch(() => {});
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
