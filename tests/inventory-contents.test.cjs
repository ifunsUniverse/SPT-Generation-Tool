const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs/promises');const path=require('node:path');
const {contentFixture,write,BANDAGE}=require('./content-fixtures.cjs');const {loadCatalog}=require('../electron/services/catalog.cjs');const R=require('../app/inventory-rules.js');
const BAG='aaaaaaaaaaaaaaaaaaaaaaa1',LONG='aaaaaaaaaaaaaaaaaaaaaaa2',ROOT='55d7217a4bdc2d86028b456d';
async function fixture(){const f=await contentFixture();const file=path.join(f.db,'templates','items.json'),items=JSON.parse(await fs.readFile(file));items[BAG]={_id:BAG,_type:'Item',_name:'Test bag',_props:{Width:2,Height:2,StackMaxSize:1,Grids:[{_name:'main',_props:{cellsH:2,cellsV:3,filters:[{Filter:[BANDAGE,LONG],ExcludedFilter:[]}]}}]}};items[LONG]={_id:LONG,_type:'Item',_name:'Long item',_props:{Width:2,Height:1,StackMaxSize:10}};items[ROOT]={_id:ROOT,_type:'Item',_name:'Default Inventory',_props:{Slots:[{_name:'Backpack',_props:{filters:[{Filter:[BAG]}]}}]}};await write(file,items);const hfile=path.join(f.db,'templates','handbook.json'),h=JSON.parse(await fs.readFile(hfile));h.Items.push(...[BAG,LONG].map(Id=>({Id,ParentId:h.Categories[0].Id,Price:1000})));await write(hfile,h);await loadCatalog(f.installation,true);return f;}
const entry=(id,tpl=LONG,x=0,y=0,rotated=false,count=1)=>({id:id.repeat(24),tpl,grid:'main',x,y,rotated,count});
test('native grids enforce dimensions, rotation, overlap, filter rules and stack limits',async()=>{
 const f=await fixture(),data=(await f.service.workspace()).catalog.inventory;
 const content={containerId:BAG,items:[entry('1',LONG,1,0,true,3)]};assert.deepEqual(R.errors(data,'Backpack',content),[]);
 assert.match(R.errors(data,'Backpack',{...content,items:[entry('1',LONG,1,0,false)]}).join(),/fit/);
 assert.match(R.errors(data,'Backpack',{...content,items:[...content.items,entry('2',BANDAGE,1,1)]}).join(),/overlap/);
 assert.match(R.errors(data,'Backpack',{...content,items:[entry('1',LONG,0,0,false,11)]}).join(),/stack/);
 assert.match(R.errors(data,'Backpack',{...content,items:[entry('1',BAG)]}).join(),/accept/);
});
test('authored container contents save and reload; invalid placements do not change the saved revision',async()=>{
 const f=await fixture();await f.service.install();const bot=(await f.service.draft('bots')).definition;Object.assign(bot,{name:'Packed NPC',inventoryContents:{Backpack:{containerId:BAG,items:[entry('1',LONG,0,1,false,4)]}}});
 const result=await f.service.save({kind:'bots',definition:bot,expectedDocumentRevision:0});assert.deepEqual((await f.service.workspace()).document.bots[0].inventoryContents,bot.inventoryContents);
 const invalid=structuredClone(result.definition);invalid.inventoryContents.Backpack.items[0].x=2;await assert.rejects(f.service.save({kind:'bots',definition:invalid,expectedDocumentRevision:1}),/fit/);assert.equal((await f.service.workspace()).document.revision,1);
 const conflict={...result.definition,equipment:{Backpack:[]}};await assert.rejects(f.service.save({kind:'bots',definition:conflict,expectedDocumentRevision:1}),/fixed matching/);
});
