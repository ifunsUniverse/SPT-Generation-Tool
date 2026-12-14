(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.WeaponRules=api;})(typeof globalThis!=='undefined'?globalThis:this,()=>{
  const weaponSlots=['FirstPrimaryWeapon','SecondPrimaryWeapon','Holster'];
  const validPart=p=>!!p&&typeof p.parent==='string'&&p.parent.length<=650&&/^root(?:\/[A-Za-z0-9_]+){0,12}$/.test(p.parent)&&typeof p.slot==='string'&&/^[A-Za-z0-9_]{1,80}$/.test(p.slot)&&typeof p.tpl==='string'&&p.tpl!=='';
  const pathOf=p=>`${p.parent}/${p.slot}`;
  function inherits(data,id,target){const seen=new Set();while(id&&!seen.has(id)){if(id===target)return true;seen.add(id);id=data.items[id]?.parentId;}return false;}
  function accepts(data,filters,id){return (filters || []).some(f=>(f.allow || []).some(t=>inherits(data,id,t))&&!(f.exclude || []).some(t=>inherits(data,id,t)));}
  function nodes(build){return [{path:'root',tpl:build.baseId},...(build.parts || []).map(p=>({...p,path:pathOf(p)}))];}
  function conflicts(data,a,b){return (data.items[a]?.conflicts || []).some(t=>inherits(data,b,t))||(data.items[b]?.conflicts || []).some(t=>inherits(data,a,t));}
  function placements(data,baseId){return weaponSlots.filter(slot=>accepts(data,data.equipment[slot],baseId));}
  function attachmentSlots(data,build){return nodes(build).flatMap(n=>(data.items[n.tpl]?.slots || []).map(s=>({...s,parent:n.path,path:`${n.path}/${s.name}`,owner:n.tpl,selected:(build.parts || []).find(p=>p.parent===n.path&&p.slot===s.name)?.tpl || ''})));}
  function prune(build,path){build.parts=(build.parts || []).filter(p=>pathOf(p)!==path&&!p.parent.startsWith(path+'/')&&p.parent!==path);}
  function candidates(data,build,parent,slotName){
    const owner=nodes(build).find(n=>n.path===parent),slot=data.items[owner?.tpl]?.slots.find(s=>s.name===slotName);if(!slot)return [];
    const path=`${parent}/${slotName}`,others=nodes(build).filter(n=>n.path!==path&&!n.path.startsWith(path+'/'));
    return data.parts.filter(id=>accepts(data,slot.filters,id)&&others.every(n=>!conflicts(data,id,n.tpl)));
  }
  function setPart(data,build,parent,slot,tpl){
    if(tpl&&!candidates(data,build,parent,slot).includes(tpl))throw new Error('That attachment is incompatible with this slot or conflicts with another part.');
    prune(build,`${parent}/${slot}`);if(tpl)build.parts.push({parent,slot,tpl});
  }
  function ammunition(data,build){
    const entries=nodes(build),main=entries.filter(n=>n.path==='root'||!entries.some(other=>other.path!=='root'&&data.items[other.tpl]?.weapon&&n.path.startsWith(other.path+'/'))).filter(n=>n.path==='root'||!data.items[n.tpl]?.weapon);
    const containers=main.flatMap(n=>data.items[n.tpl]?.ammoSlots || []);
    return data.ammo.filter(id=>containers.length?containers.every(s=>accepts(data,s.filters,id)):id===data.items[build.baseId]?.defaultAmmo);
  }
  function errors(data,build,destination){
    const out=[];if(!build||typeof build!=='object'||!data.weapons.includes(build.baseId))return ['Choose an installed weapon base.'];
    if(!Array.isArray(build.parts)||build.parts.length>100)return ['A weapon may contain at most 100 attachment selections.'];
    if(!build.parts.every(validPart))return ['Invalid attachment record.'];
    const all=nodes(build),byPath=new Map([['root',all[0]]]);
    for(const n of all.slice(1).sort((a,b)=>a.path.split('/').length-b.path.split('/').length)){
      if(byPath.has(n.path)){out.push(`Duplicate attachment slot: ${n.path}`);continue;}
      const owner=byPath.get(n.parent),slot=data.items[owner?.tpl]?.slots.find(s=>s.name===n.slot);
      if(!slot||!data.parts.includes(n.tpl)||!accepts(data,slot.filters,n.tpl))out.push(`Incompatible attachment in ${n.slot}.`);
      byPath.set(n.path,n);
    }
    for(let i=0;i<all.length;i++)for(let j=i+1;j<all.length;j++)if(conflicts(data,all[i].tpl,all[j].tpl))out.push('The build contains conflicting attachments.');
    for(const slot of attachmentSlots(data,build))if(slot.required&&!slot.selected)out.push(`Required: ${data.items[slot.owner]?.name || 'Weapon'} / ${slot.name.replace(/^mod_/,'').replaceAll('_',' ')}`);
    if(destination&&!placements(data,build.baseId).includes(destination))out.push('This weapon cannot be equipped in that weapon slot.');
    if(!placements(data,build.baseId).length)out.push('This base has no standalone equipment slot; it may be a mounted or underbarrel weapon.');
    const ammo=ammunition(data,build);if(!build.ammoId||!ammo.includes(build.ammoId))out.push('Choose ammunition compatible with the weapon and its magazine.');
    return [...new Set(out)];
  }
  function factory(data,baseId){
    const build={baseId,parts:[],ammoId:''},preset=data.defaults[baseId] || [];
    for(const p of [...preset].sort((a,b)=>a.parent.split('/').length-b.parent.split('/').length))try{setPart(data,build,p.parent,p.slot,p.tpl);}catch{}
    const allowed=ammunition(data,build);build.ammoId=allowed.includes(data.items[baseId]?.defaultAmmo)?data.items[baseId].defaultAmmo:allowed[0] || '';return build;
  }
  return {weaponSlots,validPart,pathOf,inherits,accepts,nodes,placements,attachmentSlots,candidates,setPart,prune,ammunition,errors,factory};
});
