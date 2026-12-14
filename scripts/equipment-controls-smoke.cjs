const {_electron:electron}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {contentFixture}=require('../tests/content-fixtures.cjs');
const {createSettingsStore}=require('../electron/services/settings.cjs');
async function run(){
 const save=process.argv.includes('--save-fixture'),fixture=save?await contentFixture(true):null;
 const root=fixture?path.join(fixture.root,'settings'):path.resolve('.test-output/real-bot-preview');if(!save)await createSettingsStore(root).save('E:\\SPT 4.1.X');
 const env={...process.env,SPT_GEN_TEST_DATA:root};delete env.ELECTRON_RUN_AS_NODE;
 const launch=process.argv.includes('--packaged')?{executablePath:path.resolve('release/win-unpacked/SPT Generation Tool.exe'),args:[]}:{args:['.']};
 const app=await electron.launch({...launch,env,timeout:30000}),errors=[];
 try{
  const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.waitForFunction(()=>document.body?.dataset.ready==='true');await page.evaluate(()=>localStorage.removeItem('spt-equipment-preview'));
  await page.locator('#open-workspace').click();if(await page.locator('#add-new-npc').isVisible())await page.locator('#add-new-npc').click();if(save){await page.locator('#install-companion').click();await page.waitForFunction(()=>document.querySelector('#install-companion').hidden);}
  if(await page.locator('#add-new-npc').isVisible())await page.locator('#add-new-npc').click();await page.locator('#clone-source-bot').click();await page.locator('#edit-name').fill('Empty-slot NPC');await page.locator('#npc-tab-equipment').click();
  const toggle=page.locator('#equipment-preview-toggle');if(await toggle.getAttribute('aria-checked')==='false')await toggle.click();
  const ready=()=>page.waitForFunction(()=>document.querySelector('#bot-character-canvas')?.dataset.loaded==='true',null,{timeout:120000});if(!save)await ready();
  const canvas=save?null:await page.locator('#bot-character-canvas canvas').elementHandle();
  await toggle.click();assert.equal(await page.locator('.npc-live-panel').isVisible(),false);
  const left=await page.locator('.equipment-loadout').boundingBox(),middle=await page.locator('.equipment-browser').boundingBox();assert.ok(Math.abs(left.width-middle.width)<=1,'Hidden-preview panels must split available space equally');
  if(!save){const time=await page.locator('#bot-character-canvas').getAttribute('data-animation-time');await page.waitForTimeout(150);assert.equal(await page.locator('#bot-character-canvas').getAttribute('data-animation-time'),time);}
  await page.locator('[data-slot="Headwear"]').click({button:'right'});await page.getByRole('menuitem',{name:'Discard',exact:true}).click();assert.equal(await page.locator('[data-slot="Headwear"] .equipment-slot-item').innerText(),'Empty');assert.match(await page.locator('[data-slot="Headwear"] .equipment-slot-state').innerText(),/KEPT EMPTY/);
  await page.locator('#npc-tab-appearance').click();assert.equal(await page.locator('.npc-live-panel').isVisible(),true);await page.locator('#npc-tab-equipment').click();assert.equal(await page.locator('.npc-live-panel').isVisible(),false);
  if(save){await page.locator('#save-generation').click();await page.waitForFunction(()=>document.querySelector('#draft-state')?.textContent.startsWith('SAVED'));const doc=JSON.parse(await fs.readFile(path.join(fixture.modPath,'content','generations.json'),'utf8'));assert.deepEqual(doc.bots[0].equipment.Headwear,[]);}
  else{await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1600,1000));await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.resolve('.test-output/equipment-preview-hidden.png'),fullPage:true});}
  await toggle.click();assert.equal(await page.locator('.npc-live-panel').isVisible(),true);if(!save){await ready();assert.equal(await page.evaluate(e=>e.isConnected,canvas),true);}
  await page.locator('.equipment-slot-options > summary').click();await page.getByRole('button',{name:'Use base pool',exact:true}).click();assert.match(await page.locator('[data-slot="Headwear"] .equipment-slot-state').innerText(),/INHERITED/);
  assert.deepEqual(errors,[]);console.log('PASS: preview toggle produces equal columns, pauses animation and retains its canvas; right-click clears inherited gear, persists an empty override, and base-pool reset restores inheritance.');
 }finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
