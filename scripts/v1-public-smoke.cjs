
const {_electron:electron}=require('playwright'),path=require('node:path'),fs=require('node:fs/promises'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {contentFixture,write,BANDAGE,TRADER}=require('../tests/content-fixtures.cjs');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
(async()=>{
 const fresh=process.argv.includes('--fresh');
 const f=await contentFixture(true);
 const core=path.join(f.installation,'BepInEx','core');await fs.mkdir(core,{recursive:true});await fs.writeFile(path.join(core,'BepInEx.dll'),'test marker');
 let savedFile,original;
 if(!fresh){
  await write(path.join(f.db,'locations','woods','looseLoot.json'),{spawnpoints:[{template:{Id:'test-case-loot',Items:[{_tpl:BANDAGE,composedKey:'trigger'}]},itemDistribution:[{composedKey:{key:'trigger'},relativeProbability:100}]}]});
  await f.service.install();
  const item=(await f.service.draft('items')).definition;
  Object.assign(item,{cloneFrom:BANDAGE,name:'V1 Fixture Item',shortName:'Item',price:990,lootDistribution:{enabled:true,mode:'source',chancePercent:5,looseLoot:true,containerLoot:false,maps:['woods'],containers:[]}});
  await f.service.save({kind:'items',definition:item,expectedDocumentRevision:0});
  const bot=(await f.service.draft('bots')).definition;
  bot.name='V1 Fixture NPC';await f.service.save({kind:'bots',definition:bot,expectedDocumentRevision:1});
  const encounter=(await f.service.draft('encounters')).definition;
  Object.assign(encounter,{name:'Unfinished developer case',triggerItemId:item.id,stages:Array.from({length:3},()=>({botId:bot.id,count:1}))});
  await f.service.save({kind:'encounters',definition:encounter,expectedDocumentRevision:2});
  savedFile=path.join(f.modPath,'content','generations.json');original=await fs.readFile(savedFile);
 }
 const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
 const exe=path.resolve(process.env.SPT_V1_EXE||'release/v1-rc2/win-unpacked/SPT Generation Tool.exe');
 const app=await electron.launch({executablePath:exe,args:['--user-data-dir='+path.join(f.root,'settings')],env});
 try{
  const page=await app.firstWindow(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  const details=await app.evaluate(({app})=>({packaged:app.isPackaged,v:app.getVersion(),root:app.getPath('userData'),resources:process.resourcesPath}));
  assert.deepEqual(path.normalize(details.root).toLowerCase(),path.join(f.root,'settings').toLowerCase(),'Never test against your real app profile');
  assert.equal(details.packaged,true);assert.equal(details.v,'1.0.0-rc.2');
  await page.waitForFunction(()=>document.body?.dataset.ready==='true');
  await app.evaluate(()=>{ const fetcher=globalThis.fetch;globalThis.releaseIconRequests=0;globalThis.fetch=(url,...args)=>{if(String(url).includes('tarkov.dev')){globalThis.releaseIconRequests++;throw Error('Unexpected remote icon request');}return fetcher(url,...args);}; });
  const setup=await page.evaluate(()=>window.spt.getSetup());assert.equal(setup.features.storyEncounters,false);
  assert.equal(path.normalize(setup.installation.rootPath).toLowerCase(),path.normalize(f.installation).toLowerCase(),'Never test against live SPT');
  const r=details.resources,bundle=path.join(r,'server-mod');
  const marker=JSON.parse(await fs.readFile(path.join(bundle,'loader-manifest.json'),'utf8'));
  assert.equal(marker.storyEncountersEnabled,false);
  assert.equal(marker.version,'1.0.0-rc.2');
  assert.equal(marker.testedSptVersion,'4.1.6');
  assert.equal(marker.clientGuid,marker.modGuid);
  for(const [name,expected] of [['SPT.Generation.dll',marker.sha256],['SPT.Generation.Client.dll',marker.client.sha256]])assert.equal(hash(await fs.readFile(path.join(bundle,name))),expected);
  await fs.access(path.join(r,'model-reader','model-reader.exe'));
  await fs.access(path.join(r,'raid-viewer','SPT-Raid-Viewer.exe'));
  assert.equal((await fs.readdir(r)).some(n=>/director/i.test(n)),false);
  const pre=await page.evaluate(()=>window.spt.getWorkspace());assert.equal(pre.ok,true);
  if(!fresh)assert.equal(pre.status.updateRequired,true);
  else assert.equal(pre.status.installed,false);
  const home=page.locator('#home-companion'),install=page.locator('#home-companion-install');
 await page.waitForFunction(expected=>document.getElementById('home-companion')?.dataset.state===expected,fresh?'missing':'update');
 await install.click();
 await page.waitForFunction(()=>document.getElementById('home-companion')?.dataset.state==='ready');
 if(fresh){
   const file=path.join(f.modPath,'content','generations.json');
   const before=await fs.readFile(file);
   const dll=path.join(f.modPath,'SPT.Generation.dll');
   await fs.unlink(dll);
   await page.locator('#home-companion-scan').click();
   await page.waitForFunction(()=>document.getElementById('home-companion')?.dataset.state==='repair');
   await assert.rejects(fs.access(dll),{code:'ENOENT'});
   assert.match(await install.innerText(),/Reinstall/);
   await install.click();
   await page.waitForFunction(()=>document.getElementById('home-companion')?.dataset.state==='ready');
   assert.deepEqual(await fs.readFile(file),before);
   await fs.unlink(path.join(f.installation,'BepInEx','plugins','SPT-Generation','SPT.Generation.Client.dll'));
   await page.reload();
   await page.waitForFunction(()=>document.getElementById('home-companion')?.dataset.state==='repair');
   assert.match(await home.innerText(),/In-game companion needs repair/);
   await install.click();
   await page.waitForFunction(()=>document.getElementById('home-companion')?.dataset.state==='ready');
 }
  const installedMarker=JSON.parse(await fs.readFile(path.join(f.modPath,'loader-manifest.json'),'utf8'));
  const client=JSON.parse(await fs.readFile(path.join(f.installation,'BepInEx','plugins','SPT-Generation','client-settings.json'),'utf8'));
  assert.equal(installedMarker.storyEncountersEnabled,false);assert.equal(client.storyEncountersEnabled,false);
  if(!fresh)assert.deepEqual(await fs.readFile(savedFile),original);
  // Verify both visible and backend release gates.
  await page.locator('#maximize').click();await page.locator('[data-home-kind="bots"]').click();
  await page.locator('.npc-directory').waitFor();assert.equal(await page.locator('#tab-encounters').isDisabled(),true);
  assert.match(await page.locator('#tab-encounters').innerText(),/unavailable/i);
  await page.locator('#tab-bots').focus();await page.keyboard.press('End');
  assert.equal(await page.locator('#generation-workspace').getAttribute('data-kind'),'bots');
  for(const result of await page.evaluate(async()=>[await spt.newDefinition('encounters'),await spt.saveDefinition({kind:'encounters'}),await spt.exportDirectorPack({})]))assert.equal(result.ok,false);
  const nav=async(kind,selector)=>{await page.locator('[data-trader-nav="'+kind+'"]').click();await page.locator(selector).first().waitFor({timeout:12000});};
  await nav('items','.item-stash-browser');await nav('traders','.trader-gallery');await nav('raid','.raid-workspace');await nav('zones','.zone-workspace-panel');await nav('bots','.npc-directory');
  const saved=await page.evaluate(async data=>{
    let current=await spt.getWorkspace();const counts={};
    for(const [kind,seed] of Object.entries(data)){
     const d=await spt.newDefinition(kind);if(!d.ok)return d;
     const res=await spt.saveDefinition({kind,definition:{...d.definition,...seed},expectedDocumentRevision:current.document.revision});
     if(!res.ok)return res;current=res;counts[kind]=res.definition.id;
    }
    return {ok:true,counts,document:(await spt.refreshWorkspace()).document};
  },{bots:{name:'Release test NPC'},items:{name:'Release test bandage',shortName:'Test',price:1000,cloneFrom:BANDAGE},
     traders:{name:'Release test trader',nickname:'Tester',cloneFrom:TRADER},quests:{name:'Release test quest',traderId:TRADER,objectives:[{type:'survive',count:1,location:''}]}});
  assert.equal(saved.ok,true,saved.message);
  for(const [kind,id] of Object.entries(saved.counts))assert.ok(saved.document[kind].some(x=>x.id===id));
  assert.equal(saved.document.encounters.length,fresh?0:1);
  const icons=await page.evaluate(id=>window.spt.getItemIcons([id]),BANDAGE);
  assert.equal(icons.ok,true,icons.message);
  assert.equal(await app.evaluate(()=>globalThis.releaseIconRequests),0);
  assert.deepEqual(errors,[]);
  console.log('PASS '+(fresh?'clean install':'beta upgrade with byte-for-byte save preservation')+': packaged v1 identity, hashes, five shells, disabled Story/Director, client/server install, four save types and reload.');
 }finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
})().catch(e=>{console.error(e);process.exitCode=1});
