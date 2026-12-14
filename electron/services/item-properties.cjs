const scalarLocked=new Set(['Name','ShortName','Description','QuestItem','Unlootable','__proto__','constructor','prototype','StimulatorBuffs','medEffectType','AnimationVariantsNumber','StackObjectsCount','QuestStashMaxCount','LeftHandItem','IsSpecialSlotOnly','IsSecretExitRequirement','IsLockedafterEquip','NotShownInSlot','HideEntrails','MergesWithChildren','ForbidMissingVitalParts','ForbidNonEmptyContainers','UnlootableFromSlot']);
const enums=new Set(['BackgroundColor','RarityPvE','ArmorMaterial','armorClass']);
function editableProperties(item,catalog){
 return Object.entries(item.properties).flatMap(([key,value])=>{
  if(/^ExtraSize/.test(key)||scalarLocked.has(key)||!['number','boolean','string'].includes(typeof value))return[];
  if(['MaxHpResource','hpResourceRate'].includes(key)&&!(value>0))return[];
  const field={key,value,type:typeof value};
  if(typeof value==='string'){if(!enums.has(key))return[];field.choices=key==='armorClass'?[...new Set(['1','2','3','4','5','6',value])]:[...new Set([...catalog.items.values()].map(i=>i.properties[key]).filter(v=>typeof v==='string'))].sort();}
  if(typeof value==='number'){
   field.min=-1e10;field.max=1e10;field.step='any';
   if(['Width','Height','StackMaxSize'].includes(key)){field.min=1;field.max=key==='StackMaxSize'?1e9:64;field.step=1;}
   if(['Weight','Durability','MaxDurability','MaxHpResource','hpResourceRate','medUseTime'].includes(key)){field.min=0;field.max=1e6;}
  }
  return[field];
 }).sort((a,b)=>a.key.localeCompare(b.key));
}
module.exports={editableProperties};
