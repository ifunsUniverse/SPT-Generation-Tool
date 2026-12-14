const Rules=require('../../app/weapon-rules.js');
const cache=new WeakMap();
function weaponCatalog(catalog){
  if(cache.has(catalog))return cache.get(catalog);
  const items={},parts=[],weapons=[],ammo=[],defaults={};
  const filters=slot=>(slot?._props?.filters || []).map(f=>({allow:f.Filter || [],exclude:f.ExcludedFilter || []}));
  for(const [id,t]of Object.entries(catalog.templates)){
    const p=t._props || {},playable=catalog.items.has(id);
    const ammoSlot=s=>/^(camora_|patron_in_weapon)/.test(s._name);
    items[id]={id,parentId:t._parent,name:catalog.items.get(id)?.name || catalog.locale?.[`${id} Name`] || t._name,shortName:catalog.items.get(id)?.shortName || t._name,weapon:playable&&typeof p.weapClass==='string',slots:(p.Slots || []).filter(s=>!ammoSlot(s)).map(s=>({name:s._name,required:!!s._required,filters:filters(s)})),conflicts:p.ConflictingItems || [],defaultAmmo:p.defAmmo || '',ammoSlots:[...(p.Chambers || []),...(p.Cartridges || []),...(p.Slots || []).filter(ammoSlot)].map(s=>({name:s._name,filters:filters(s),capacity:s._max_count || 1}))};
    if(playable){parts.push(id);if(items[id].weapon)weapons.push(id);}
    if(t._type==='Item'&&p.ammoType&&!p.QuestItem&&!p.Unlootable)ammo.push(id);
  }
  const equipment=Object.fromEntries(Rules.weaponSlots.map(slot=>[slot,[]]));
  const inventory=catalog.templates['55d7217a4bdc2d86028b456d'] || Object.values(catalog.templates).find(i=>i._props?.Slots?.some(s=>s._name==='FirstPrimaryWeapon'));
  for(const slot of inventory?._props?.Slots || [])if(Object.hasOwn(equipment,slot._name))equipment[slot._name]=filters(slot);
  // Minimal test installations can omit the client inventory template.
  for(const slot of Rules.weaponSlots)if(!equipment[slot].length)equipment[slot]=[{allow:[...(catalog.equipment.get(slot) || [])],exclude:[]}];
  for(const preset of Object.values(catalog.itemPresets || {})){
    const list=preset._items || [],root=list.find(i=>!i.parentId),base=preset._encyclopedia || root?._tpl;if(!root || !weapons.includes(base)||defaults[base])continue;
    const paths=new Map([[root._id,'root']]),result=[];let pending=list.filter(i=>i!==root);
    for(let depth=0;depth<12&&pending.length;depth++){
      const next=[];for(const n of pending){if(!paths.has(n.parentId)){next.push(n);continue;}const parent=paths.get(n.parentId),owner=list.find(i=>i._id===n.parentId);if(!items[owner?._tpl]?.slots.some(s=>s.name===n.slotId))continue;
        result.push({parent,slot:n.slotId,tpl:n._tpl});paths.set(n._id,`${parent}/${n.slotId}`);
      }pending=next;
    }defaults[base]=result;
  }
  const sort=(a,b)=>items[a].name.localeCompare(items[b].name);weapons.sort(sort);ammo.sort(sort);parts.sort(sort);
  const data={items,parts,weapons,ammo,equipment,defaults};cache.set(catalog,data);return data;
}
function validateWeaponBuilds(builds,catalog){
  if(builds===undefined)return;
  if(!builds||typeof builds!=='object'||Array.isArray(builds))throw new Error('Weapon builds must be keyed by weapon slot.');
  for(const [slot,build]of Object.entries(builds)){
    if(!Rules.weaponSlots.includes(slot))throw new Error('Choose one of the three weapon slots.');
    const errors=Rules.errors(weaponCatalog(catalog),build,slot);if(errors.length)throw new Error(errors[0]);
  }
}
module.exports={weaponCatalog,validateWeaponBuilds};
