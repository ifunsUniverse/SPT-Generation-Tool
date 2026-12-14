const {_electron:electron}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs/promises');
const {createSettingsStore}=require('../electron/services/settings.cjs');
(async()=>{
 const home=path.resolve('.test-output/handguard-parity');
 const root=path.join(home,'actual-ui');await createSettingsStore(root).save('E:/SPT 4.1.X');
 await fs.cp(path.resolve('.test-output/weapon-components'),path.join(root,'weapon-preview-cache'),{recursive:true});
 const env={...process.env,SPT_GEN_TEST_DATA:root,SPT_GEN_TEST_HIDDEN:'1'};delete env.ELECTRON_RUN_AS_NODE;
 const app=await electron.launch({args:['.'],env}),errors=[];
 try{
  const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));
  await page.waitForFunction(()=>document.body?.dataset.ready==='true');
  await page.locator('[data-home-kind="bots"]').click();
  await page.locator('#npc-gallery #add-new-npc').click();
  await page.locator('#clone-source-bot').click();
  await page.locator('#npc-tab-equipment').click();
  await page.locator('#equipment-gun-tab').click();
  await page.locator('#gun-base-search').fill('ADAR');
  await page.locator('[data-gun-item="5c07c60e0db834002330051f"]').click();
  await page.waitForFunction(()=>document.querySelector('#weapon-build-canvas')?.dataset.loaded==='true',null,{timeout:90000});
  const loaded=page.locator('#weapon-build-canvas');
  assert.ok(JSON.parse(await loaded.getAttribute('data-rendered-paths')).some(s=>s.endsWith('/mod_handguard')));
  await loaded.screenshot({path:path.join(home,'ADAR-fixed-in-Gun-Builder.png')});
  await page.locator('#equipment-inventory-tab').click();
  assert.equal(await page.getByRole('navigation',{name:'Stash categories'}).isVisible(),true);
  assert.deepEqual(errors,[]);
  console.log('PASS: ADAR loaded with handguard from Character Workshop; inventory navigation still works.');
 } finally {await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
})().catch(e=>{console.error(e);process.exitCode=1});
