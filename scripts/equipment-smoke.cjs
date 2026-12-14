const {_electron:electron}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const {createSettingsStore}=require('../electron/services/settings.cjs');
async function run(){
 const root=path.resolve('.test-output/real-bot-preview');await createSettingsStore(root).save('E:\\SPT 4.1.X');
 const env={...process.env,SPT_GEN_TEST_DATA:root};delete env.ELECTRON_RUN_AS_NODE;
 const launch=process.argv.includes('--packaged')?{executablePath:path.resolve('release/win-unpacked/SPT Generation Tool.exe'),args:[]}:{args:['.']};
 const app=await electron.launch({...launch,env,timeout:30000});const errors=[];
 try{
  const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.waitForFunction(()=>document.body.dataset.ready==='true');await page.locator('#open-workspace').click();if(await page.locator('#add-new-npc').isVisible())await page.locator('#add-new-npc').click();if(await page.locator('#add-new-npc').isVisible())await page.locator('#add-new-npc').click();await page.locator('#clone-source-bot').click();await page.locator('#edit-name').fill('Equipment preview NPC');await page.locator('#npc-tab-equipment').click();if(await page.locator('#equipment-preview-toggle').getAttribute('aria-checked')==='false')await page.locator('#equipment-preview-toggle').click();
  const ready=()=>page.waitForFunction(()=>document.querySelector('#bot-character-canvas')?.dataset.loaded==='true',null,{timeout:120000});await ready();
  const canvas=await page.locator('#bot-character-canvas canvas').elementHandle();
  const data=await page.evaluate(()=>window.spt.getWorkspace());assert.ok(data.catalog.items.length>4000);assert.equal(await page.locator('.equipment-slot').count(),13);
  const helmets=data.catalog.items.filter(i=>data.catalog.equipment.Headwear.includes(i.id)),helmet=helmets.find(i=>i.name.includes('6B47')) || helmets[0],second=helmets.find(i=>i.id!==helmet.id);
  await page.locator('#equipment-search').fill(helmet.id);await page.locator(`[data-item-id="${helmet.id}"]`).click();await page.locator('#equip-selected-item').click();await ready();
  assert.match(await page.locator('[data-slot="Headwear"] .equipment-slot-state').innerText(),/CUSTOM/);
  await page.locator(`[data-item-id="${helmet.id}"]`).dragTo(page.locator('[data-slot="Headwear"]'));await ready();
  await page.locator('#equipment-search').fill(second.id);await page.locator(`[data-item-id="${second.id}"]`).click();await page.locator('#add-equipment-alternative').click();await ready();assert.equal(await page.locator('.equipment-pool-item').count(),2);
  await page.locator('#equipment-search').fill('544fb25a4bdc2dfb738b4567');await page.locator('[data-item-id="544fb25a4bdc2dfb738b4567"]').click();assert.equal(await page.locator('#equip-selected-item').isDisabled(),true,'Medical items cannot be equipped as headwear');
  await page.locator('[data-item-id="544fb25a4bdc2dfb738b4567"]').dragTo(page.locator('[data-slot="Headwear"]'));assert.equal(await page.locator('.equipment-pool-item').count(),2);assert.match(await page.locator('#equipment-feedback').innerText(),/cannot be equipped/);
  await page.locator('#equipment-search').fill(helmet.id);await page.locator(`[data-item-id="${helmet.id}"]`).click();await page.locator('#add-equipment-alternative').click();await ready();
  await page.locator('#equipment-search').fill('');
  await page.waitForFunction(()=>document.querySelectorAll('[data-icon-source="item"]').length>0);
  const layout=async()=>{const left=await page.locator('.equipment-loadout').boundingBox(),middle=await page.locator('.equipment-browser').boundingBox(),right=await page.locator('.npc-live-panel').boundingBox();assert.ok(left.x+left.width<=middle.x+1&&middle.x+middle.width<=right.x+1,'Equipment, browser, preview must be left-to-right');assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);};
  await layout();const before=await page.locator('.npc-live-panel').boundingBox();const list=await page.locator('#equipment-item-scroll').boundingBox();await page.mouse.move(list.x+list.width/2,list.y+80);await page.mouse.wheel(0,1100);await page.waitForFunction(()=>document.querySelector('#equipment-item-scroll').scrollTop>0);assert.equal((await page.locator('.npc-live-panel').boundingBox()).y,before.y);
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1920,1080));await layout();await page.locator('#equipment-item-scroll').evaluate(e=>e.scrollTop=0);await page.screenshot({path:path.resolve('.test-output/equipment-preview.png'),fullPage:true});
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(960,780));await layout();await page.screenshot({path:path.resolve('.test-output/equipment-compact.png'),fullPage:true});
  await page.locator('#npc-tab-appearance').click();await ready();await page.locator('#npc-tab-equipment').click();await ready();assert.equal(await page.evaluate(e=>e.isConnected,canvas),true);assert.equal(await page.locator('.equipment-pool-item').count(),2);
  await page.locator('.equipment-slot-options > summary').click();await page.getByRole('button',{name:'Use base pool',exact:true}).click();await ready();assert.match(await page.locator('[data-slot="Headwear"] .equipment-slot-state').innerText(),/INHERITED/);
  assert.deepEqual(errors,[]);console.log('PASS: three columns at 960/1260/1920px, full item inventory, native icons, independent scrolling, compatible equipment/pool editing, live wearable preview, retained canvas and reset.');
 }finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
