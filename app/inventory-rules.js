(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.InventoryRules=api;})(typeof globalThis!=='undefined'?globalThis:this,()=>{
 const slots=['TacticalVest','Backpack','SecuredContainer','Pockets'];
 function inherits(data,id,target){const seen=new Set();while(id&&!seen.has(id)){if(id===target)return true;seen.add(id);id=data.parents[id];}return false;}
 function accepts(data,grid,id){return !grid.filters.length||grid.filters.some(f=>f.allow.some(t=>inherits(data,id,t))&&!f.exclude.some(t=>inherits(data,id,t)));}
 function size(data,entry){const item=data.items[entry.tpl];return entry.rotated?{w:item.height,h:item.width}:{w:item.width,h:item.height};}
 function errors(data,slot,content){
  if(!slots.includes(slot)||!content||!data.containers[content.containerId])return ['Choose an installed inventory container.'];
  const container=data.containers[content.containerId];
  if(!(data.equipment[slot] || []).some(f=>f.allow.some(t=>inherits(data,content.containerId,t))&&!f.exclude.some(t=>inherits(data,content.containerId,t))))return ['This container does not fit that equipment slot.'];
  if(!Array.isArray(content.items)||content.items.length>500)return ['A container may contain at most 500 entries.'];
  const out=[],ids=new Set(),occupied=new Set();
  for(const entry of content.items){
   const item=data.items[entry?.tpl],grid=container.grids.find(g=>g.name===entry?.grid);
   if(!entry||!item||!grid){out.push('Choose an installed item and a valid grid.');continue;}
   if(!/^[a-f0-9]{24}$/.test(entry.id)||ids.has(entry.id))out.push('Inventory entry IDs must be unique.');ids.add(entry.id);
   if(typeof entry.rotated!=='boolean'||!Number.isInteger(entry.x)||!Number.isInteger(entry.y))out.push('Invalid inventory placement.');
   if(!Number.isInteger(entry.count)||entry.count<1||entry.count>item.stackMax)out.push('Invalid item stack size.');
   if(!accepts(data,grid,entry.tpl))out.push('This container does not accept that item.');
   const {w,h}=grid.kind==='slot'?{w:1,h:1}:size(data,entry);
   if(entry.x<0||entry.y<0||entry.x+w>grid.width||entry.y+h>grid.height){out.push('The item does not fit inside this grid.');continue;}
   for(let y=entry.y;y<entry.y+h;y++)for(let x=entry.x;x<entry.x+w;x++){const cell=`${entry.grid}:${x}:${y}`;if(occupied.has(cell))out.push('Inventory items overlap.');occupied.add(cell);}
  }
  return [...new Set(out)];
 }
 function canPlace(data,slot,content,entry){return !errors(data,slot,{...content,items:[...content.items.filter(i=>i.id!==entry.id),entry]}).length;}
 return {slots,inherits,accepts,size,errors,canPlace};
});
