const Rules=require('../../app/weapon-rules.js'),{weaponCatalog}=require('./weapons.cjs');
function selectCharacterWeapons(catalog,role,options={}){
 if(options.hideEquipment)return[];
 const builds=options.weaponBuilds||{};if(!builds||typeof builds!=='object'||Array.isArray(builds)||Object.keys(builds).some(s=>!Rules.weaponSlots.includes(s)))throw Error('Invalid character weapon builds.');
 const data=weaponCatalog(catalog),bot=catalog.bots.get(role),selected=[];
 for(const slot of Rules.weaponSlots){
  if(builds[slot]){selected.push({slot,build:builds[slot]});continue;}
  const pool=options.equipment?.[slot];if(pool?.length===0)continue;if(!pool&&(bot.chances?.equipment?.[slot]??100)<50)continue;
  const inherited=Object.entries(bot.inventory?.equipment?.[slot]||{}).filter(([,weight])=>weight>0).sort((a,b)=>b[1]-a[1])[0]?.[0],id=pool?.[0]||inherited;
  if(id&&data.weapons.includes(id))selected.push({slot,build:Rules.factory(data,id)});
 }
 const held=selected.find(w=>w.slot==='FirstPrimaryWeapon')||selected.find(w=>w.slot==='SecondPrimaryWeapon')||selected.find(w=>w.slot==='Holster');
 const backpackPool=options.equipment?.Backpack,backpack=backpackPool?.length===0?null:backpackPool?.[0]||Object.keys(bot.inventory?.equipment?.Backpack||{})[0],lean=!!catalog.templates[backpack]?._props?.LeanWeaponAgainstBody;
 return selected.map(w=>({...w,held:w===held,anchor:w===held?'held':w.slot==='Holster'?'pistol':w.slot==='SecondPrimaryWeapon'?(lean?'secondaryAlternative':'secondary'):(lean?'primaryAlternative':'primary'),type:data.items[w.build.baseId]?.weapon&&catalog.templates[w.build.baseId]?._props?.weapClass==='pistol'?'pistol':'rifle'}));
}
async function addCharacterWeapons(model,catalog,role,options,service,isCurrent=()=>true){
 const selected=selectCharacterWeapons(catalog,role,options),meshes=[...model.meshes],textures={...model.textures},warnings=[...(model.warnings||[])],weapons=[];
 for(const selection of selected){if(!isCurrent())throw Error('Preview selection changed.');try{
  if(selection.anchor==='pistol'){if(!model.holster){warnings.push('Holster: this outfit has no pistol holster.');continue;}selection.anchor=model.holster.anchor;}
  const result=await service.character(selection.build);for(const mesh of result.preview.meshes)meshes.push({...mesh,part:selection.slot,name:selection.slot+': '+mesh.name,weaponAnchor:selection.anchor,boneLocal:true});Object.assign(textures,result.preview.textures);warnings.push(...result.preview.warnings.map(w=>selection.slot+': '+w));weapons.push({slot:selection.slot,held:selection.held,type:selection.type,anchor:selection.anchor,parts:selection.build.parts.length});
 }catch(error){warnings.push(selection.slot+': '+error.message);}}
 return{...model,meshes,textures,warnings,weapons,heldWeaponType:weapons.find(w=>w.held)?.type||null};
}
module.exports={selectCharacterWeapons,addCharacterWeapons};
