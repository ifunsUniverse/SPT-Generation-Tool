const {test}=require('node:test');
const fs=require('node:fs/promises'),path=require('node:path');
const assert=require('node:assert/strict');
const {contentFixture,BANDAGE}=require('./content-fixtures.cjs');
const {createTraderGenQuestArchive}=require('../electron/services/tradergen-quest-archive.cjs');
test('Migration commits ready quests once, preserves chain IDs, blocks unsupported rules, and keeps the source unchanged',async t=>{
 const f=await contentFixture();await f.service.install();
 const trader=(await f.service.draft('traders')).definition;trader.name=trader.nickname='Migration Trader';
 await f.service.save({kind:'traders',definition:trader,expectedDocumentRevision:0});
 const install=await f.service.traderQuestArchiveTarget(trader.id);
 const archive=createTraderGenQuestArchive(path.join(f.root,'archive'));
 const source=path.join(f.root,'quests.json');
 const first='aaaaaaaaaaaaaaaaaaaaaaaa',second='bbbbbbbbbbbbbbbbbbbbbbbb',third='cccccccccccccccccccccccc',fourth='dddddddddddddddddddddddd';
 const quest=(id,name,previousQuest,type='handover_item')=>({id,traderId:trader.id,name,description:'Fixture description',requirements:{playerLevel:3,previousQuest},objectives:[{type,itemTpl:BANDAGE,count:1}],rewards:{xp:300,money:{currency:'RUB',amount:500}}});
 const bytes=JSON.stringify({storyQuests:[quest(second,'Follow-up',first,'handover_fir_item'),quest(first,'Entry',''),quest(third,'Plant task',second,'leave_item_at_location'),quest(fourth,'Blocked by plant',third)]});
 await fs.writeFile(source,bytes);const loaded=await archive.import(install,trader.id,source);
 const initial=await f.service.workspace();
 let preview=await f.service.migrateTraderGen(trader.id,archive);
 assert.equal(preview.ready,2);
 assert.deepEqual(preview.rows.map(q=>q.state),['ready','ready','blocked','blocked']);
 const stale=preview.token;
 await archive.edit(install,trader.id,{id:first,version:loaded.version,quest:{...quest(first,'Edited entry',''),description:'Updated text'}});
 await assert.rejects(f.service.migrateTraderGen(trader.id,archive,{token:stale}),/changed/);
 preview=await f.service.migrateTraderGen(trader.id,archive);
 const result=await f.service.migrateTraderGen(trader.id,archive,{token:preview.token});
 assert.equal(result.document.revision,initial.document.revision+1);
 assert.deepEqual(result.questIds,[first,second]);
 assert.equal(result.document.quests[0].name,'Edited entry');

 assert.equal(result.document.quests[1].previousQuestId,first);
 assert.equal(result.document.quests[1].objectives[0].foundInRaid,true);
 assert.equal(result.document.quests[1].rewardRoubles,500);
 preview=await f.service.migrateTraderGen(trader.id,archive);
 assert.equal(preview.ready,0);
 assert.deepEqual(preview.rows.map(q=>q.state),['migrated','migrated','blocked','blocked']);
 assert.equal(await fs.readFile(source,'utf8'),bytes);
 assert.equal((await archive.list(install,trader.id)).quests.length,4);
});

test('Advanced migration preserves the whole story and gates named zones on dependencies',async ()=>{
 const f=await contentFixture(true);await f.service.install();
 const trader=(await f.service.draft('traders')).definition;trader.name=trader.nickname='Advanced Trader';
 await f.service.save({kind:'traders',definition:trader,expectedDocumentRevision:0});
 const install=await f.service.traderQuestArchiveTarget(trader.id),source=path.join(f.root,'quests.json');
 const archive=createTraderGenQuestArchive(path.join(f.root,'archive'));
 const id='eeeeeeeeeeeeeeeeeeeeeeee', second='ffffffffffffffffffffffff';
 const vector={x:'10',y:'20',z:'30'};
 const zones=[{zoneId:'Fixture_Plant',zoneName:'',zoneType:'placeitem',zoneLocation:'woods',position:vector,rotation:{x:'0',y:'0',z:'0',w:'1'},scale:{x:'2',y:'2',z:'2'}}];
 const story={id,traderId:trader.id,name:'Plant the bandage',description:'A deliberate native test',startedMessage:'Go plant it.',location:'woods',image:'assets/a.png',
   requirements:{playerLevel:1},objectives:[{type:'leave_item_at_location',itemTpl:BANDAGE,count:1,zoneId:'Fixture_Plant',plantTime:12,location:'woods'}],
   rewards:{xp:100,stashRows:2,skills:[{name:'Strength',points:100}],initialEquipment:[{itemTpl:BANDAGE,count:1}]}};
 const missing={...story,id:second,name:'Missing item',objectives:[{type:'find_item',itemTpl:'333333333333333333333333',count:1}]};
 await fs.writeFile(source,JSON.stringify({storyQuests:[story,missing],zones}));
 await archive.import(install,trader.id,source);
 let report=await f.service.migrateTraderGen(trader.id,archive);
 assert.match(report.rows[0].reasons.join(' '),/WTT ServerCommonLib/);
 assert.match(report.rows[1].reasons.join(' '),/Missing item template/);
 const serverWtt=path.join(install,'WTT-ServerCommonLib','WTT-ServerCommonLib.dll');

 const clientWtt=path.join(f.installation,'BepInEx','plugins','WTT-ClientCommonLib','WTT-ClientCommonLib.dll');
 for(const file of [serverWtt,clientWtt]){await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,'fixture presence; never loaded');}
 report=await f.service.migrateTraderGen(trader.id,archive);
 assert.equal(report.ready,1);
 const result=await f.service.migrateTraderGen(trader.id,archive,{token:report.token});
 assert.deepEqual(result.questIds,[id]);
 assert.deepEqual(result.document.quests[0].traderGenStory,{...story,completionLogic:'all'});
 assert.deepEqual(result.document.quests[0].traderGenZones,zones);
});
