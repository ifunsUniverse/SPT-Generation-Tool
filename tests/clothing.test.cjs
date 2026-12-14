const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {contentFixture,write,BANDAGE}=require('./content-fixtures.cjs');
const {loadCatalog}=require('../electron/services/catalog.cjs');
const {modelRequest}=require('../electron/services/model-preview.cjs');
const TOP='aaaaaaaaaaaaaaaaaaaaaaa1',FEET='aaaaaaaaaaaaaaaaaaaaaaa2',HANDS='aaaaaaaaaaaaaaaaaaaaaaa3',HEAD='aaaaaaaaaaaaaaaaaaaaaaa4',MANNEQUIN='aaaaaaaaaaaaaaaaaaaaaaa5';
async function fixture(){
  const f=await contentFixture(),c={};
  for(const [id,part,side]of [[TOP,'Body','Usec'],[FEET,'Feet','Bear'],[HANDS,'Hands','Usec'],[HEAD,'Head','Savage'],[MANNEQUIN,'Body','']])c[id]={_id:id,_type:'Item',_name:id===MANNEQUIN?'Top_Mannequin':`${side}_${part}`,_props:{BodyPart:part,Side:side?[side]:[],Prefab:{path:`assets/${id}.bundle`}}};
  c['bbbbbbbbbbbbbbbbbbbbbbbb']={_id:'bbbbbbbbbbbbbbbbbbbbbbbb',_type:'Item',_props:{Body:TOP,Hands:HANDS}};
  await write(path.join(f.db,'templates','customization.json'),c);
  await write(path.join(f.db,'bots','types','assault.json'),{appearance:{body:{[TOP]:1},feet:{[FEET]:1},head:{[HEAD]:1}},inventory:{equipment:{Headwear:{[BANDAGE]:1}}}});
  const catalog=await loadCatalog(f.installation,true);return {...f,catalog};
}
test('all factions share one clothing wardrobe with matching sleeves and no gear',async()=>{
  const f=await fixture(),w=await f.service.workspace();
  assert.deepEqual(w.catalog.clothing.map(c=>c.id).sort(),[TOP,FEET,HANDS].sort());
  assert.equal(w.catalog.clothing.find(c=>c.id===TOP).hands,HANDS);
  assert.equal(w.catalog.bots[0].id,'assault');assert.ok(w.catalog.clothing.some(c=>c.sides.includes('Usec'))&&w.catalog.clothing.some(c=>c.sides.includes('Bear')));
});
test('saved clothing survives reload; wrong slots, gear, and mannequin definitions are rejected',async()=>{
  const f=await fixture();await f.service.install();const d=(await f.service.draft('bots')).definition;
  Object.assign(d,{name:'Mixed wardrobe NPC',appearance:{body:TOP,feet:FEET,hands:HANDS}});
  await f.service.save({kind:'bots',definition:d,expectedDocumentRevision:0});
  const w=await f.service.workspace();assert.deepEqual(w.document.bots[0].appearance,d.appearance);
  for(const appearance of [{body:FEET},{body:BANDAGE},{body:MANNEQUIN},{helmet:TOP}]){
    await assert.rejects(f.service.save({kind:'bots',definition:{...w.document.bots[0],appearance},expectedDocumentRevision:1}),/customization/);
  }
  assert.equal((await f.service.workspace()).document.revision,1);
});
test('clothing preview uses chosen assets and can hide gear without changing the saved equipment',async()=>{
  const f=await fixture(),windows=path.join(f.installation,'EscapeFromTarkov_Data','StreamingAssets','Windows');
  await write(path.join(windows,'Windows.json'),{});for(const id of [TOP,FEET,HEAD])await write(path.join(windows,`assets/${id}.bundle`),{});
  const request=await modelRequest(f.catalog,'assault',{appearance:{body:TOP,feet:FEET,hands:HANDS},hideEquipment:true});
  assert.deepEqual(request.request.parts.map(p=>p.part),['body','feet','head']);assert.ok(request.request.parts[0].bundle.includes(TOP));
  assert.ok(f.catalog.bots.get('assault').inventory.equipment.Headwear[BANDAGE]);
});
