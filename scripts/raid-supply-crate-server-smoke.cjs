'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const https = require('node:https'), zlib = require('node:zlib');
const { randomUUID, createHash, randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const { containerClonePlan } = require('../electron/services/raid-customs-containers.cjs');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const read = async file => JSON.parse(await fs.readFile(file, 'utf8'));
const write = async (file, value) => { await fs.mkdir(path.dirname(file), { recursive:true }); await fs.writeFile(file, JSON.stringify(value, null, 2)); };
const types = { medical:'5d6fe50986f77449d97f7463', technical:'5d6fd45b86f774317075ed43', ration:'5d6fd13186f77424ad2a8c69' };
(async () => {
  const root = path.resolve(__dirname,'..');
  const runtime = await fs.realpath(process.env.CRATE_TEST_ISOLATED_RUNTIME || '');
  const testRoot = await fs.realpath(path.join(root,'.test-output'));
  assert.ok(runtime.startsWith(testRoot + path.sep) && path.basename(runtime) === 'SPT_Runtime', 'Only an isolated .test-output SPT Runtime may be used');
  const mod = path.join(runtime,'user/mods/SPT-Generation');
  const cacheRoot = process.env.CRATE_TEST_CACHE || path.join(process.env.APPDATA,'spt-generation-tool','raid-editor');
  const locationCache = path.join(cacheRoot,'maps','bigmap');
  const current = await read(path.join(locationCache,'current.json'));
  const manifest = await read(path.join(locationCache,current.folder,'manifest.json'));
  const cache = await read(manifest.scenes.find(s => s.index === 8).metadata);
  const source = cache.objects.find(n => n.transform === '53888' && n.parent === '53885');
  const part = source.components.find(c => c.script === 'LootableContainer');
  assert.equal(part.container.template,types.medical);
  const bandage = { sourceId:'544fb25a4bdc2dfb738b4567',weight:1,minQuantity:1,maxQuantity:1,enabled:true };
  const clones = [['medical','vanilla'],['technical','vanilla'],['ration','vanilla'],['ration','custom'],['technical','hybrid']].map(([crateType,mode],i) => ({
    id: randomUUID().replaceAll('-',''), name:crateType+' '+mode, enabled:true, sourceHash:cache.sourceHash, sourceFile:cache.sourceFile, sceneIndex:8,
    visualTransform:source.parent, transform:source.transform, scale:[1,1,1], rotation:[0,90,0], position:[200+i*2,1,150],
    container:{ componentPathId:part.pathId, crateType, mode, lockState:'original', requiredKeyId:'', activationChance:100,
      minSelections:mode==='vanilla'?0:1, maxSelections:mode==='vanilla'?0:1, items:mode==='vanilla'?[]:[bandage] }
  }));
  const testChance = process.env.CRATE_TEST_SPAWN_CHANCE === '1';
  if (testChance) for (const chance of [0,100,50]) clones.push({ ...clones[0], id:randomUUID().replaceAll('-',''), name:chance+' percent', spawnChance:chance, position:[220+chance/10,1,150] });
  const pack = { schemaVersion:1, id:randomUUID(), name:'Isolated supply crate verification', mapId:'bigmap', points:[],groups:[],worldModifications:[],
    environment:{variantId:'original',kind:'original',displayName:'Original'}, addedEnvironment:clones, };
  pack.containerClonePlan = await containerClonePlan(pack,cacheRoot);
  assert.equal(pack.containerClonePlan.length,clones.length,'All placements prove the same native hero crate source');
  const revision = createHash('sha256').update(JSON.stringify(pack)).digest('hex');
  const file = path.join(mod,'content','raid-published','bigmap',pack.id+'.json');
  await write(file,{schemaVersion:1,revision,publishedAt:new Date().toISOString(),pack});
  const dll = await fs.readFile(path.join(root,'server/bin/Release/net10.0/SPT.Generation.dll'));
  const targetDll = path.join(mod,'SPT.Generation.dll');
  const targetManifest = path.join(mod,'loader-manifest.json');
  const originalDll = await fs.readFile(targetDll), originalManifest = await fs.readFile(targetManifest);
  const loader = JSON.parse(originalManifest);
  loader.sha256=createHash('sha256').update(dll).digest('hex');
  await fs.writeFile(targetDll,dll); await write(targetManifest,loader);
  const { port, ip } = await read(path.join(runtime,'SPT_Data/configs/http.json'));
  assert.equal(ip,'127.0.0.1','Test server must bind to loopback');
  const server = spawn('dotnet',['SPT.Server.dll'],{cwd:runtime,windowsHide:true,stdio:['ignore','pipe','pipe']});
  const logs = []; server.stdout.on('data',d=>logs.push(d)); server.stderr.on('data',d=>logs.push(d));
  function request(url,payload,session='000000000000000000000000') {
    return new Promise((resolve,reject)=>{
      const body=zlib.deflateSync(Buffer.from(JSON.stringify(payload)));
      const req=https.request({ host:'127.0.0.1',port,path:url,method:'POST',rejectUnauthorized:false,
        headers:{'Content-Type':'application/json','Content-Length':body.length,'Cookie':'PHPSESSID='+session,responsecompressed:'0'} },res=>{
        const chunks=[]; res.on('data',b=>chunks.push(b));
        res.on('end',()=>{try{const bytes=Buffer.concat(chunks);let j;try{j=JSON.parse(bytes);}catch{j=JSON.parse(zlib.unzipSync(bytes));}
          assert.ok(res.statusCode===200&&!j.err,JSON.stringify(j).slice(0,300)); resolve(j.data??j);
        } catch(e){reject(e);} });
      });
      req.setTimeout(25000,()=>req.destroy(new Error('Request timed out'))); req.on('error',reject); req.end(body);
    });
  }
  try {
    const end=Date.now()+120000;
    while(!Buffer.concat(logs).toString().includes('Server has started')){
      assert.ok(server.exitCode===null&&Date.now()<end,Buffer.concat(logs).toString().slice(-3000)); await sleep(250);
    }
    const registry=await read(path.join(mod,'raid-registry.json'));
    assert.ok(registry.packs.some(row=>row.id===pack.id),'Supply pack is registered by real SPT validation');
    const profiles=path.join(runtime,'user/profiles');
    const before=new Set(await fs.readdir(profiles));
    const username='crate-test-'+randomBytes(4).toString('hex');
    await request('/launcher/v2/register',{username,edition:'Standard'});
    const id=(await fs.readdir(profiles)).find(name=>/^[a-f0-9]{24}\.json$/.test(name)&&!before.has(name)).slice(0,24);
    await request('/client/game/profile/create',{side:'Usec',nickname:'Crate'+randomBytes(4).toString('hex'),headId:'5cde96047d6c8b20b577f016',voiceId:'6284d6a28e4092597733b7a6'},id);
    const pmc=(await read(path.join(profiles,id+'.json'))).characters.pmc._id;
    const worldFile=path.join(mod,'raid-world',pmc+'.json');
    const startRaid=async()=>{
      await write(path.join(mod,'raid-selection',pmc+'.json'),{schemaVersion:1,mapId:'bigmap',packId:pack.id});
      const response=await request('/client/match/local/start',{serverId:'bigmap.ru-1',location:'bigmap',timeVariant:'CURR',mode:'PVE_OFFLINE',playerSide:'Pmc'},id);
      const world=await read(worldFile);
      assert.equal(world.packId,pack.id);
      return {response,world};
    };
    const {response,world}=await startRaid();
    if (!testChance) assert.equal(world.containerClonePlan.length,clones.length);
    const walk = value => Array.isArray(value) ? value.flatMap(walk) : value && typeof value==='object' ?
      (value.Id?.startsWith?.('sptgen-container-') ? [value] : Object.values(value).flatMap(walk)) : [];
    const found=walk(response);
    if (testChance) {
      const observed = new Set();
      const check = ({response,world})=>{
        const ids = new Set(world.containerClonePlan.map(row=>row.entryId));
        const inventories = new Set(walk(response).map(row=>row.Id));
        const planned = new Set(world.containerClonePlan.flatMap(row=>row.children.map(child=>child.lootId)));
        assert.deepEqual(inventories,planned,'In-raid inventories and world plan use exactly the same roll');
        for (const e of clones) {
          if (e.spawnChance===0) assert.ok(!ids.has(e.id),'0% never spawns');
          if (e.spawnChance===100 || e.spawnChance===undefined) assert.ok(ids.has(e.id),'100% and old entries always spawn');
          if (e.spawnChance===50) observed.add(ids.has(e.id));
        }
      };
      check({response,world});
      for (let attempt=1; observed.size<2 && attempt<14; attempt++) check(await startRaid());
      assert.equal(observed.size,2,'50% should both appear and skip across 14 fresh raids');
      console.log('PASS: SPT rolled added interactables per raid; 0% never spawned, 100% and legacy always spawned, 50% showed both outcomes.');
    }
    const counts={};
    for(const row of world.containerClonePlan){
      const entry=clones.find(e=>e.id===row.entryId);
      const c=row.children[0];
      assert.equal(c.template,types.medical);
      assert.equal(c.lootTemplate,types[entry.container.crateType]);
      const spawn=found.find(node=>node.Id===c.lootId&&node.IsContainer===true);
      assert.ok(spawn,'Native SPT response includes '+c.lootId);
      assert.equal(spawn.Items.find(item=>item._id===spawn.Root)?._tpl,c.lootTemplate,'Real loot roll root carries the chosen native template');
      if(entry.container.mode==='custom') assert.deepEqual(spawn.Items.filter(item=>item._id!==spawn.Root).map(item=>item._tpl),[bandage.sourceId]);
      if(entry.container.mode==='vanilla') assert.ok(spawn.Items.length>1,'Native pool populated '+entry.name);
      counts[entry.name]=spawn.Items.length-1;
    }
    console.log('PASS: real isolated SPT generated crate inventory roots and loot for all three types with one medical visual donor:',JSON.stringify(counts));
  } finally {
    if(server.exitCode===null){server.kill();await new Promise(resolve=>server.once('exit',resolve));}
    await fs.writeFile(targetDll,originalDll); await fs.writeFile(targetManifest,originalManifest); await fs.unlink(file);
  }
})().catch(error=>{console.error(error.stack);process.exitCode=1;});

