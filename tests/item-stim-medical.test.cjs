const {test}=require('node:test'),assert=require('node:assert/strict');
const {describeStim,validateStim,validateRepair}=require('../electron/services/item-stim.cjs');
test('medical clones may add timed effects without requiring an original buff',()=>{
 const roots=['5448f39d4bdc2d0a728b4568','5448f3a14bdc2d27728b4569','5448f3a64bdc2d60728b456a','5448f3ac4bdc2dce718b4569'];
 const sample={BuffType:'HealthRate',SkillName:'',AbsoluteValue:true,Chance:1,Delay:10,Duration:20,Value:0.5};
 const catalog={templates:{},stimProfiles:{known:[sample]}};
 for(const [i,parent]of roots.entries()){
  const child='medicine-'+i;catalog.templates[child]={_parent:parent};
  const item={id:child,properties:{StimulatorBuffs:''}};
  assert.deepEqual(describeStim(item,catalog).effects,[]);
  validateStim(item,catalog,[sample]);
  const mode=i===2?"all":"targeted";
  assert.equal(describeStim(item,catalog).limbRepair,mode);
  validateRepair(item,catalog,mode);
  assert.throws(()=>validateRepair(item,catalog,mode==="all"?"targeted":"all"),/not supported/);
 }
 const part={id:'weapon-component',properties:{StimulatorBuffs:''}};
 assert.equal(describeStim(part,catalog),null);
 assert.throws(()=>validateRepair(part,catalog,"all"),/not supported/);
 assert.throws(()=>validateStim(part,catalog,[sample]),/compatible medical item/);
 assert.deepEqual(catalog.stimProfiles.known,[sample]);
});

test('Night Vision accepts configurable ordered whole-second bounds on injectors only',()=>{
 const {validateNightVision}=require('../electron/services/item-stim.cjs');
 const c={templates:{injector:{_parent:'5448f3a64bdc2d60728b456a'},medkit:{_parent:'5448f39d4bdc2d0a728b4568'}}};
 const valid={minSeconds:35,maxSeconds:75};validateNightVision({id:'injector'},c,valid);
 assert.throws(()=>validateNightVision({id:'medkit'},c,valid),/only supported/);
 for(const bad of [{minSeconds:76,maxSeconds:75},{minSeconds:0,maxSeconds:20},{minSeconds:1.5,maxSeconds:9},{minSeconds:1,maxSeconds:3601},{minSeconds:1,maxSeconds:2,foo:true}])
  assert.throws(()=>validateNightVision({id:'injector'},c,bad),/Night Vision requires/);
});
