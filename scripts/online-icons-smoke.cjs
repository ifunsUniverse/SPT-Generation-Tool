const {_electron:electron}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const {createSettingsStore}=require('../electron/services/settings.cjs');
async function run(){
 const root=path.resolve('.test-output/real-bot-preview');await createSettingsStore(root).save('E:\\SPT 4.1.X');
 const env={...process.env,SPT_GEN_TEST_DATA:root};delete env.ELECTRON_RUN_AS_NODE;
 const launch=process.argv.includes('--packaged')?{executablePath:path.resolve('release/win-unpacked/SPT Generation Tool.exe'),args:[]}:{args:['.']};
 const app=await electron.launch({...launch,env,timeout:30000}),errors=[];
 try{
  const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.waitForFunction(()=>document.body.dataset.ready==='true');await page.locator('#open-workspace').click();if(await page.locator('#add-new-npc').isVisible())await page.locator('#add-new-npc').click();if(await page.locator('#add-new-npc').isVisible())await page.locator('#add-new-npc').click();await page.locator('#clone-source-bot').click();await page.locator('#npc-tab-equipment').click();if(await page.locator('#equipment-preview-toggle').getAttribute('aria-checked')==='false')await page.locator('#equipment-preview-toggle').click();
  await page.waitForFunction(()=>document.querySelector('#bot-character-canvas')?.dataset.loaded==='true',null,{timeout:120000});
  await page.locator('#equipment-search').fill('5447a9cd4bdc2dbd208b4567');const tile=page.locator('[data-item-id="5447a9cd4bdc2dbd208b4567"]');await tile.click();
  await page.waitForFunction(()=>document.querySelector('[data-item-id="5447a9cd4bdc2dbd208b4567"] [data-icon-source="tarkov-dev"] img')?.naturalWidth>0,null,{timeout:30000});
  assert.equal(await tile.locator('.category-image-label').count(),0,'An actual online image cannot be labeled as a category placeholder');
  await page.locator('#equipment-search').fill('');await page.locator('#equipment-category').selectOption({label:'Assault rifles'});
  await page.waitForFunction(()=>document.querySelectorAll('#equipment-item-grid [data-icon-source="tarkov-dev"] img').length>=3,null,{timeout:30000});
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1600,1000));await page.evaluate(()=>scrollTo(0,0));
  await page.screenshot({path:path.resolve('.test-output/online-item-icons-preview.png'),fullPage:true});
  assert.deepEqual(errors,[]);console.log('PASS: missing native M4 icon is replaced by a real loaded Tarkov.dev image; rifle grid uses real item pictures without category labels.');
 }finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
