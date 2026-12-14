const {_electron:electron}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const {contentFixture,BANDAGE}=require('../tests/content-fixtures.cjs');
const {createSettingsStore}=require('../electron/services/settings.cjs');

(async()=>{
 const fixture=await contentFixture(true);await fixture.service.install();
 const item=(await fixture.service.draft('items')).definition;Object.assign(item,{name:'Delete me item',description:'Test item',shortName:'Delete',cloneFrom:BANDAGE,price:1000});
 await fixture.service.save({kind:'items',definition:item,expectedDocumentRevision:0});
 const bot=(await fixture.service.draft('bots')).definition;Object.assign(bot,{name:'Delete me bot',description:'Test bot'});
 await fixture.service.save({kind:'bots',definition:bot,expectedDocumentRevision:1});
 const root=path.resolve('.test-output/delete-ui-profile');await createSettingsStore(root).save(fixture.installation);
 const env={...process.env,SPT_GEN_TEST_DATA:root,SPT_GEN_TEST_HIDDEN:'1'};delete env.ELECTRON_RUN_AS_NODE;
 const unpacked=process.argv.includes('--unpacked');
 const app=await electron.launch(unpacked?{executablePath:path.resolve('release/win-unpacked/SPT Generation Tool.exe'),args:['--user-data-dir='+root],env,timeout:60000}:{args:['.'],env,timeout:30000});
 try{
  const page=await app.firstWindow(),errors=[];page.on('pageerror',e=>errors.push(e.stack||e.message));
  await app.evaluate(({BrowserWindow,dialog})=>{BrowserWindow.getAllWindows()[0].hide();dialog.showMessageBox=async()=>({response:1});});
  await page.waitForFunction(()=>document.body?.dataset.ready==='true');
  await page.locator('#open-workspace').click();
  await page.locator('.npc-gallery-delete').waitFor({timeout:30000});
  await page.locator('.npc-gallery-delete').click();
  await page.waitForFunction(()=>!document.querySelector('[data-npc-id]'));
  assert.equal((await fixture.service.workspace()).document.bots.length,0);
  await page.locator('[data-workspace-shortcut="items"]').click();
  await page.locator('#item-saved-tab').click();
  await page.locator('#organize-saved-items').click();
  await page.waitForFunction(()=>document.querySelector('.stash-info [role="status"]:last-child')?.textContent?.includes('Organized'));
  assert.ok((await require('node:fs/promises').readdir(path.join(fixture.modPath,'CustomItems'))).length>0);
  const tile=page.locator(`[data-catalog-item="${item.id}"]`);await tile.waitFor();
  await tile.click({button:'right'});
  await page.getByRole('menuitem',{name:'Delete item'}).click();
  await page.waitForFunction(id=>!document.querySelector(`[data-catalog-item="${id}"]`),item.id);
  assert.equal((await fixture.service.workspace()).document.items.length,0);
  assert.deepEqual(errors,[]);
  console.log('PASS bot trash and item context menu confirm deletion in isolated SPT fixture.');
 }finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
})().catch(e=>{console.error(e);process.exitCode=1;});
