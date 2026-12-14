const {_electron:electron}=require('playwright'),fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const {contentFixture,write,BANDAGE}=require('../tests/content-fixtures.cjs');
(async()=>{
 const f=await contentFixture(true),root=path.resolve('.test-output/story-case-files');
 const core=path.join(f.installation,'BepInEx','core');await fs.mkdir(core,{recursive:true});await fs.writeFile(path.join(core,'BepInEx.dll'),'test marker');
 await write(path.join(f.db,'locations','woods','looseLoot.json'),{spawnpoints:[{template:{Id:'test-case-loot',Items:[{_tpl:BANDAGE,composedKey:'trigger'}]},itemDistribution:[{composedKey:{key:'trigger'},relativeProbability:100}]}]});
 await f.service.install();
 const bot=(await f.service.draft('bots')).definition;bot.name='Slate Courier';
 const leader=(await f.service.save({kind:'bots',definition:bot,expectedDocumentRevision:0})).definition;
 const item=(await f.service.draft('items')).definition;Object.assign(item,{cloneFrom:BANDAGE,name:'Sealed radio',shortName:'Radio',price:5000,lootDistribution:{enabled:true,mode:'source',chancePercent:5,looseLoot:true,containerLoot:false,maps:['woods'],containers:[]}});
 const trigger=(await f.service.save({kind:'items',definition:item,expectedDocumentRevision:1})).definition;
 const env={...process.env,SPT_GEN_TEST_HIDDEN:'1',SPT_GEN_TEST_DATA:path.join(f.root,'settings')};delete env.ELECTRON_RUN_AS_NODE;
 const app=await electron.launch({args:['.'],env}),errors=[];
 try{
  const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.waitForFunction(()=>document.body?.dataset.ready==='true');
  await page.locator('#maximize').click();await page.locator('[data-home-kind="bots"]').click();await page.locator('#tab-encounters').click();
  await page.locator('.encounter-dossier').waitFor();assert.equal(await page.locator('.encounter-file').count(),0);
  assert.deepEqual(await page.locator('.encounter-ready-count').allTextContents(),['0','0']);
  await page.locator('.encounter-create').click();await page.locator('#edit-name').fill('The Signal File');
  await page.locator('#edit-description').fill('A sealed radio starts a three-stage story.');
  await page.locator('#edit-trigger-item').fill(trigger.id);
  for(let i=0;i<3;i++){await page.locator('#edit-stage-'+i+'-bot').fill(leader.id);await page.locator('#edit-stage-'+i+'-count').fill(String(i+1));}
  const save=page.locator('#save-generation');await save.click();
  await page.waitForFunction(()=>document.querySelector('#draft-state')?.textContent.startsWith('SAVED')||!document.querySelector('#editor-error')?.hidden);
  if(await page.locator('#editor-error').isVisible())throw Error(await page.locator('#editor-error').innerText());
  const doc=JSON.parse(await fs.readFile(path.join(f.modPath,'content/generations.json'),'utf8')),out=doc.encounters[0];
  assert.equal(out.triggerItemId,trigger.id);assert.equal(out.requiredExtracts,3);
  assert.deepEqual(out.stages.map(v=>[v.botId,v.count]),[[leader.id,1],[leader.id,2],[leader.id,3]]);
  await fs.mkdir(root,{recursive:true});await page.screenshot({path:path.join(root,'Case file editor.png')});
  await page.locator('.encounter-return').click();
  const search=page.getByRole('searchbox',{name:'Search case files'}),file=page.getByRole('button',{name:'Open case: The Signal File'});
  await file.waitFor();await search.fill('missing');assert.equal(await file.count(),0);await search.fill('sealed radio');await file.waitFor();
  await search.fill('');await page.screenshot({path:path.join(root,'Case file library.png')});
  await file.click();assert.match(await page.locator('#edit-trigger-item').inputValue(),/Sealed radio/);
  await page.locator('.encounter-return').click();await page.locator('#tab-bots').click();await page.locator('.npc-directory').waitFor();
  assert.deepEqual(errors,[]);console.log('PASS: empty case library, readiness counts, new case, real save, trigger and stages preserved, case filter, reopen and return to NPCs.');
 }finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
})().catch(e=>{console.error(e);process.exitCode=1});
