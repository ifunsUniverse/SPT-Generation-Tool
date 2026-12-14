const {_electron:electron}=require('playwright');const assert=require('node:assert/strict');const fs=require('node:fs/promises');const path=require('node:path');
const {contentFixture}=require('../tests/content-fixtures.cjs');const {createSettingsStore}=require('../electron/services/settings.cjs');
async function run(){
 const save=process.argv.includes('--save-fixture');let fixture;let root=path.resolve('.test-output/real-bot-preview');
 if(save){fixture=await contentFixture(true);root=path.join(fixture.root,'settings');const db='E:\\SPT 4.1.X\\SPT_Runtime\\SPT_Data\\database';for(const file of ['templates/items.json','templates/handbook.json','globals.json','locales/global/en.json'])await fs.copyFile(path.join(db,file),path.join(fixture.db,file));await fs.cp(path.join(db,'bots','types'),path.join(fixture.db,'bots','types'),{recursive:true});await fixture.service.install();}
 else await createSettingsStore(root).save('E:\\SPT 4.1.X');
 const env={...process.env,SPT_GEN_TEST_DATA:root,SPT_GEN_TEST_HIDDEN:'1'};delete env.ELECTRON_RUN_AS_NODE;const launch=process.argv.includes('--packaged')?{executablePath:path.resolve('release/win-unpacked/SPT Generation Tool.exe'),args:[]}:{args:['.']};
 const app=await electron.launch({...launch,env,timeout:30000}),errors=[];
 try{
  const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.waitForFunction(()=>document.body?.dataset.ready==='true');
  if(!save){await page.screenshot({path:path.resolve('.test-output/tarkov-welcome.png'),fullPage:true});}
  await page.locator('#maximize').click();
  await page.locator('[data-home-kind="bots"]').click();
  await page.locator('#add-new-npc').click();await page.locator('#clone-source-bot').click();await page.locator('#edit-name').fill('Native inventory NPC');await page.locator('#npc-tab-equipment').click();if(await page.locator('#equipment-preview-toggle').getAttribute('aria-checked')==='true')await page.locator('#equipment-preview-toggle').click();
  const search=page.locator('#equipment-search'),bag='5df8a4d786f77412672a1e3b';
  const rail=page.getByRole('navigation',{name:'Stash categories'});
  const category=id=>rail.locator('[data-category="'+id+'"]');
  const bandage='544fb25a4bdc2dfb738b4567';
  await category('medical').click();assert.equal(await category('medical').getAttribute('aria-pressed'),'true');
  await search.fill(bandage);await page.locator('[data-item-id="'+bandage+'"]').waitFor();
  const one=await page.locator('[data-item-id="'+bandage+'"]').boundingBox();assert.ok(Math.abs(one.width-one.height)<=2,'1x1 item occupies square cells');
  await category('backpacks').click();assert.equal(await page.locator('[data-item-id="'+bandage+'"]').count(),0);
  await search.fill(bag);
  const wide=page.locator('[data-item-id="'+bag+'"]');await wide.waitFor();
  const dims=await wide.evaluate(t=>[t.style.getPropertyValue('--item-w'),t.style.getPropertyValue('--item-h')].map(Number));
  assert.ok(Math.max(...dims)>3,'Native large item must not be clipped to 3x3');
  const span=await wide.evaluate(t=>[getComputedStyle(t).gridColumnStart,getComputedStyle(t).gridRowStart]);
  assert.deepEqual(span,dims.map(n=>'span '+n));
  await page.locator('#equipment-gun-tab').click();assert.equal(await rail.isVisible(),false);
  await page.locator('#equipment-inventory-tab').click();assert.equal(await category('backpacks').getAttribute('aria-pressed'),'true');
  await page.locator('[data-slot="Backpack"]').click();assert.equal(await category('').getAttribute('aria-pressed'),'true');await search.fill(bag);await page.locator(`[data-item-id="${bag}"]`).click();await page.locator('#equip-selected-item').click();
  const board=page.locator('[data-grid-slot="Backpack"][data-grid-name="main"]');assert.equal(await board.locator('.native-grid-cell').count(),48,'Raid backpack must show its installed 6x8 grid');
  await page.getByRole('button',{name:'All items',exact:true}).click();await search.fill('544fb25a4bdc2dfb738b4567');await page.locator('[data-item-id="544fb25a4bdc2dfb738b4567"]').click();await board.locator('[data-x="0"][data-y="0"]').click();assert.equal(await board.locator('.native-packed-item').count(),1);
  await search.fill('590c661e86f7741e566b646a');await page.locator('[data-item-id="590c661e86f7741e566b646a"]').click();await page.locator('#inventory-rotate').click();await board.locator('[data-x="1"][data-y="0"]').click();assert.equal(await board.locator('.native-packed-item').count(),2);
  await board.locator('[data-x="5"][data-y="7"]').click();assert.match(await page.locator('#equipment-feedback').innerText(),/fit/);assert.equal(await board.locator('.native-packed-item').count(),2);
  await search.fill('54527a984bdc2d4e668b4567');await page.locator('[data-item-id="54527a984bdc2d4e668b4567"]').click();await page.locator('#inventory-stack-count').fill('30');await board.locator('[data-x="0"][data-y="3"]').click();assert.equal(await board.locator('.native-packed-item').count(),3);await page.locator('#inventory-stack-count').fill('20');await page.locator('[data-item-id="54527a984bdc2d4e668b4567"]').dragTo(board.locator('.native-packed-item').filter({hasText:'M855'}));assert.equal(await board.locator('.native-packed-item').filter({hasText:'M855'}).locator('.native-packed-count').innerText(),'50');await board.locator('.native-packed-item').filter({hasText:'Car'}).click();await board.locator('[data-x="2"][data-y="1"]').click();assert.equal(await board.locator('.native-packed-item').count(),3);
  await page.locator('#native-pocket-layout').selectOption('627a4e6b255f7527fb05a0f6');await search.fill('666b11055a706400b717cfa5');await page.locator('[data-item-id="666b11055a706400b717cfa5"]').click();await page.locator('[data-grid-slot="Pockets"][data-grid-name="SpecialSlot1"] .native-grid-cell').click();assert.equal(await page.locator('[data-grid-slot="Pockets"].native-special-grid').count(),3);
  assert.equal(await page.locator('.equipment-loadout > .equipment-panel-heading').isVisible(),false,'Loadout card heading is removed');assert.equal(await page.locator('.equipment-browser > .equipment-panel-heading').isVisible(),false,'Browser card heading is removed');assert.equal(await page.locator('.equipment-slot-options').getAttribute('open'),null,'Slot options stay collapsed');assert.equal(await page.locator('.equipment-toolbar #save-generation').count(),1,'Save belongs to the compact toolbar');
  if(save){await search.fill('');await category('backpacks').click();await page.screenshot({path:path.resolve('.test-output/Equipment Stash and Gear.png')});await page.locator('#save-generation').click();await page.waitForFunction(()=>document.querySelector('#draft-state')?.textContent.startsWith('SAVED')||!document.querySelector('#editor-error')?.hidden);if(await page.locator('#editor-error').isVisible())throw new Error(await page.locator('#editor-error').innerText());const doc=JSON.parse(await fs.readFile(path.join(fixture.modPath,'content','generations.json'),'utf8'));const content=doc.bots[0].inventoryContents.Backpack;assert.equal(content.containerId,bag);assert.equal(content.items.length,3);assert.ok(content.items.some(i=>i.rotated));assert.ok(content.items.some(i=>i.count===50));assert.equal(doc.bots[0].inventoryContents.Pockets.items[0].grid,'SpecialSlot1');console.log('PASS: edited grid contents saved with exact positions, rotations, counts and a fixed native container.');}
  else{await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1920,1080));await search.fill('');await page.locator('.native-storage-panel').evaluate(e=>e.scrollTop=0);await page.locator('.equipment-slot-grid').evaluate(e=>e.scrollTop=0);await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.resolve('.test-output/tarkov-inventory-overview.png'),fullPage:true});await page.locator('.native-storage-Backpack').scrollIntoViewIfNeeded();await page.locator('.equipment-slot-grid').evaluate(e=>e.scrollTop=0);await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.resolve('.test-output/tarkov-inventory-preview.png'),fullPage:true});await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(960,780));assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'Compact layout must not overflow horizontally');await page.screenshot({path:path.resolve('.test-output/tarkov-inventory-compact.png'),fullPage:true});console.log('PASS: native 6x8 grid, click placement, rotation, stack counts, boundary rejection and responsive Tarkov-style layout.');}
  assert.deepEqual(errors,[]);
 }finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
