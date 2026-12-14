const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { contentFixture } = require('../tests/content-fixtures.cjs');

async function run() {
  const fixture = await contentFixture();
  const workspace = await fixture.service.workspace();
  const questDraft = (await fixture.service.draft('quests')).definition;
  const trader = { id: 'aaaaaaaaaaaaaaaaaaaaaaaa', name: 'Test Trader', description: '', revision: 1, cloneFrom: '54cb50c76803fa8b248b4571', nickname: 'Test Trader', location: 'Tarkov', currency: 'RUB', refreshSeconds: 3600, offers: [] };
  const quest = { id: 'bbbbbbbbbbbbbbbbbbbbbbbb', name: 'A First Quest', description: '', revision: 1, traderId: trader.id, minLevel: 1, previousQuestId: '', objectives: [], rewardXp: 1000, rewardRoubles: 10000, rewardStanding: .01, rewardItems: [] };
  workspace.document.traders.push(trader);
  workspace.document.quests.push(quest);
  workspace.document.quests.push({ ...quest, id: 'dddddddddddddddddddddddd', name: 'Quest Without Trader', traderId: 'eeeeeeeeeeeeeeeeeeeeeeee' });
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(({ workspace, installation, questDraft }) => {
      window.spt = {
        getSetup: async () => ({ settings: { directory: installation }, installation: { valid: true, selectedPath: installation, serverPath: installation, displayVersion: '4.1.6' }, version: '0.4.6-beta.1' }),
        getWorkspace: async () => workspace,
        refreshWorkspace: async () => workspace,
        newDefinition: async kind => kind === 'quests' ? { ok: true, definition: structuredClone(questDraft) } : { ok: false, message: 'Only quest drafting is mocked here.' },
        getAnimationLibrary: async () => ({ ok: false }),
        getBotPreview: async () => ({ ok: false, message: 'Fixture preview unavailable' }),
        getItemIcons: async () => ({ ok: true, icons: [] }),
        getPreviewStatus: async () => ({}),
        onPreviewProgress: () => () => {},
        prioritizeBotPreviews: async () => {},
        cancelBotPreview: async () => {},
        setUnsavedChanges: () => {},
        openQuestTree: async traderId => { window.openedQuestTreeFor = traderId; return { ok: true }; },
      };
    }, { workspace, installation: fixture.installation, questDraft });
    await page.goto(pathToFileURL(path.join(__dirname, '..', 'app', 'index.html')).href);
    await page.waitForFunction(() => document.body.dataset.ready === 'true');
    await page.locator('#open-workspace').click();
    await page.locator('#npc-gallery').waitFor();
    assert.equal(await page.locator('.desktop-rail').isVisible(), false);
    assert.equal(await page.locator('.workshop-shell-nav').isVisible(), true);
    await page.locator('[data-trader-nav="items"]').click();
    await page.locator('.item-stash-browser').waitFor();
    await page.locator('[data-trader-nav="traders"]').click();
    await page.locator('.trader-gallery').waitFor();
    assert.equal(await page.locator('.trader-quest-recovery').getByRole('button', { name: 'Open Quest Without Trader' }).isVisible(), true);
    await page.locator('.trader-gallery-card').filter({ hasText: 'Test Trader' }).click();
    await page.locator('#trader-tab-quests').waitFor();
    assert.equal(await page.locator('#generator-panel').getAttribute('data-editor-open'), 'true');
    assert.equal(await page.locator('#generator-panel > .library').isVisible(), true);
    const divider = page.locator('#library-divider');
    const dividerBounds = await divider.boundingBox();
    const originalWidth = await page.locator('#generator-panel > .library').evaluate(element => element.getBoundingClientRect().width);
    await page.mouse.move(dividerBounds.x + dividerBounds.width / 2, dividerBounds.y + 75);
    await page.mouse.down(); await page.mouse.move(dividerBounds.x + 64, dividerBounds.y + 75, { steps: 3 }); await page.mouse.up();
    const resizedWidth = await page.locator('#generator-panel > .library').evaluate(element => element.getBoundingClientRect().width);
    assert.ok(resizedWidth > originalWidth + 40, `Library did not resize: ${originalWidth} -> ${resizedWidth}`);
    await page.getByRole('button', { name: 'Reset library width' }).click();
    assert.equal(await page.locator('#generator-panel > .library').evaluate(element => Math.round(element.getBoundingClientRect().width)), Math.round(originalWidth));
    await page.locator('#trader-tab-quests').click();
    await page.getByRole('button', { name: 'Open Quest Tree' }).click();
    assert.equal(await page.evaluate(() => window.openedQuestTreeFor), trader.id);
    assert.equal(await page.locator('.trader-quest-entry').filter({ hasText: 'A First Quest' }).isVisible(), true);
    await page.locator('.trader-quest-entry').filter({ hasText: 'A First Quest' }).getByRole('button', { name: 'Duplicate' }).click();
    await page.locator('#edit-traderId').waitFor();
    assert.equal(await page.locator('#edit-name').inputValue(), 'Copy of A First Quest');
    assert.equal((await page.locator('#edit-traderId').inputValue()).includes(`[${trader.id}]`), true);
    await page.getByRole('button', { name: /Back to Test Trader/ }).click();
    assert.equal(await page.locator('#trader-tab-quests').getAttribute('aria-selected'), 'true');
    await page.locator('.trader-quest-open').filter({ hasText: 'A First Quest' }).click();
    await page.locator('#edit-traderId').waitFor();
    assert.equal((await page.locator('#edit-traderId').inputValue()).includes(`[${trader.id}]`), true);
    await page.getByRole('button', { name: /Back to Test Trader/ }).click();
    assert.equal(await page.locator('#trader-tab-quests').getAttribute('aria-selected'), 'true');
    await page.locator('#trader-panel-quests').getByRole('button', { name: '+ Create quest' }).click();
    await page.locator('#edit-traderId').waitFor();
    assert.equal((await page.locator('#edit-traderId').inputValue()).includes(`[${trader.id}]`), true);
    await page.locator('[data-trader-nav="home"]').click();
    await page.locator('#workspace-home').waitFor({ state: 'visible' });
    assert.equal(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), true);
    assert.deepEqual(errors, []);
    console.log('Items, NPCs, Traders, and Home opened inside the fixed shell.');
  } finally { await browser.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
