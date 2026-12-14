const {_electron:electron}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {createSettingsStore}=require('../electron/services/settings.cjs');
const {contentFixture}=require('../tests/content-fixtures.cjs');
async function run(){
 const save=process.argv.includes('--save-fixture');let fixture;
 let settingsRoot=path.resolve('.test-output/real-bot-preview');
 if(save){fixture=await contentFixture(true);settingsRoot=path.join(fixture.root,'settings');const db='E:\\SPT 4.1.X\\SPT_Runtime\\SPT_Data\\database';for(const file of ['templates/items.json','templates/handbook.json','globals.json','locales/global/en.json'])await fs.copyFile(path.join(db,file),path.join(fixture.db,file));}
 else await createSettingsStore(settingsRoot).save('E:\\SPT 4.1.X');
 const env={...process.env,SPT_GEN_TEST_DATA:settingsRoot};delete env.ELECTRON_RUN_AS_NODE;
 const launch=process.argv.includes('--packaged')?{executablePath:path.resolve('release/win-unpacked/SPT Generation Tool.exe'),args:[]}:{args:['.']};
 const app=await electron.launch({...launch,env,timeout:30000}),errors=[];
 try{
  await app.evaluate(({dialog})=>dialog.showMessageBox=async()=>({response:0}));const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.waitForFunction(()=>document.body.dataset.ready==='true');await page.locator('#open-workspace').click();if(await page.locator('#add-new-npc').isVisible())await page.locator('#add-new-npc').click();
  if(save){await page.locator('#install-companion').click();await page.waitForFunction(()=>document.querySelector('#install-companion').hidden);}
  if(await page.locator('#add-new-npc').isVisible())await page.locator('#add-new-npc').click();await page.locator('#clone-source-bot').click();await page.locator('#edit-name').fill('Weapon builder smoke NPC');await page.locator('#npc-tab-equipment').click();if(await page.locator('#equipment-preview-toggle').getAttribute('aria-checked')==='false')await page.locator('#equipment-preview-toggle').click();
  if(!save)await page.waitForFunction(()=>document.querySelector('#bot-character-canvas')?.dataset.loaded==='true',null,{timeout:120000});
  const canvas=save?null:await page.locator('#bot-character-canvas canvas').elementHandle();
  await page.locator('#equipment-gun-tab').click();await page.locator('#gun-base-list .gun-item-card').first().waitFor();assert.equal(await page.locator('#gun-base-list .gun-item-card').count(),159);
  await page.locator('#gun-base-search').fill('Glock 19X');await page.locator('[data-gun-item="63088377b5cd696784087147"]').click();
  await page.locator('[data-attachment-path="root/mod_barrel"]').click();assert.equal(await page.locator('#gun-compatible-parts .gun-item-card').count(),1);assert.equal(await page.locator('#gun-compatible-parts [data-gun-item="55d35ee94bdc2d61338b4568"]').count(),0);
  if(save){await page.locator('#save-generation').click();assert.match(await page.locator('#editor-error').innerText(),/Finalize and equip/);}
  await page.getByRole('button',{name:'Remove attachment and its children',exact:true}).click();assert.match(await page.locator('#gun-validation').innerText(),/Required/);
  await page.getByRole('button',{name:'Review & equip →',exact:true}).click();assert.equal(await page.locator('#finalize-gun').isDisabled(),true);
  await page.getByRole('button',{name:'← Edit attachments',exact:true}).click();await page.getByRole('button',{name:'Factory default',exact:true}).click();
  assert.equal(await page.locator('#gun-validation').getAttribute('data-valid'),'true');
  await page.getByRole('button',{name:'Review & equip →',exact:true}).click();assert.equal(await page.locator('[data-weapon-slot="Holster"]').getAttribute('aria-pressed'),'true');await page.locator('#finalize-gun').click();
  assert.match(await page.locator('[data-slot="Holster"] .equipment-slot-state').innerText(),/BUILD/);
  await page.locator('.gun-step[data-step="1"]').click();await page.locator('#gun-base-search').fill('M4A1');await page.locator('[data-gun-item="5447a9cd4bdc2dbd208b4567"]').click();
  assert.ok(await page.locator('[data-attachment-path^="root/mod_reciever/"]').count()>0);assert.equal(await page.locator('#gun-validation').getAttribute('data-valid'),'true');
  if(!save){await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1600,1000));await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.resolve('.test-output/gun-builder-attachments.png'),fullPage:true});}
  await page.getByRole('button',{name:'Review & equip →',exact:true}).click();assert.equal(await page.locator('[data-weapon-slot="Holster"]').isDisabled(),true);await page.locator('[data-weapon-slot="SecondPrimaryWeapon"]').click();await page.locator('#finalize-gun').click();assert.match(await page.locator('[data-slot="SecondPrimaryWeapon"] .equipment-slot-state').innerText(),/BUILD/);
  await page.locator('#equipment-inventory-tab').click();assert.equal(await page.locator('#equipment-search').isVisible(),true);await page.locator('#equipment-gun-tab').click();assert.equal(await page.locator('#finalize-gun').isVisible(),true);
  if(save){await page.locator('#save-generation').click();await page.waitForFunction(()=>document.querySelector('#draft-state')?.textContent.startsWith('SAVED'));const doc=JSON.parse(await fs.readFile(path.join(fixture.modPath,'content','generations.json'),'utf8'));assert.equal(doc.bots[0].weaponBuilds.Holster.baseId,'63088377b5cd696784087147');assert.equal(doc.bots[0].weaponBuilds.SecondPrimaryWeapon.baseId,'5447a9cd4bdc2dbd208b4567');assert.ok(!doc.bots[0]._gunBuilder);assert.ok(!doc.bots[0].equipment.Holster);await page.locator('[data-slot="Holster"]').click({button:'right'});await page.locator('#save-generation').click();await page.waitForFunction(()=>document.querySelector('#draft-state')?.textContent.startsWith('SAVED')||!document.querySelector('#editor-error')?.hidden);if(await page.locator('#editor-error').isVisible())throw new Error(await page.locator('#editor-error').innerText());const cleared=JSON.parse(await fs.readFile(path.join(fixture.modPath,'content','generations.json'),'utf8'));assert.deepEqual(cleared.bots[0].equipment.Holster,[]);assert.ok(!cleared.bots[0].weaponBuilds.Holster);assert.ok(cleared.bots[0].weaponBuilds.SecondPrimaryWeapon);console.log('PASS: exact gun builds save; right-click removal clears a finalized gun while preserving the other weapon build.');}
  else{assert.equal(await page.evaluate(e=>e.isConnected,canvas),true);await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.resolve('.test-output/gun-builder-preview.png'),fullPage:true});console.log('PASS: all 159 gun bases, compatible-only attachment selection, required-part blocking, child slots, three destination choices and live viewport retention.');}
  assert.deepEqual(errors,[]);
 }finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
}
run().catch(e=>{console.error(e);process.exitCode=1;});

