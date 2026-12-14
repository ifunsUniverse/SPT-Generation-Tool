const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { contentFixture, BANDAGE } = require('../tests/content-fixtures.cjs');

(async () => {
  const fixture = await contentFixture(true);
  const env = { ...process.env, SPT_GEN_TEST_DATA: path.join(fixture.root, 'settings'), SPT_GEN_TEST_HIDDEN: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.'], cwd: path.resolve(__dirname, '..'), env, timeout: 30000 });
  const errors = [];
  try {
    const page = await app.firstWindow();
    page.on('pageerror', error => errors.push(error.message));
    await page.waitForFunction(() => document.body?.dataset.ready === 'true');
    await page.locator('#picker-title').waitFor();
    await fs.mkdir(path.join(__dirname,'..','.test-output','redesign-review'),{recursive:true});
    await page.screenshot({path:path.join(__dirname,'..','.test-output','redesign-review','picker.png')});
    await page.locator('[data-home-kind="items"]').click();
    await page.locator('#item-catalog-search').waitFor();
    await page.screenshot({ path: path.join(__dirname, '..', '.test-output', 'redesign-review', 'items.png') });
    await page.locator('[data-trader-nav="bots"]').click();
    await page.locator('#add-new-npc').click();
    await page.locator('#clone-source-bot').click();
    await page.screenshot({ path: path.join(__dirname, '..', '.test-output', 'redesign-review', 'bot.png') });
    const labels = ['Identity', 'Appearance', 'Equipment', 'Health', 'Behavior', 'Followers', 'Deployment'];
    for (const label of labels) {
      const tab = page.getByRole('tab', { name: label, exact: true });
      await tab.click();
      assert.equal(await tab.getAttribute('aria-selected'), 'true');
    }
    await page.locator('[data-trader-nav="traders"]').click();
    await page.getByRole('button', { name: 'Add new trader' }).click();
    assert.deepEqual(await page.locator('.trader-editor-tab').allTextContents(), ['General', 'Loyalty Levels', 'Assortment', 'Quests']);
    await page.locator('#edit-name').fill('   ');
    await page.locator('#edit-name').blur();
    assert.equal(await page.locator('.editor-field-error').isVisible(), true);
    await page.locator('#edit-name').fill('Fixture Quartermaster');
    assert.equal(await page.locator('.editor-field-error').isVisible(), false);
    await page.screenshot({ path: path.join(__dirname, '..', '.test-output', 'redesign-review', 'trader.png') });
    await page.locator('#trader-tab-assortment').click();
    await page.getByRole('button', { name: '+ Add offer', exact: true }).click();
    let catalog = page.getByRole('dialog', { name: 'Choose an item for this offer' });
    await catalog.getByRole('button', { name: 'Close' }).click();
    assert.equal(await page.locator('input[id^="edit-price-"]').count(), 0);
    await page.getByRole('button', { name: '+ Add offer', exact: true }).click();
    catalog = page.getByRole('dialog', { name: 'Choose an item for this offer' });
    await catalog.getByRole('searchbox').fill(BANDAGE);
    await catalog.locator('.trader-item-result').first().click();
    await page.locator('input[id^="edit-price-"]').fill('4321');
    await page.getByRole('button', { name: 'Change Item' }).click();
    catalog = page.getByRole('dialog', { name: 'Choose an item for this offer' });
    await catalog.getByRole('searchbox').fill(BANDAGE);
    await catalog.locator('.trader-item-result').first().click();
    assert.equal(await page.locator('input[id^="edit-price-"]').inputValue(), '4321');
    assert.match(await page.locator('.trader-offer-identity').innerText(), /bandage/i);
    await page.locator('#trader-tab-quests').click();
    await page.getByRole('heading', { name: /quests/i }).waitFor();
    await page.locator('[data-trader-nav="raid"]').click();
    await page.locator('.raid-landing').waitFor();
    await page.screenshot({ path: path.join(__dirname, '..', '.test-output', 'redesign-review', 'raid.png') });
    const packPanel = page.locator('.raid-landing-panel').first();
    assert.equal(await packPanel.locator('.raid-landing-pack-header').isVisible(), true);
    await page.evaluate(() => {
      const list = document.querySelector('.raid-landing-panel .raid-landing-list');
      for (let i = 0; i < 2; i++) {
        const row = document.createElement('button'); row.className = 'raid-landing-row'; row.textContent = `Fixture pack ${i + 1}`; list.append(row);
      }
    });
    assert.equal(await packPanel.locator('.raid-landing-list').evaluate(el => el.scrollHeight > el.clientHeight), false);
    assert.equal(await packPanel.locator('.raid-landing-pack-header').isVisible(), true);
    await page.evaluate(() => {
      const list = document.querySelector('.raid-landing-panel .raid-landing-list');
      for (let i = 0; i < 20; i++) {
        const row = document.createElement('button'); row.className = 'raid-landing-row'; row.textContent = `Fixture pack ${i + 1}`; list.append(row);
      }
    });
    assert.equal(await packPanel.locator('.raid-landing-list').evaluate(el => el.scrollHeight > el.clientHeight), true);
    assert.equal(await packPanel.locator('.raid-landing-pack-header').isVisible(), true);
    assert.deepEqual(errors, []);
    console.log('PASS: picker/home path retention, sidebar switching, native NPC clone route, seven tabs, trader offer picker field retention, raid pack list overflow.');
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app.close().catch(() => {});
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
