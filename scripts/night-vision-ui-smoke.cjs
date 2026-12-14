const {_electron:electron}=require('playwright'),fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const {contentFixture,write,BANDAGE}=require('../tests/content-fixtures.cjs');
const id='5c0e534186f7747fa1419867',read=async file=>JSON.parse(await fs.readFile(file,'utf8'));
(async()=>{
 const f=await contentFixture(true),source='E:/SPT 4.1.X/SPT_Runtime/SPT_Data/database';
 const info=await read(path.join(source,'templates/items.json')),tf=path.join(f.db,'templates/items.json'),hf=path.join(f.db,'templates/handbook.json'),t=await read(tf),h=await read(hf);
 for(let k=id;k&&info[k]&&!t[k];k=info[k]._parent)t[k]=info[k];
 h.Items.push({Id:id,ParentId:'54009119af1c881c07000029',Price:40000});await write(tf,t);await write(hf,h);
 const buff=t[id]._props.StimulatorBuffs,global=await read(path.join(source,'globals.json'));
 await write(path.join(f.db,'globals.json'),{ItemPresets:{},config:{Health:{Effects:{Stimulator:{Buffs:{[buff]:global.config.Health.Effects.Stimulator.Buffs[buff]}}}}}});
 const core=path.join(f.installation,'BepInEx','core');await fs.mkdir(core,{recursive:true});await fs.writeFile(path.join(core,'BepInEx.dll'),'test marker');
 await f.service.install();assert.equal((await f.service.workspace()).status.clientInstalled,true);
 const env={...process.env,SPT_GEN_TEST_HIDDEN:'1',SPT_GEN_TEST_DATA:path.join(f.root,'settings')};delete env.ELECTRON_RUN_AS_NODE;
 const app=await electron.launch({args:['.'],env}),errors=[];
 try{
  const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.waitForFunction(()=>document.body?.dataset.ready==='true');
  await page.locator('#maximize').click();
  await page.locator('[data-home-kind="items"]').click();await page.locator('#item-catalog-search').fill(id);
  await page.locator('[data-catalog-item="'+id+'"]').click();await page.getByRole('button',{name:'Clone this item',exact:true}).click();
  await page.getByRole('button',{name:'Identity',exact:true}).click();await page.locator('#edit-name').fill('Duskline integration test');
  await page.getByRole('button',{name:'Edit effects',exact:true}).click();
  await page.getByRole('button',{name:'Add Night Vision',exact:true}).click();
  const min=page.locator('[data-night-vision="minSeconds"]'),max=page.locator('[data-night-vision="maxSeconds"]');
  assert.equal(await min.inputValue(),'120');assert.equal(await max.inputValue(),'300');
  await min.fill('35');await max.fill('75');await max.press('Tab');
  assert.match(await page.locator('.item-inspect-fx.active').innerText(),/35.75s/);
  await page.getByRole('button',{name:'Remove Night Vision',exact:true}).click();
  await page.getByRole('button',{name:'Add Night Vision',exact:true}).click();await min.fill('45');await max.fill('100');
  await page.locator('#save-generation').click();
  await page.waitForFunction(()=>document.querySelector('#draft-state')?.textContent.startsWith('SAVED')||!document.querySelector('#editor-error')?.hidden);
  if(await page.locator('#editor-error').isVisible())throw Error(await page.locator('#editor-error').innerText());
  const docpath=path.join(f.modPath,'content/generations.json'),saved=(await read(docpath)).items[0];assert.deepEqual(saved.nightVision,{minSeconds:45,maxSeconds:100});assert.equal(saved.stimEffects,undefined);
  await write(path.resolve('.test-output/night-vision-fixture.json'),saved);
  if(await page.getByRole('button',{name:'Edit effects',exact:true}).isVisible())await page.getByRole('button',{name:'Edit effects',exact:true}).click();
  await page.getByRole('button',{name:'Night Vision',exact:true}).click();
  assert.equal(await min.inputValue(),'45');assert.equal(await max.inputValue(),'100');assert.deepEqual(errors,[]);
  console.log('PASS: real Item Workshop added, edited, removed, saved and reopened the adjustable Night Vision row without modifying native effects.');
 }finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
})().catch(e=>{console.error(e);process.exitCode=1});
