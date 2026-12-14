const finite=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
const medicalRoots=new Set(['5448f39d4bdc2d0a728b4568','5448f3a14bdc2d27728b4569','5448f3a64bdc2d60728b456a','5448f3ac4bdc2dce718b4569']);
function hasAncestor(item,catalog,roots){
 const seen=new Set();
 for(let id=item?.id;id&&!seen.has(id);id=catalog.templates?.[id]?._parent){
   if(roots.has(id))return true;
   seen.add(id);
 }
 return false;
}
const injectorRoots=new Set(["5448f3a64bdc2d60728b456a"]);
const repairMode=(item,catalog)=>hasAncestor(item,catalog,injectorRoots)?"all":hasAncestor(item,catalog,medicalRoots)?"targeted":null;
function describeStim(item,catalog){
 const profiles=catalog.stimProfiles||{},name=item?.properties?.StimulatorBuffs;
 const hasNative=typeof name==='string'&&name!==''&&Object.hasOwn(profiles,name)&&Array.isArray(profiles[name]);
 if(!hasNative&&(!repairMode(item,catalog)||name!=null&&name!==''))return null;
 const all=Object.values(profiles).filter(Array.isArray).flat();
 const names=key=>[...new Set(all.map(row=>row?.[key]).filter(s=>typeof s==='string'&&s))].sort();
 const parts=[...new Set(all.flatMap(row=>Array.isArray(row?.AppliesTo)?row.AppliesTo:[]).filter(s=>typeof s==='string'))].sort();
 const types=names('BuffType');if(!types.length)return null;
 return {nightVision:hasAncestor(item,catalog,injectorRoots),limbRepair:repairMode(item,catalog),effects:hasNative?profiles[name]:[],types,skills:names('SkillName'),parts};
}
function validateStim(item,catalog,rows){
 const native=describeStim(item,catalog);
 if(!native||!Array.isArray(rows)||rows.length>64)throw Error('Timed effects require a compatible medical item or an existing native effect profile (up to 64 effects).');
 for(const row of rows){
  if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).some(k=>!['BuffType','AbsoluteValue','Chance','Delay','Duration','SkillName','Value','AppliesTo'].includes(k))||
     !native.types.includes(row.BuffType)||typeof row.AbsoluteValue!=='boolean'||!finite(row.Chance,0,1)||!finite(row.Delay,0,1e8)||!finite(row.Duration,0,1e8)||!finite(row.Value,-1e8,1e8)||
     (row.BuffType==='SkillRate'?!native.skills.includes(row.SkillName):typeof row.SkillName!=='string'||row.SkillName!==''&&!native.skills.includes(row.SkillName))||
     (row.AppliesTo!=null&&(!Array.isArray(row.AppliesTo)||row.AppliesTo.length>16||row.AppliesTo.some(part=>!native.parts.includes(part)))))throw Error('An injector effect has an invalid type, skill, timing, chance, strength, or body area.');
 }
}
function validateRepair(item,catalog,mode){
 if(mode!=null&&mode!==repairMode(item,catalog))throw Error("This limb repair mode is not supported by the source item.");
}
function validateNightVision(item,catalog,value){
 if(value==null)return;
 if(!hasAncestor(item,catalog,injectorRoots))throw Error('Night Vision is only supported on stim injectors.');
 if(typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==2||
    !Number.isInteger(value.minSeconds)||!Number.isInteger(value.maxSeconds)||
    value.minSeconds<1||value.maxSeconds<value.minSeconds||value.maxSeconds>3600)
  throw Error('Night Vision requires whole seconds from 1 through 3600, and maximum must be at least minimum.');
}
module.exports={describeStim,validateStim,validateRepair,validateNightVision};
