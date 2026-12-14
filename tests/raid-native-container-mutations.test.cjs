const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {proofFromIndex,nativeContainerMutationFor} = require('../electron/services/raid-native-container-mutations.cjs');
const loc = {sceneIndex:8, sourceHash:'test-source', sourceFile:'level8'};
const pose = {localPosition:[1,2,3],localRotation:[0,0,0,1],localScale:[1,1,1]};
const root = {name:'card_file',transform:'1',parent:'90',...pose};
const level = {name:'CachedSceneRoot',transform:'90',parent:'0',...pose};
const drawer = i => ({name:'card_file_box_0'+i,transform:String(i+1),parent:'1',...pose,
  components:[{script:'LootableContainer',container:{id:'container_test_'+i,operatable:true}}]});
const scene = (...objects) => ({...loc,schemaVersion:4,sceneName:'Example',objects});
test('proves the entire filing cabinet with four signed cache member IDs',()=>{
  const p=proofFromIndex(scene(root,level,...[1,2,3,4].map(drawer)),{...loc,transform:'1'});
  assert.deepEqual(p.chain,['card_file','CachedSceneRoot']);
  assert.deepEqual(p.memberIds,['container_test_1','container_test_2','container_test_3','container_test_4']);
});
test('fails closed on partial selection, wrong source, duplicated IDs, and unrelated descendants',()=>{
  const d=scene(root,level,drawer(1),drawer(2),drawer(3),drawer(4));
  assert.equal(proofFromIndex(d,{...loc,sourceHash:'other',transform:'1'}),null);
  assert.throws(()=>proofFromIndex(d,{...loc,transform:'2'}),/full native/);
  assert.throws(()=>proofFromIndex(scene(root,level,drawer(1),{...drawer(1),transform:'3'}),{...loc,transform:'1'}),/full native/);
  assert.throws(()=>proofFromIndex(scene(root,level,drawer(1),{transform:'3',parent:'1',components:[{script:'Door'}]}),{...loc,transform:'1'}),/full native/);
});
test('requires original variant and refuses mixing arbitrary collider/loot overrides',async()=>{
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),'native-move-'));
  try{
    const cache=path.join(folder,'maps','bigmap','test');
    await fs.mkdir(cache,{recursive:true});
    await fs.writeFile(path.join(cache,'scene-8-objects.json'),JSON.stringify(scene(root,level,drawer(1),drawer(2),drawer(3),drawer(4))));
    const change={...loc,enabled:true,transform:'1',objectState:'disabled'};
    assert.ok(await nativeContainerMutationFor(folder,'bigmap','original',change));
    await assert.rejects(nativeContainerMutationFor(folder,'bigmap','backport',change),/Original/);
    await assert.rejects(nativeContainerMutationFor(folder,'bigmap','original',{...change,colliderOverrides:[{}]}),/collider overrides/);
    await assert.rejects(nativeContainerMutationFor(folder,'bigmap','original',{...change,scale:[0,1,1]}),/scale must/);
  }finally{ await fs.rm(folder,{force:true,recursive:true}); }
});



test('ignores older same-source caches but blocks legacy-only native roots',async()=>{
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),'native-move-cache-'));
  try{
    const map=path.join(folder,'maps','bigmap');
    const old=path.join(map,'older');
    const current=path.join(map,'current');
    const change={...loc,enabled:true,transform:'1',position:[3,4,5]};
    const fixture=scene(root,level,drawer(1),drawer(2),drawer(3),drawer(4));
    await fs.mkdir(old,{recursive:true});
    await fs.writeFile(path.join(old,'scene-8-objects.json'),JSON.stringify({...fixture,schemaVersion:3,
      objects:fixture.objects.map(n=>({...n,components:n.components?.map(c=>({...c,container:undefined}))}))}));
    await assert.rejects(nativeContainerMutationFor(folder,'bigmap','original',change),/Rebuild this map cache/);
    await fs.mkdir(current,{recursive:true});
    await fs.writeFile(path.join(current,'scene-8-objects.json'),JSON.stringify(fixture));
    const proof=await nativeContainerMutationFor(folder,'bigmap','original',change);
    assert.equal(proof.memberIds.length,4);
  }finally{await fs.rm(folder,{force:true,recursive:true});}
});
