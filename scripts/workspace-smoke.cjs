const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { contentFixture, BANDAGE } = require('../tests/content-fixtures.cjs');

async function run() {
  const fixture = await contentFixture(true);
  const env = { ...process.env, SPT_GEN_TEST_DATA: path.join(fixture.root, 'settings') }; delete env.ELECTRON_RUN_AS_NODE;
  let app; const errors = [];
  async function launch() {
    app = await electron.launch({ args: ['.'], cwd: path.resolve(__dirname, '..'), env, timeout: 30000 });
    const page = await app.firstWindow(); page.on('pageerror', e => errors.push(e.message));
    await page.waitForFunction(() => document.body?.dataset.ready === 'true');
    await page.locator('[data-home-kind="bots"]').click();if(await page.locator('#add-new-npc').isVisible())await page.locator('#add-new-npc').click();
    await page.locator('#library-total').filter({ hasText: /^\d+$/ }).waitFor({ state: 'attached' });
    await page.locator('#clone-source-bot').waitFor();
    return page;
  }
  async function switchWorkspace(page, kind) {
    await page.locator('#generator-menu-toggle').click();
    await page.locator(`.workspace-nav[data-kind="${kind === 'quests' ? 'traders' : kind}"]`).click();
    if (kind === 'quests') await page.locator('#trader-tab-quests').click();
    await page.locator(`#generation-workspace[data-kind="${kind}"]`).waitFor();
    assert.equal(await page.locator('#generator-menu').isVisible(), false);
  }
  async function saved(page) {
    await page.locator('#save-generation').click();
    await page.waitForFunction(() => document.querySelector('#draft-state')?.textContent.startsWith('SAVED') || !document.querySelector('#editor-error')?.hidden);
    if (await page.locator('#editor-error').isVisible()) throw new Error(await page.locator('#editor-error').innerText());
  }
  const read = async () => JSON.parse(await fs.readFile(path.join(fixture.modPath, 'content', 'generations.json'), 'utf8'));
  try {
    let page = await launch();
    assert.equal(await page.locator('#generator-menu-toggle').isVisible(), true);
    assert.equal(await page.locator('#generator-menu').isVisible(), false, 'The menu starts collapsed');
    assert.equal(await page.locator('#workspace-title').textContent(), 'Bot Gen');
    assert.equal(await page.getByRole('button', { name: '+ New item', exact: true }).count(), 0, 'Bot Gen should only show bot creation');
    await page.locator('#generator-menu-toggle').click();
    assert.equal(await page.locator('#generator-menu-toggle').getAttribute('aria-expanded'), 'true');
    assert.equal(await page.locator('.workspace-nav').count(), 4, 'Quests remain under Trader Gen alongside the Raid Editor');
    assert.equal(await page.evaluate(() => document.querySelector('main').inert), true);
    await page.evaluate(() => Promise.all(document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {}))));
    await page.screenshot({ path: path.join(fixture.root, 'generator-menu.png') });
    await page.locator('#home-button').focus();
    await page.keyboard.press('Tab');
    assert.equal(await page.locator('#generator-menu-toggle').evaluate(e => e === document.activeElement), true, 'Menu keyboard focus should wrap');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#generator-menu-toggle').getAttribute('aria-expanded'), 'false');
    await page.locator('#generator-menu-toggle').click();
    await page.locator('#home-button').click();
    assert.equal(await page.locator('#workspace-home').isVisible(), true);
    assert.equal(await page.locator('#generator-menu-toggle').isVisible(), false);
    assert.equal(await page.locator('#generator-menu').isVisible(), false);
    assert.equal(await page.evaluate(() => document.querySelector('main').inert), false);
    await page.locator('[data-home-kind="bots"]').click();if(await page.locator('#add-new-npc').isVisible())await page.locator('#add-new-npc').click();
    await page.locator('#install-companion').click();
    await page.waitForFunction(() => document.querySelector('#install-companion').hidden);
    await page.screenshot({ path: path.join(fixture.root, 'workspace-dashboard.png') });

    if(await page.locator('#add-new-npc').isVisible())await page.locator('#add-new-npc').click();await page.locator('#clone-source-bot').click();
    await page.locator('#npc-tab-equipment').click();
    await page.locator('#save-generation').click();
    assert.equal(await page.locator('#npc-tab-identity').getAttribute('aria-selected'),'true','Missing identity fields must bring the user back to Identity');
    await page.locator('#edit-name').fill('Woods Patrol');
    await page.locator('#edit-faction').fill('Blackwood Logistics');
    await page.locator('#edit-names').fill('Patrol One\nPatrol Two');
    await page.locator('#npc-tab-deployment').click();
    await page.locator('#edit-chance').fill('25');
    await page.locator('#npc-tab-equipment').click();
    await page.locator('#equipment-search').fill(BANDAGE);
    await page.locator(`[data-item-id="${BANDAGE}"]`).click();
    await page.locator('#equip-selected-item').click();
    const botDraftId = await page.locator('.npc-permanent-id code').innerText();
    await switchWorkspace(page, 'items');
    assert.equal(await page.locator('#content-form').count(), 0, 'Item Gen must not contain a bot editor');
    assert.equal(await page.locator('#workspace-title').textContent(), 'Item Gen');
    await page.locator('#item-catalog-search').fill(BANDAGE);await page.locator('[data-catalog-item="'+BANDAGE+'"]').click();await page.getByRole('button',{name:'Clone this item',exact:true}).click();
    await page.waitForFunction(() => document.querySelector('#edit-shortName')?.value.length > 0);
    await page.locator('#edit-name').fill('Custom Field Bandage');
    await page.locator('#edit-description').fill('An item created in the Electron tool.');
    await page.locator('#item-property-Weight').fill('0.25');await page.locator('#item-tab-economy').click();await page.locator('#economy-flea-allowed').uncheck();
    await saved(page);
    const item = (await read()).items[0]; assert.equal(item.overrides.Weight, .25);assert.equal(item.economy.fleaAllowed,false);

    await switchWorkspace(page, 'bots');
    assert.equal(await page.locator('#edit-name').inputValue(), 'Woods Patrol');
    assert.equal(await page.locator('#edit-chance').inputValue(), '25');
    assert.match(await page.locator('#equipment-pool-panel').textContent(),/Bandage/i,'Equipment edits should survive workspace switching');
    assert.match(await page.locator('[data-slot="Headwear"] .equipment-slot-state').innerText(),/CUSTOM/);
    assert.equal(await page.locator('.npc-permanent-id code').innerText(), botDraftId);
    await saved(page);
    assert.deepEqual((await read()).bots[0].equipment.Headwear, [BANDAGE]);
    assert.equal((await read()).bots[0].faction,'Blackwood Logistics');
    assert.equal(await page.locator('#generation-list .library-entry').count(), 1, 'Bot library must exclude items');
    await page.locator('.npc-editor-tools summary').click();await page.getByRole('button',{name:'My bots',exact:true}).click();
    await page.locator('.npc-directory-tools summary').click();await page.locator('#npc-gallery-search').fill('Patrol');

    await switchWorkspace(page, 'traders');
    assert.equal(await page.locator('#library-search').inputValue(), '', 'Generator searches must be separate');
    assert.equal(await page.locator('#workspace-title').textContent(), 'Trader Gen');
    assert.equal(await page.locator('#trader-sections').count(), 0);
    await page.getByRole('button', { name: 'Add new trader', exact: true }).click();
    await page.locator('#edit-name').fill('The Quartermaster'); await page.locator('#edit-nickname').fill('Quartermaster');
    await page.locator('#trader-tab-assortment').click();
    await page.getByRole('button', { name: '+ Add offer', exact: true }).click();
    await page.getByRole('button', { name: 'Change Item' }).click();
    await page.getByRole('dialog', { name: 'Choose an item for this offer' }).getByRole('searchbox').fill(item.id);
    await page.getByRole('dialog', { name: 'Choose an item for this offer' }).locator('.trader-item-result').first().click();
    await saved(page);
    const trader = (await read()).traders[0]; assert.equal(trader.offers[0].itemId, item.id);

    await page.locator('#trader-tab-quests').click();
    assert.equal(await page.locator('#workspace-title').textContent(), 'Trader Gen');
    assert.equal(await page.locator('#trader-tab-quests').getAttribute('aria-selected'), 'true');
    await page.getByRole('button', { name: '+ New Quest', exact: true }).click();
    await page.locator('#edit-name').fill('Field Supplies'); await page.locator('#edit-description').fill('Bring medical supplies to the Quartermaster.');
    await page.locator('#quest-sheet-unlock').waitFor({ state: 'visible' });
    await page.locator('#edit-traderId').fill(trader.id);
    await page.locator('#quest-sheet-objectives').waitFor({ state: 'visible' });
    await page.getByRole('button', { name: '+ Add objective', exact: true }).click();
    await page.locator('input[id^="edit-target-"]').fill(item.id);
    await page.locator('input[id^="edit-count-"]').fill('2');
    await saved(page);
    await page.screenshot({ path: path.join(fixture.root, 'workspace-quest-editor.png'), fullPage: true });
    let doc = await read();
    assert.equal(doc.revision, 4); for (const kind of ['items','bots','traders','quests']) assert.equal(doc[kind].length, 1);
    assert.equal(doc.quests[0].traderId, trader.id);
    await switchWorkspace(page, 'bots');
    assert.equal(await page.locator('#npc-gallery-search').inputValue(), 'Patrol', 'Returning to Bot Gen should restore its search');
    assert.equal((await fs.readdir(path.join(fixture.modPath, 'backups'))).filter(f => f.endsWith('.json')).length, 4);
    assert.match(await page.locator('#companion-title').innerText(), /restart/);
    await app.close(); app = null;
    page = await launch(); assert.equal(await page.locator('#library-total').innerText(), '1', 'Bot Gen opens its own library');
    await switchWorkspace(page, 'items');
    await page.locator('#item-saved-tab').click();await page.locator(`[data-catalog-item="${item.id}"]`).click();
    await page.locator('#edit-name').fill('Updated Field Bandage'); await saved(page);
    doc = await read(); assert.equal(doc.items[0].id, item.id); assert.equal(doc.items[0].revision, 2);
    assert.deepEqual(errors, []);
    await page.setViewportSize({ width: 960, height: 720 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'Generator workspace must not overflow horizontally');
    await page.locator('#generator-menu-toggle').click();
    await page.locator('#generator-menu-toggle').click();
    assert.equal(await page.locator('#generator-menu').isVisible(), false, 'Hamburger should also close the menu');
    console.log('PASS: collapsed hamburger, keyboard dismissal, separate generator libraries/editors, preserved drafts/equipment, quests within Trader Gen, all four editor save flows, persistence and stable IDs.');
    console.log(`Screenshots: ${fixture.root}`);
  } finally { if (app) { await app.evaluate(({ app }) => app.exit(0)).catch(() => {}); await app.close().catch(() => {}); } }
}
run().catch(e => { console.error(e); process.exitCode = 1; });
