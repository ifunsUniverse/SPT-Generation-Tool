const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const net = require('node:net');
const https = require('node:https');
const zlib = require('node:zlib');
const assert = require('node:assert/strict');
const { testDirectory } = require('../tests/fixtures.cjs');
const { write } = require('../tests/content-fixtures.cjs');

async function run() {
  const publicV1=process.argv.includes('--public-v1');
  const source = process.env.SPT_RUNTIME_PATH || 'E:\\SPT 4.1.X\\SPT_Runtime';
  const root = await testDirectory('native-server');
  const runtime = path.join(root, 'SPT_Runtime'); await fs.mkdir(runtime);
  console.log(`Preparing isolated server: ${runtime}`);
  const files = await fs.readdir(source, { withFileTypes: true });
  await Promise.all(files.filter(f => f.isFile() && (/\.dll$/.test(f.name) || /^SPT\.Server\.(exe|deps\.json|runtimeconfig\.json)$/.test(f.name) || f.name === 'sptLogger.json')).map(f => fs.copyFile(path.join(source,f.name), path.join(runtime,f.name))));
  for (const name of ['configs','database','images','wwwroot']) await fs.cp(path.join(source,'SPT_Data',name), path.join(runtime,'SPT_Data',name), { recursive:true });
  await fs.copyFile(path.join(source,'SPT_Data','checks.dat'), path.join(runtime,'SPT_Data','checks.dat'));
  const listener = net.createServer(); await new Promise(resolve => listener.listen(0,'127.0.0.1',resolve)); const port = listener.address().port; await new Promise(resolve => listener.close(resolve));
  const httpConfig = path.join(runtime,'SPT_Data','configs','http.json'); const config = JSON.parse(await fs.readFile(httpConfig,'utf8')); config.port = port; config.backendPort = port; config.ip = '127.0.0.1'; config.backendIp = '127.0.0.1'; await write(httpConfig,config);
  const mod = path.join(runtime,'user','mods','SPT-Generation'); await fs.mkdir(path.join(mod,'content'),{recursive:true});
  for (const name of ['SPT.Generation.dll','loader-manifest.json']) await fs.copyFile(path.resolve(publicV1?(process.env.SPT_PUBLIC_COMPANIONS||'release/v1-rc2/win-unpacked/resources/server-mod'):'server-dist',name), path.join(mod,name));
  await fs.copyFile(path.resolve('.test-output','server-fixture.json'), path.join(mod,'content','generations.json'));
  if(process.argv.includes('--advanced-story')){
    const file=path.join(mod,'content','generations.json');
    const doc=JSON.parse(await fs.readFile(file,'utf8'));
    const advanced=JSON.parse(await fs.readFile(path.resolve('.test-output','advanced-story-quest.json'),'utf8'));
    doc.quests.push(advanced);
    await write(file,doc);
  }
  if(process.argv.includes('--stim-effects')){
    const file=path.join(mod,'content','generations.json');
    const doc=JSON.parse(await fs.readFile(file,'utf8'));
    doc.items.push(JSON.parse(await fs.readFile(path.resolve('.test-output','stim-effect-fixture.json'),'utf8')));
    await write(file,doc);
  }
  const nightVision=process.argv.includes('--night-vision')?JSON.parse(await fs.readFile(path.resolve('.test-output','night-vision-fixture.json'),'utf8')):null;
  if(nightVision){
    const file=path.join(mod,'content','generations.json');
    const doc=JSON.parse(await fs.readFile(file,'utf8'));doc.items.push(nightVision);await write(file,doc);
  }
  if(process.argv.includes('--medical-effects')){
    const file=path.join(mod,'content','generations.json');
    const doc=JSON.parse(await fs.readFile(file,'utf8'));
    doc.items.push(...JSON.parse(await fs.readFile(path.resolve('.test-output','medical-effect-fixture.json'),'utf8')));
    await write(file,doc);
  }
  if(process.argv.includes("--limb-repair")){
    const file=path.join(mod,"content","generations.json");
    const doc=JSON.parse(await fs.readFile(file,"utf8"));
    const heal={BuffType:"HealthRate",SkillName:"",AbsoluteValue:true,Chance:1,Delay:1,Duration:30,Value:1};
    const repairItems=[["544fb45d4bdc2dee738b4568","targeted",null],["544fb3364bdc2d34748b456a","targeted",[heal]],["5d02778e86f774203e7dedbe","targeted",null],["5c0e534186f7747fa1419867","all",[heal]]];
    doc.items.push(...repairItems.map(([cloneFrom,limbRepair,stimEffects],i)=>({id:"9c0ffee0000000000000000"+i,cloneFrom,limbRepair,stimEffects,shortName:"Limb test",name:"Limb repair test "+i,description:"Test clone",price:1000,overrides:{},revision:1})));
    await write(file,doc);
  }
  // --raid-doors: a published Factory pack with one native door override (locked with a mechanical key).
  const doorPack={schemaVersion:1,id:'2b4e0d0c-7f6e-4c35-9a7b-1f1d1a2b3c4d',name:'Door deployment smoke',mapId:'factory4_day',points:[],groups:[],
    worldModifications:[{id:'d2f7c9b1a4e64f0b8a3c5e7d9f1b2c3d',sourceHash:'4844884472e24323',sourceFile:'level530',sceneIndex:530,transform:'31172',
      interactiveId:'door_Factory_Rework_Admin_Office_00002',opening:'closed',lockState:'locked',requiredKeyId:'5780cf7f2459777de4559322',alias:'Office door',enabled:true}]};
  if(process.argv.includes('--raid-doors')){
    const revision=require('node:crypto').createHash('sha256').update(JSON.stringify(doorPack)).digest('hex');
    await write(path.join(mod,'content','raid-published','factory4_day',doorPack.id+'.json'),{schemaVersion:1,revision,publishedAt:new Date().toISOString(),pack:doorPack});
  }
  let weaponPack, weaponBuild;
  if(process.argv.includes('--raid-weapon')) {
    const catalog=await require('../electron/services/catalog.cjs').loadCatalog(source);
    const rules=require('../app/weapon-rules.js'), data=require('../electron/services/weapons.cjs').weaponCatalog(catalog);
    weaponBuild=rules.factory(data,'63088377b5cd696784087147');
    // Choose alternate in-game cartridge and magazine, so a stock fallback cannot pass.
    const magazine=weaponBuild.parts.find(p=>p.slot==='mod_magazine');
    const other=rules.candidates(data,weaponBuild,magazine.parent,magazine.slot).find(id=>id!==magazine.tpl);
    if(!other) throw new Error('No alternate installed magazine for the fixture');
    rules.setPart(data,weaponBuild,magazine.parent,magazine.slot,other);
    const ammo=rules.ammunition(data,weaponBuild).find(id=>id!==weaponBuild.ammoId);
    if(!ammo) throw new Error('No alternate installed cartridge for the fixture');
    weaponBuild.ammoId=ammo;
    assert.deepEqual(rules.errors(data,weaponBuild),[]);
    const point={id:'0b861dbd-bcc8-4abb-abdf-d5be4d013802',kind:'loot',name:'Custom raid pistol',sourceId:weaponBuild.baseId,
      minQuantity:1,maxQuantity:1,weaponBuild,position:[3,4,5],rotation:[0,45,0],scale:[1,1,1],gravity:false,enabled:true,probability:100};
    weaponPack={schemaVersion:1,id:'50e1260b-321b-4cae-88d4-483104ffb8fa',name:'Weapon spawn smoke',mapId:'factory4_day',points:[point],groups:[]};
    const revision=require('node:crypto').createHash('sha256').update(JSON.stringify(weaponPack)).digest('hex');
    await write(path.join(mod,'content','raid-published','factory4_day',weaponPack.id+'.json'),{schemaVersion:1,revision,publishedAt:new Date().toISOString(),pack:weaponPack});
  }
  if(process.argv.includes('--story')){
    const fixture=JSON.parse(await fs.readFile(path.join(mod,'content','generations.json'),'utf8'));
    fixture.items[0].lootDistribution={enabled:true,mode:'containers',chancePercent:2,looseLoot:false,containerLoot:true,maps:[],containers:[]};
    fixture.encounters=[{id:'f1413e602ae7469e8a8d01f5',name:'Integration story',description:'A three-raid encounter',revision:1,triggerItemId:fixture.items[0].id,requiredExtracts:3,stages:[{botId:fixture.bots[0].id,count:1},{botId:fixture.bots[0].id,count:1},{botId:fixture.bots[0].id,count:1}]}];
    await write(path.join(mod,'content','generations.json'),fixture);
  }
  if(process.argv.includes('--bundle')){const fixture=JSON.parse(await fs.readFile(path.join(mod,'content','generations.json'),'utf8'));const inspected=JSON.parse(await fs.readFile(path.resolve('.test-output/bundle-inspected.json'),'utf8'));const bytes=await fs.readFile(path.resolve('.test-output/BundleFixture/Output/sptgen/importer-fixture.bundle'));fixture.items[0].asset={sha256:require('node:crypto').createHash('sha256').update(bytes).digest('hex'),bundleKey:inspected.bundleKey,prefab:inspected.prefab,unityVersion:inspected.unityVersion};await write(path.join(mod,'content','generations.json'),fixture);const target=path.join(mod,'bundles',inspected.bundleKey);await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,bytes);await write(path.join(mod,'bundles.json'),{manifest:[{key:inspected.bundleKey,dependencyKeys:[]}]});}
  if(process.argv.includes('--recolor')){const recolor=JSON.parse(await fs.readFile(path.resolve(process.argv.includes('--backpack')?'.test-output/backpack-recolor-fixture.json':'.test-output/recolor-fixture.json'),'utf8'));const fixture=JSON.parse(await fs.readFile(path.join(mod,'content','generations.json'),'utf8'));fixture.items[0].asset=recolor.result.asset;if(process.argv.includes('--backpack'))fixture.items[0].cloneFrom=recolor.result.asset.sourceId;await write(path.join(mod,'content','generations.json'),fixture);await fs.cp(path.join(recolor.fixture,'bundles'),path.join(mod,'bundles'),{recursive:true});await fs.copyFile(path.join(recolor.fixture,'bundles.json'),path.join(mod,'bundles.json'));try{await fs.cp(path.join(recolor.fixture,'content','appearance-proofs'),path.join(mod,'content','appearance-proofs'),{recursive:true});}catch(error){if(error.code!=='ENOENT')throw error;}}
  if(process.argv.includes('--wtt')){for(const name of ['WTT-ServerCommonLib','WTT-ContentBackport']){const src=path.join(source,'user/mods',name),dst=path.join(runtime,'user/mods',name);await fs.mkdir(dst,{recursive:true});for(const entry of await fs.readdir(src,{withFileTypes:true})){if(entry.name==='bundles'){await fs.symlink(path.join(src,entry.name),path.join(dst,entry.name),'junction');}else if(entry.isDirectory())await fs.cp(path.join(src,entry.name),path.join(dst,entry.name),{recursive:true,preserveTimestamps:true});else await fs.copyFile(path.join(src,entry.name),path.join(dst,entry.name));}}}
  const serverProcess = spawn('dotnet',['SPT.Server.dll'],{cwd:runtime,windowsHide:true,stdio:['ignore','pipe','pipe']});
  const log = []; let exited = false;
  serverProcess.on('exit',code => {exited = true; log.push(`EXIT ${code}`);});
  serverProcess.stdout.on('data',d=>log.push(d.toString())); serverProcess.stderr.on('data',d=>log.push(d.toString()));
  serverProcess.on('error',e=>{exited=true;log.push(e.message);});
  try {
    const deadline = Date.now()+150000; let status;
    while(Date.now()<deadline) {
      if(exited) throw new Error('The isolated SPT server exited before loading the mod.');
      try {status=JSON.parse(await fs.readFile(path.join(mod,'runtime-status.json'),'utf8'));} catch(e) { if(e.code!=='ENOENT' && !(e instanceof SyntaxError)) throw e; }
      if(status) {
        if(!status.success) throw new Error(status.error);
        const expected=kind=>kind==='items'&&process.argv.includes('--limb-repair')?5:kind==='items'&&process.argv.includes('--medical-effects')?7:kind==='items'&&(process.argv.includes('--stim-effects')||nightVision)?2:kind==='quests'&&process.argv.includes('--advanced-story')?2:kind==='publishedRaidPacks'?((process.argv.includes('--raid-doors')?1:0)+(weaponPack?1:0)):/raid/i.test(kind)||kind==='encounters'&&(publicV1||!process.argv.includes('--story'))?0:1;
        if(Object.entries(status.counts).some(([kind,n])=>n!==expected(kind))) throw new Error('Not all generated entity types were loaded.');
        console.log(`PASS: actual SPT server registered ${JSON.stringify(status.counts)} at revision ${status.documentRevision}.`);
        const readyDeadline = Date.now() + 60000;
        while (!log.join('').includes('Server has started') && Date.now() < readyDeadline && !exited) await new Promise(resolve=>setTimeout(resolve,500));
        if(exited || !log.join('').includes('Server has started') || /Unhandled exception|\[Fatal\]|Fatal error/i.test(log.join(''))) throw new Error('A later server startup stage failed.');
        console.log('PASS: later server startup stages completed without fatal errors.');
        async function request(url,payload={},sessionId='000000000000000000000000') {
          return new Promise((resolve,reject)=>{
            const body=zlib.deflateSync(Buffer.from(JSON.stringify(payload)));
            const req=https.request({host:'127.0.0.1',port,path:url,method:'POST',rejectUnauthorized:false,headers:{'Content-Type':'application/json','Content-Length':body.length,'Cookie':'PHPSESSID='+sessionId,'responsecompressed':'0'}},res=>{
              const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>{
                try {
                  let bytes=Buffer.concat(chunks); const encoding=res.headers['content-encoding'];
                  if(!bytes.length)throw new Error(`SPT endpoint ${url} returned an empty HTTP ${res.statusCode} response.`);
                  if(encoding==='gzip')bytes=zlib.gunzipSync(bytes);else if(encoding==='deflate')bytes=zlib.inflateSync(bytes);
                  let result;try {result=JSON.parse(bytes.toString());}catch {result=JSON.parse(zlib.inflateSync(bytes).toString());}
                  if(res.statusCode!==200 || result.err)throw new Error(`SPT endpoint ${url} returned an error.`);
                  resolve(result.data??result);
                }catch(e){reject(e);}
              });
            });req.on('error',reject);req.setTimeout(10000,()=>req.destroy(new Error('SPT endpoint timed out')));req.end(body);
          });
        }
        const fixture=JSON.parse(await fs.readFile(path.join(mod,'content','generations.json'),'utf8'));
        let items;
        for (let attempt=0;attempt<40;attempt++) {
          try { items=await request('/client/items'); break; }
          catch(error) { if(!['ECONNREFUSED','ECONNRESET'].includes(error.code) || attempt===39)throw error; await new Promise(resolve=>setTimeout(resolve,500)); }
        }
        if(!items[fixture.items[0].id])throw new Error('The generated item was not sent through the game client API.');
        if(nightVision){
          const runtimeDoc=JSON.parse(await fs.readFile(path.join(mod,'behavior-runtime.json'),'utf8'));
          assert.deepEqual(runtimeDoc.nightVisionItems,{[nightVision.id]:nightVision.nightVision});
          assert.equal(items[nightVision.id]._props.StimulatorBuffs,items[nightVision.cloneFrom]._props.StimulatorBuffs,'Vision-only clones leave native stim buffs intact');
          console.log('PASS: the actual SPT server published saved Night Vision settings for the clone only.');
        }
        if(weaponPack){
          const registry=JSON.parse(await fs.readFile(path.join(mod,'raid-registry.json'),'utf8'));
          assert.ok(registry.packs.some(p=>p.id===weaponPack.id&&p.loot===1),'Expected authored weapon pack in the actual registry');
          const randomName=()=>require('node:crypto').randomBytes(5).toString('hex');
          await request('/launcher/v2/register',{username:'weapon-smoke-'+randomName(),edition:'Standard'});
          const accountFile=(await fs.readdir(path.join(runtime,'user','profiles'))).find(file=>/^[a-f0-9]{24}\.json$/.test(file));
          const accountId=accountFile.slice(0,24);
          await request('/client/game/profile/create',{side:'Usec',nickname:'Weapon'+randomName(),headId:'5cde96047d6c8b20b577f016',voiceId:'6284d6a28e4092597733b7a6'},accountId);
          const pmcId=JSON.parse(await fs.readFile(path.join(runtime,'user','profiles',accountFile),'utf8')).characters.pmc._id;
          const start=()=>request('/client/match/local/start',{serverId:'Factory4day.ru-1',location:'factory4_day',timeVariant:'CURR',mode:'PVE_OFFLINE',playerSide:'Pmc'},accountId);
          await write(path.join(mod,'raid-selection',pmcId+'.json'),{schemaVersion:1,mapId:'factory4_day',packId:weaponPack.id});
          const point=weaponPack.points[0];
          const walk=(value)=>value&&typeof value==='object'?(value.Id==='spt-generation-loot:'+point.id?[value]:Object.values(value).flatMap(walk)):[];
          const result=walk(await start());
          assert.equal(result.length,1,'Authored weapon must be delivered once');
          const spawn=result[0];
          assert.equal(spawn.IsContainer,false);
          assert.equal(spawn.Items.find(item=>item._id===spawn.Root)?._tpl,weaponBuild.baseId);
          const byPath=new Map([['root',spawn.Root]]);
          for(const part of [...weaponBuild.parts].sort((a,b)=>a.parent.split('/').length-b.parent.split('/').length)){
            const item=spawn.Items.find(value=>value.parentId===byPath.get(part.parent)&&value.slotId===part.slot);
            assert.equal(item?._tpl,part.tpl,'Exact attachment '+part.parent+'/'+part.slot);
            byPath.set(part.parent+'/'+part.slot,item._id);
          }
          assert.ok(spawn.Items.some(item=>item._tpl===weaponBuild.ammoId&&item.slotId==='cartridges'&&item.upd?.StackObjectsCount>0));
          assert.deepEqual(walk(await start()),[],'Vanilla next raid must not retain the authored spawn');
          console.log('PASS: actual Factory local raid returned the assembled weapon, changed magazine, loaded cartridge, and exact nested attachments; next Vanilla raid did not include it.');
          return;
        }
        if(process.argv.includes('--raid-doors')){
          const registry=JSON.parse(await fs.readFile(path.join(mod,'raid-registry.json'),'utf8'));
          const entry=registry.packs.find(pack=>pack.id===doorPack.id);
          if(!entry||entry.doors!==1)throw Error('Published door pack was not registered: '+JSON.stringify(registry));
          console.log('PASS: published door pack registered with 1 door override.');
          const username='door-smoke-'+require('node:crypto').randomBytes(5).toString('hex');
          await request('/launcher/v2/register',{username,edition:'Standard'});
          const accountFile=(await fs.readdir(path.join(runtime,'user','profiles'))).find(name=>/^[a-f0-9]{24}\.json$/.test(name));
          const accountId=accountFile.slice(0,24);
          await request('/client/game/profile/create',{side:'Usec',nickname:'Door'+require('node:crypto').randomBytes(4).toString('hex'),headId:'5cde96047d6c8b20b577f016',voiceId:'6284d6a28e4092597733b7a6'},accountId);
          const pmcId=JSON.parse(await fs.readFile(path.join(runtime,'user','profiles',accountFile),'utf8')).characters.pmc._id;
          const worldFile=path.join(mod,'raid-world',pmcId+'.json');
          const start=()=>request('/client/match/local/start',{serverId:'Factory4day.ru-1',location:'factory4_day',timeVariant:'CURR',mode:'PVE_OFFLINE',playerSide:'Pmc'},accountId);
          await write(path.join(mod,'raid-selection',pmcId+'.json'),{schemaVersion:1,mapId:'factory4_day',packId:doorPack.id});
          await start();
          const world=JSON.parse(await fs.readFile(worldFile,'utf8'));
          const door=world.doors?.[0];
          if(world.mapId!=='factory4_day'||world.packId!==doorPack.id||world.revision!==entry.revision||world.doors.length!==1||
             door.interactiveId!=='door_Factory_Rework_Admin_Office_00002'||door.lockState!=='locked'||door.opening!=='closed'||door.requiredKeyId!=='5780cf7f2459777de4559322')
            throw Error('Raid door overrides were not prepared for the client: '+JSON.stringify(world));
          console.log('PASS: selected pack raid wrote client door overrides: '+JSON.stringify(door));
          await start();
          if(await fs.access(worldFile).then(()=>true,()=>false))throw Error('A raid without a pack selection kept the previous door overrides.');
          console.log('PASS: the next raid without a selection cleared door overrides (vanilla doors).');
          const reports=await fs.readdir(path.join(mod,'raid-reports'));
          const report=(await Promise.all(reports.map(name=>fs.readFile(path.join(mod,'raid-reports',name),'utf8')))).join('\n');
          const events=report.split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
          assert.ok(events.some(e=>e.eventType==='world-prepared'&&e.packId===doorPack.id&&e.doors?.some(d=>d.InteractiveId===door.interactiveId&&d.LockState===door.lockState)),'Raid report must include the actual prepared door.');
          assert.ok(events.some(e=>e.eventType==='pack-resolved'&&e.packId===doorPack.id&&e.doorsPrepared===1),'Raid report must count one prepared door.');
          console.log('PASS: raid report records the prepared door overrides.');
          return;
        }
        if(publicV1&&process.argv.includes('--story')){
          const tokenId=require('node:crypto').createHash('sha256').update('story-token:'+fixture.encounters[0].id).digest('hex').slice(0,24);
          assert.equal(items[tokenId]?._props?.QuestItem,true,'Preserve templates already referenced by beta profiles');
          const username='release-smoke-'+require('node:crypto').randomBytes(5).toString('hex');
          await request('/launcher/v2/register',{username,edition:'Standard'});
          await request('/launcher/v2/profile',{username});
          await assert.rejects(fs.access(path.join(mod,'story-runtime.json')),{code:'ENOENT'});
          assert.equal(JSON.parse(await fs.readFile(path.join(mod,'content','generations.json'),'utf8')).encounters.length,1);
          console.log('PASS: public companion preserves beta case and bound template but does not generate hunters on profile load.');
        }
        if(!publicV1&&process.argv.includes('--story')){
          const tokenId=require('node:crypto').createHash('sha256').update('story-token:'+fixture.encounters[0].id).digest('hex').slice(0,24);
          if(items[tokenId]?._props?.QuestItem!==true)throw Error('Protected discovery token was not registered as a quest item.');
          console.log('PASS: protected discovery item registered on the live SPT server. Hunter profiles generate when a real player profile is loaded.');
          const username='story-smoke-'+require('node:crypto').randomBytes(5).toString('hex');
          await request('/launcher/v2/register',{username,edition:'Standard'});
          await request('/launcher/v2/profile',{username});
          const manifest=JSON.parse(await fs.readFile(path.join(mod,'story-runtime.json'),'utf8'));
          if(manifest.encounters?.length!==1||manifest.encounters[0].stages.length!==3||manifest.encounters[0].stages.some(stage=>stage.profiles.length!==1||!stage.profiles[0].Info))throw Error('Three native hunter profiles were not generated from the test player profile.');
          console.log('PASS: synthetic profile generated all three native hunter stages.');
          const accountFile=(await fs.readdir(path.join(runtime,'user','profiles'))).find(name=>/^[a-f0-9]{24}\.json$/.test(name));
          if(!accountFile)throw Error('Synthetic profile was not saved.');
          const accountId=accountFile.slice(0,24);
          await request('/client/game/profile/create',{side:'Usec',nickname:'Smoke'+require('node:crypto').randomBytes(4).toString('hex'),headId:'5cde96047d6c8b20b577f016',voiceId:'6284d6a28e4092597733b7a6'},accountId);
          const profile=JSON.parse(await fs.readFile(path.join(runtime,'user','profiles',accountFile),'utf8'));
          const pmcId=profile.characters.pmc._id;
          const progressDir=path.join(mod,'story-progress');await fs.mkdir(progressDir,{recursive:true});
          await write(path.join(progressDir,pmcId+'.json'),{schemaVersion:1,encounters:{[fixture.encounters[0].id]:{active:true,completed:false,extracts:1,tokenInstanceId:'7efefefefefefefefefefefe'}}});
          const gameProfiles=await request('/client/game/profile/list',{},accountId);
          const profileText=JSON.stringify(gameProfiles);
          if(!profileText.includes(tokenId))throw Error('Active story token was not restored to the synthetic PMC profile.');
          console.log('PASS: active story token was restored to the quest inventory after a simulated loss.');
          await write(path.join(progressDir,pmcId+'.json'),{schemaVersion:1,encounters:{[fixture.encounters[0].id]:{active:false,completed:true,extracts:3,tokenInstanceId:'7efefefefefefefefefefefe'}}});
          const completedProfiles=await request('/client/game/profile/list',{},accountId);
          if(JSON.stringify(completedProfiles).includes(tokenId))throw Error('Completed story token remained in quest inventory.');
          const rewardMail=await request('/client/mail/dialog/list',{},accountId);
          if(!JSON.stringify(rewardMail).includes('Integration story'))throw Error('Completion reward mail did not arrive.');
          const beforeMail=JSON.stringify(rewardMail);
          await request('/client/game/profile/list',{},accountId);
          if(JSON.stringify(await request('/client/mail/dialog/list',{},accountId))!==beforeMail)throw Error('Completion reward mail duplicated on a repeat profile load.');
          console.log('PASS: completion removed the bound item and mailed one reward, including on a repeat profile load.');
        }
        if(fixture.items[0].economy){const generated=fixture.items[0],prices=await request('/client/items/prices');if(prices[generated.id]!==generated.economy.referencePrice)throw Error('Reference flea value did not reach client pricing API: '+JSON.stringify(prices[generated.id]));if(items[generated.id]._props.CanSellOnRagfair!==generated.economy.fleaAllowed)throw Error('Flea eligibility did not reach client item API.');const snapshot=JSON.parse(await fs.readFile(path.join(mod,'catalog-snapshot.json'),'utf8'));if(!snapshot.traders?.length)throw Error('Registered trader catalog missing.');await fs.writeFile('.test-output/item-browser-server.json',JSON.stringify({root,runtime}));console.log('PASS: explicit flea reference and clone eligibility reach client APIs; registered trader catalog exported.');}
        if(process.argv.includes('--trader-loyalty')) {
          const trader=fixture.traders[0], saved=trader.loyaltyOverrides?.['2'];
          if(!saved)throw Error('Loyalty test fixture missing custom level 2.');
          const snapshot=JSON.parse(await fs.readFile(path.join(mod,'catalog-snapshot.json'),'utf8'));
          const username='loyalty-'+require('node:crypto').randomBytes(5).toString('hex');
          await request('/launcher/v2/register',{username,edition:'Standard'});
          const accountFile=(await fs.readdir(path.join(runtime,'user','profiles'))).find(name=>/^[a-f0-9]{24}\.json$/.test(name));
          const accountId=accountFile.slice(0,24);
          await request('/client/game/profile/create',{side:'Usec',nickname:'Loyalty'+require('node:crypto').randomBytes(3).toString('hex'),headId:'5cde96047d6c8b20b577f016',voiceId:'6284d6a28e4092597733b7a6'},accountId);
          const settings=await request('/client/trading/api/traderSettings',{},accountId);
          const native=(Array.isArray(settings)?settings:Object.values(settings||{})).find(t=>t?._id===trader.id), base=snapshot.traders.find(t=>t._id===trader.cloneFrom);
          const level=native?.loyaltyLevels?.[1];
          if(!level||!base||level.minLevel!==saved.minLevel||level.minSalesSum!==saved.minSalesSum||Math.abs(level.minStanding-saved.minStanding)>.0001||level.buy_price_coef!==saved.buyPriceCoef||level.insurance_price_coef!==saved.insurancePriceCoef)throw Error('Registered trader loyalty does not match the saved overrides: '+JSON.stringify(level));
          if(JSON.stringify(native.loyaltyLevels[2])!==JSON.stringify(base.loyaltyLevels[2]))throw Error('A non-overridden tier changed.');
          console.log('PASS: actual running SPT loaded all five custom loyalty settings; untouched tier still matches the base trader.');
        }
        if(process.argv.includes('--medical-effects')){
          const globals=await request('/client/globals');
          const profiles=globals.config.Health.Effects.Stimulator.Buffs;
          const seen=new Set();
          for(const q of fixture.items.slice(-6)){
            const original=items[q.cloneFrom]._props,clone=items[q.id]._props;
            assert.notEqual(clone.StimulatorBuffs,original.StimulatorBuffs);
            assert.equal(seen.has(clone.StimulatorBuffs),false);
            seen.add(clone.StimulatorBuffs);
            assert.equal(profiles[clone.StimulatorBuffs][0].Delay,180);
            assert.equal(profiles[clone.StimulatorBuffs][0].Duration,510);
            for(const field of ['effects_damage','effects_health','medUseTime','MaxHpResource','hpResourceRate'])assert.deepEqual(clone[field],original[field]);
          }
          console.log('PASS: isolated SPT serves six custom medical profiles and preserves their original treatment, use time and resources.');
        }
        if(process.argv.includes('--stim-effects')){
          const target=fixture.items.at(-1);
          const baseline=items[target.cloneFrom]._props.StimulatorBuffs, applied=items[target.id]._props.StimulatorBuffs;
          assert.notEqual(applied,baseline);
          const globals=await request('/client/globals');
          const effects=globals.config.Health.Effects.Stimulator.Buffs;
          assert.equal(effects[applied][0].Delay,180);assert.equal(effects[applied][0].Duration,510);assert.equal(effects[applied][0].Value,-420.5);
          assert.notEqual(effects[baseline][0].Delay,180);
          console.log('PASS: isolated SPT exposes the clone-only effect profile through the item and globals client endpoints.');
        }
        if(process.argv.includes("--limb-repair")){
          const [med,splint,cms,stim]=fixture.items.slice(-4);
          const props=q=>items[q.id]._props, native=q=>items[q.cloneFrom]._props;
          const globals=await request("/client/globals"),profiles=globals.config.Health.Effects.Stimulator.Buffs;
          const destroyed=p=>p.effects_damage.DestroyedPart??p.effects_damage["8"];
          const normal=p=>Object.fromEntries(Object.entries(p.effects_damage).filter(([k])=>k!=="8"&&k!=="DestroyedPart"));
          assert.equal(destroyed(native(med))??null,null);
          const rule=destroyed(props(med));
          assert.deepEqual([rule.cost,rule.healthPenaltyMin,rule.healthPenaltyMax],[1,100,100]);
          assert.deepEqual(normal(props(med)),normal(native(med)));
          assert.equal(props(med).StimulatorBuffs,native(med).StimulatorBuffs);
          assert.equal(destroyed(props(splint)).cost??0,0);
          assert.deepEqual(normal(props(splint)),normal(native(splint)));
          assert.ok(destroyed(native(cms)));
          assert.deepEqual(destroyed(props(cms)),destroyed(native(cms)));
          for(const [q,mode]of [[splint,"Target"],[stim,"All"]]){
            assert.equal(props(q).StimulatorBuffs,"BuffsSptGenRepair"+mode+q.id);
            assert.equal(profiles[props(q).StimulatorBuffs][0].Delay,1);
            assert.equal(profiles[props(q).StimulatorBuffs][0].Value,1);
          }
          assert.deepEqual(props(stim).effects_damage,native(stim).effects_damage);
          console.log("PASS: isolated SPT publishes native targeted surgery and clone-only mass repair and regeneration settings.");
        }
        const locale=await request('/client/locale/en');
        if(process.argv.includes('--advanced-story')){
          const q=fixture.quests.at(-1);
          assert.equal(locale[q.id+' startedMessageText'],'Story accepted');
          const registered=JSON.parse(await fs.readFile(path.join(mod,'db','CustomQuestZones','SPT-Generation-Story','story-zones.json'),'utf8'));
          assert.deepEqual(registered.map(z=>z.ZoneType).sort(),['placeitem','visit']);
          assert.ok(log.join('').includes('Quest registered: Advanced story integration'));
          console.log('PASS: isolated SPT/WTT registered the advanced story, named visit and plant zones, and source dialogue.');
        }
        if(locale[`${fixture.items[0].id} Name`]!==fixture.items[0].name || locale[`${fixture.traders[0].id} Nickname`]!==fixture.traders[0].nickname || locale[`${fixture.quests[0].id} name`]!==fixture.quests[0].name)throw new Error('Generated localization did not reach the game client API.');
        if(process.argv.includes('--bundle')||process.argv.includes('--recolor')){const imported=JSON.parse(await fs.readFile(path.join(mod,'content','generations.json'),'utf8')).items[0];if(items[imported.id]._props.Prefab.path!==imported.asset.bundleKey)throw new Error('Custom prefab reference did not reach the game client API.');const bundles=await request('/singleplayer/bundles');if(!JSON.stringify(bundles).includes(imported.asset.bundleKey))throw new Error('Custom bundle was not advertised to the game client.');console.log('PASS: actual SPT bundle loader registered the imported bundle and client item template uses its custom model path.');}
        if(process.argv.includes('--wtt')){const snapshot=JSON.parse(await fs.readFile(path.join(mod,'catalog-snapshot.json'),'utf8'));if(!snapshot.templates['689b3fffa1295e322207a677'])throw Error('WTT items missing from authoritative catalog.');await fs.writeFile('.test-output/wtt-catalog-verified.json',JSON.stringify({root,runtime,snapshot:path.join(mod,'catalog-snapshot.json')}));console.log('PASS: WTT server content loaded before companion, and exported to the app catalog.');}
        console.log('PASS: game client APIs return the generated item and localized item, trader, and quest names.');
        return;
      }
      await new Promise(resolve=>setTimeout(resolve,500));
    }
    throw new Error('Timed out waiting for the companion to load.');
  } finally {
    if(!exited) serverProcess.kill();
    const output=log.join(''); await fs.writeFile(path.join(root,'server.log'),output);
    console.log(`Isolated server log: ${path.join(root,'server.log')}`);
    console.log(output.split('\n').filter(line=>/SPT Generation|Exception|\[Error\]|\[Fatal\]|Unable to load|error while/i.test(line)).slice(-30).join('\n'));
  }
}
run().catch(e=>{console.error(e);globalThis.process.exitCode=1;});
