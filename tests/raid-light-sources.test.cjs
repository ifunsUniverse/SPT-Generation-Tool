const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {createRaidPacks}=require('../electron/services/raid-packs.cjs');
const mapId='bigmap', base={id:'1'.repeat(32),name:'Lighting smoke',schemaVersion:1,mapId,points:[]};
const light={id:'2'.repeat(32),name:'Overhead',type:'point',position:[1,2,3],rotation:[0,90,0],color:'#fff8e5',intensity:3,range:8,spotAngle:55,enabled:true};
const parent={sourceHash:'1'.repeat(16),sceneIndex:8,sourceFile:'level8',transform:'11'};
async function setup(t){
 const home=await fs.mkdtemp(path.join(os.tmpdir(),'spt-raid-light-'));
 t.after(()=>fs.rm(home,{recursive:true,force:true}));
 const cacheRoot=path.join(home,'cache'), folder=path.join(cacheRoot,'maps',mapId,'v1');
 await fs.mkdir(folder,{recursive:true});
 const write=(file,contents)=>fs.writeFile(path.join(folder,file),JSON.stringify(contents));
 await write('scene-8-objects.json',{...parent,sceneName:'custom_Light',objects:[
   {name:'Lights',transform:'10',parent:'0',localPosition:[0,0,0],localRotation:[0,0,0,1],localScale:[1,1,1]},
   {name:'Fluorescent_lamp',transform:'11',parent:'10',localPosition:[9,2,0],localRotation:[0,0,0,1],localScale:[1,1,1]}]});
 await write('scene-8.json',{sceneIndex:8,transforms:[]});
 const packs=createRaidPacks(path.join(home,'drafts'),{cacheRoot,catalog:async()=>({
   catalog:{items:new Map(),bots:new Map(),locations:new Map([[mapId,{id:mapId}]])},generations:{}
 })});
 return packs;
}
test('standalone and attached point/spot lights survive Save Pack and produce sanitized deployment records',async t=>{
 const packs=await setup(t);
 const attached={...light,id:'3'.repeat(32),type:'spot',parent,position:[0,-.3,0],reference:{sceneName:'untrusted'}};
 const lights=[light,attached,{...light,id:'4'.repeat(32),enabled:false}];
 const result=await packs.saveAndPublish({...base,authoredLights:lights});
 assert.equal(result.publication.ok,true,JSON.stringify(result.publication));
 assert.deepEqual((await packs.load(base.id,mapId)).pack.authoredLights,lights);
 const published=JSON.parse(await fs.readFile(result.publication.path,'utf8')).pack;
 assert.equal(published.authoredLights,undefined);
 assert.equal(published.runtimeLights.length,2);
 assert.equal(published.runtimeLights[0].reference,undefined);
 assert.deepEqual(published.runtimeLights[1].position,[0,-.3,0]);
 assert.equal(published.runtimeLights[1].reference.sceneName,'custom_Light');
 assert.deepEqual(published.runtimeLights[1].reference.chain.map(n=>n.name),['Lights','Fluorescent_lamp']);
});
test('validation rejects duplicates, malformed placement and unverified fixture or variant without replacing last good revision',async t=>{
 const packs=await setup(t);
 const committed=await packs.saveAndPublish({...base,authoredLights:[light]});
 assert.equal(committed.publication.ok,true);
 for(const replacement of [[light,light],[{...light,position:[1,2]}],[{...light,intensity:21}],[{...light,color:'#fff'}]]){
   assert.throws(()=>packs.validate({...base,authoredLights:replacement}),/Invalid authored light/);
 }
 const attempt=await packs.saveAndPublish({...base,authoredLights:[{...light,parent:{...parent,transform:'999'}}]});
 assert.equal(attempt.publication.ok,false);
 assert.equal(attempt.publication.issues[0].code,'LIGHT_SOURCE_UNRESOLVED');
 assert.equal((await packs.publication(base.id,mapId)).revision,committed.publication.revision);
 const variant=await packs.saveAndPublish({...base,environment:{variantId:'fumscustoms'},authoredLights:[light]});
 assert.equal(variant.publication.ok,false);
 assert.match(variant.publication.errors.join(),/verified in-raid scene/);
});
