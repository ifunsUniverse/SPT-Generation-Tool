const { _electron: electron } = require('playwright');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createSettingsStore } = require('../electron/services/settings.cjs');

(async () => {
  const root = path.resolve('.test-output/item-workshop-audit-profile');
  await createSettingsStore(root).save('E:\\SPT 4.1.X');
  const env = { ...process.env, SPT_GEN_TEST_DATA: root, SPT_GEN_TEST_HIDDEN: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  const packaged = process.argv.includes('--packaged');
  const unpacked = process.argv.includes('--unpacked');
  const app = await electron.launch(packaged || unpacked
    ? { executablePath: path.resolve(packaged ? 'release/SPT-Generation-Tool-0.15.0.exe' : 'release/win-unpacked/SPT Generation Tool.exe'), args: ['--user-data-dir=' + root], env, timeout: 60000 }
    : { args: ['.'], env, timeout: 30000 });
  try {
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', e => errors.push(e.stack || e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
    await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.hide(); w.setSize(1600, 1000); });
    await page.waitForFunction(() => document.body?.dataset.ready === 'true');
    await page.locator('#open-workspace').click();
    await page.locator('[data-workspace-shortcut="items"]').click();
    await page.waitForFunction(() => !document.querySelector('#generation-editor')?.textContent?.includes('Loading your generator workspace'), null, { timeout: 90000 }).catch(() => {});
    await page.waitForTimeout(500);
    async function inspect(phase) {
      console.log(JSON.stringify({ phase, ui: await page.evaluate(() => ({ title: document.querySelector('#workspace-title')?.textContent, editor: document.querySelector('#generation-editor')?.textContent?.slice(0, 400), count: document.querySelectorAll('.stash-item').length, saved: document.querySelector('#item-saved-tab')?.getAttribute('aria-pressed') })), errors }));
    }
    await inspect('open');
    assert.ok(await page.locator('.stash-item').count() > 0, 'Native catalog failed to render');
    if (await page.locator('#item-saved-tab').count()) {
      await page.locator('#item-saved-tab').click();
      await page.waitForTimeout(2500);
      await inspect('saved');
      assert.ok(await page.locator('.stash-item').count() > 0, 'Saved item catalog failed to render');
      await page.waitForFunction(() => document.querySelector('[data-icon-source="custom-model"]') || document.querySelector('.stash-item-icon img'), null, { timeout: 30000 }).catch(() => {});
      await inspect('saved thumbnails');
      if (await page.locator('.stash-item').count()) {
        await page.locator('.stash-item').first().click();
        await page.waitForTimeout(1000);
        await inspect('edit');
        assert.ok(await page.locator('#item-editor-back').count(), 'Saved item did not open editor');
        for (const tab of ['economy', 'loot', 'appearance', 'details']) {
          await page.locator('#item-tab-' + tab).click();
          assert.equal(await page.locator('#item-panel-' + tab).isVisible(), true, tab + ' tab failed');
        }
        await page.locator('#item-editor-back').click();
        await page.waitForTimeout(300);
        await inspect('return');
        assert.ok(await page.locator('.stash-item').count() > 0, 'Saved catalog disappeared on return');
      }
      if (await page.locator('#item-native-tab').count()) {
        await page.locator('#item-native-tab').click();
        await page.waitForTimeout(1000);
        await inspect('native');
        assert.ok(await page.locator('.stash-item').count() > 0, 'Native catalog disappeared after saved-item edit');
        await page.locator('.stash-item').first().click();
        await page.getByRole('button', { name: 'Clone this item', exact: true }).click();
        await page.locator('#item-editor-back').waitFor();
        await page.locator('#item-editor-back').click();
        assert.ok(await page.locator('.stash-item').count() > 0, 'Native catalog disappeared after cloning');
        await inspect('clone and return');
      }
    }
    assert.deepEqual(errors, [], 'Renderer errors during Item Workshop audit');
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app.close().catch(() => {});
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
