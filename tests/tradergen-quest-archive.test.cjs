const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {createTraderGenQuestArchive}=require('../electron/services/tradergen-quest-archive.cjs');
const first='aaaaaaaabbbbbbbbcccccccc', quest='11111111ffffffffeeeeeeee', other='eeeeeeeeffffffff11111111';
test('Quest archives keep exact source records without mixing traders or installs',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'tradergen-quest-'));
 const archive=createTraderGenQuestArchive(path.join(root,'local'));
 const source=path.join(root,'quests.json');
 const raw={storyQuests:[{id:quest,traderId:first,name:'Retest',requirements:{playerLevel:5,previousQuestDelaySeconds:18000},objectives:[{type:'leave_item_at_location',zoneId:'PlantHere',plantTime:5}],rewards:{stashRows:2}}],zones:[{id:'PlantHere'}]};
 await fs.writeFile(source,JSON.stringify(raw));
 assert.equal((await archive.list(root,first)).quests.length,0);
 await assert.rejects(archive.import(root,other,source),/different trader/);
 const saved=await archive.import(root,first,source);
 assert.equal(saved.quests.length,1);assert.equal(saved.zoneCount,1);
 assert.deepEqual((await archive.detail(root,first,quest)).quest,raw.storyQuests[0]);
 assert.equal((await archive.list(path.join(root,'other'),first)).quests.length,0);
 assert.equal((await archive.import(root,first,source)).unchanged,true);
 assert.deepEqual(JSON.parse(await fs.readFile(source,'utf8')),raw);
});

test('Editable copies retain source, persist graph edits and reject stale saves and cycles',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'tradergen-quest-edit-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const local=path.join(root,'local'), service=createTraderGenQuestArchive(local);
 const file=path.join(root,'quests.json');
 const native='ccccccccaaaaaaaaeeeeeeee';
 const original={storyQuests:[
  {id:quest,traderId:first,name:'Start',objectives:[{type:'leave_item_at_location',zoneId:'Locker',count:1}],rewards:{stashRows:2}},
  {id:other,traderId:first,name:'Follow',requirements:{previousQuest:quest,previousQuestDelaySeconds:60},objectives:[]}
 ],zones:[{id:'Locker'}]};
 const bytes=JSON.stringify(original);await fs.writeFile(file,bytes);
 const loaded=await service.import(root,first,file);
 const record=(await service.detail(root,first,quest)).quest;
 await assert.rejects(service.edit(root,first,{id:quest,previous:other,version:loaded.version}),/cycle/);
 await assert.rejects(service.edit(root,first,{id:quest,previous:native,version:loaded.version}),/missing/);
 const edited=await service.edit(root,first,{id:quest,version:loaded.version,quest:{...record,name:'Edited Start'}});
 await assert.rejects(service.edit(root,first,{id:other,previous:'',version:loaded.version}),/changed/);
 await service.layout(root,first,{[quest]:{x:151,y:246}},loaded.version);
 let latest=await service.edit(root,first,{id:other,previous:'',version:edited.version});
 latest=await service.edit(root,first,{id:other,previous:native,version:latest.version},[native]);
 const reopened=createTraderGenQuestArchive(local), list=await reopened.list(root,first);
 assert.deepEqual(list.positions[quest],{x:151,y:246});
 assert.equal(list.quests[1].previous,native);
 assert.equal(list.quests[1].delaySeconds,0);

 const after=(await reopened.detail(root,first,quest)).quest;
 assert.deepEqual(after,{...record,name:'Edited Start'});
 assert.equal(await fs.readFile(file,'utf8'),bytes);
 assert.equal((await reopened.import(root,first,file)).unchanged,true);
 assert.equal((await reopened.list(path.join(root,'second-install'),first)).quests.length,0);
});
