const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const { contentFixture } = require('../tests/content-fixtures.cjs');

async function run() {
  const fixture = await contentFixture(true);
  const env = { ...process.env, SPT_GEN_TEST_DATA: path.join(fixture.root, 'settings') };
  delete env.ELECTRON_RUN_AS_NODE;
  const errors = [];
  const app = await electron.launch({ args: ['.'], cwd: path.resolve(__dirname, '..'), env, timeout: 30000 });
  try {
    const page = await app.firstWindow();
    page.on('pageerror', error => errors.push(error.message));
    await page.waitForFunction(() => document.body?.dataset.ready === 'true');
    await page.locator('[data-home-kind="bots"]').click();
    await page.locator('#tab-encounters').click();
    await page.locator('#generation-workspace[data-kind="encounters"]').waitFor();
    assert.equal(await page.locator('#workspace-title').textContent(), 'Story Encounters');
    assert.equal(await page.locator('#tab-encounters').getAttribute('aria-selected'), 'true');
    await page.getByRole('button', { name: /Create a story encounter/ }).click();
    await page.locator('#edit-name').fill('Mark of the Cult');
    await page.locator('#edit-description').fill('A rare discovery starts a three-raid hunt.');
    assert.equal(await page.locator('#edit-trigger-item').count(), 1);
    for (let stage = 0; stage < 3; stage++) {
      assert.equal(await page.locator(`#edit-stage-${stage}-bot`).count(), 1);
      assert.equal(await page.locator(`#edit-stage-${stage}-count`).count(), 1);
    }
    assert.equal(await page.locator('.encounter-stage').count(), 3);
    await page.screenshot({ path: path.join(fixture.root, 'story-encounter-editor.png'), fullPage: true });
    await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1 }); });
    await page.getByRole('button', { name: 'Cancel editing' }).click();
    await page.getByRole('button', { name: /Create a story encounter/ }).waitFor();
    assert.deepEqual(errors, []);
    console.log('PASS: Story Encounters tab, three-stage editor, and cancel navigation render without page errors.');
    console.log(`Screenshot: ${path.join(fixture.root, 'story-encounter-editor.png')}`);
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app.close().catch(() => {});
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
