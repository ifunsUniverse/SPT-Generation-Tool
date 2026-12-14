const fs=require('node:fs/promises'),path=require('node:path');
const indexes=new WeakMap();
const read=async file=>{try{return JSON.parse((await fs.readFile(file,'utf8')).replace(/^\uFEFF/,''));}catch(e){if(e.code==='ENOENT')return null;throw e;}};
function containerFits(catalog,sourceId,poolId){
 const item=catalog.items.get(sourceId),template=catalog.templates[poolId],grids=template?._props?.Grids;
 if(!item||!Array.isArray(grids)||!grids.length)return false;
 const ancestry=new Set();for(let id=sourceId;id&&!ancestry.has(id);id=catalog.templates[id]?._parent)ancestry.add(id);
 return grids.some(grid=>{const props=grid._props||{},fits=(item.width<=props.cellsH&&item.height<=props.cellsV)||(item.height<=props.cellsH&&item.width<=props.cellsV);if(!fits)return false;return (props.filters||[]).some(filter=>{const allowed=filter.Filter||[],excluded=filter.ExcludedFilter||[];return (!allowed.length||allowed.some(id=>ancestry.has(id)))&&!excluded.some(id=>ancestry.has(id));});});
}
async function ensureLootIndex(catalog){
 if(indexes.has(catalog))return indexes.get(catalog);
 const promise=(async()=>{const maps=[];
  for(const map of catalog.locations.values()){
   const root=path.join(catalog.installation.serverPath,'SPT_Data/database/locations',map.id);
   const loose=await read(path.join(root,'looseLoot.json')),counts=new Map(),loosePools=new Map();
   for(const point of loose?.spawnpoints||[]){const weights=new Map((point.itemDistribution||[]).filter(i=>i.relativeProbability>0).map(i=>[i.composedKey?.key,i.relativeProbability]));for(const item of point.template?.Items||[]){if(!weights.has(item.composedKey)||item.parentId)continue;const record={id:String(point.template.Id||''),key:String(item.composedKey),weight:weights.get(item.composedKey),total:(point.itemDistribution||[]).reduce((sum,i)=>sum+(Number(i.relativeProbability)||0),0)};if(!loosePools.has(item._tpl))loosePools.set(item._tpl,[]);loosePools.get(item._tpl).push(record);counts.set(item._tpl,(counts.get(item._tpl)||0)+1);}}
   const positions=await read(path.join(root,'staticContainers.json')),types=new Map();for(const p of positions?.staticContainers||[]){const id=(p.template?.Items||[]).find(i=>i._id===p.template.Root)?._tpl;if(id)types.set(id,(types.get(id)||0)+1);}
   const distribution=await read(path.join(root,'staticLoot.json')),pools=new Map();
   for(const [id,pool]of Object.entries(distribution||{})){if(!types.has(id))continue;const weights=new Map();for(const i of pool.itemDistribution||[])if(i.relativeProbability>0)weights.set(i.tpl,(weights.get(i.tpl)||0)+i.relativeProbability);if(weights.size)pools.set(id,{id,name:catalog.locale[id+' Name']||catalog.templates[id]?._name||id,weights,count:types.get(id)});}
   if(counts.size||pools.size)maps.push({...map,loose:counts,loosePools,pools});
  }
  const index={maps};catalog.lootIndex=index;return index;
 })();indexes.set(catalog,promise);try{return await promise;}catch(e){indexes.delete(catalog);throw e;}
}
async function lootOptions(catalog,id){
 if(!catalog.items.has(id))throw Error('Choose a playable source item.');const index=await ensureLootIndex(catalog),pools=new Map();
 for(const map of index.maps)for(const pool of map.pools.values()){if(!pools.has(pool.id))pools.set(pool.id,{id:pool.id,name:pool.name,maps:[],sourceMaps:[]});const p=pools.get(pool.id);p.maps.push(map.id);if(pool.weights.has(id))p.sourceMaps.push(map.id);}
 const names=new Map();for(const map of index.maps)names.set(map.name,(names.get(map.name)||0)+1);
 return{ok:true,maps:index.maps.map(m=>({id:m.id,name:names.get(m.name)>1?`${m.name} (${m.id})`:m.name,loosePoints:m.loose.get(id)||0,loosePools:m.loosePools.get(id)||[],sourceContainers:[...m.pools.values()].filter(p=>p.weights.has(id)).map(p=>p.id)})),containers:[...pools.values()].map(p=>({...p,compatible:containerFits(catalog,id,p.id),nativeWeights:Object.fromEntries(index.maps.filter(m=>m.pools.has(p.id)).map(m=>[m.id,m.pools.get(p.id).weights.get(id)||0]))})).sort((a,b)=>a.name.localeCompare(b.name))};
}
function validateLoot(doc,catalog,{ deferLootPools = false } = {}){
 const active=[];const fail=m=>{throw Error(m);};
 for(const item of doc.items){const l=item.lootDistribution;if(l===undefined||l===null)continue;
  if(typeof l!=='object'||Array.isArray(l)||!['source','containers','independent'].includes(l.mode)||['enabled','looseLoot','containerLoot'].some(k=>typeof l[k]!=='boolean'))fail('Invalid loot distribution settings.');
  if(l.mode==='independent'){
   if(!['source','manual'].includes(l.poolMode||'source'))fail('Choose inherited or manual loot pools.');
   if(l.poolMode==='manual'&&l.looseLoot)fail('Manual loose loot pools are not supported by this SPT installation. Use inherited loose loot pools.');
   const validWeight=(v,label)=>{if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>1e9)fail(label+' must be a finite relative weight between 0 and 1,000,000,000.');};
   validWeight(l.defaultWeight,'Default loot weight');
   for(const [key,valid] of [['mapWeights',id=>catalog.locations.has(id)],['containerWeights',id=>/^[a-f0-9]{24}$/.test(id)],['mapContainerWeights',id=>{const [map,pool]=id.split('|');return catalog.locations.has(map)&&/^[a-f0-9]{24}$/.test(pool);} ],['loosePoolWeights',id=>typeof id==='string'&&id.length<220&&id.includes('|')]]){const values=l[key]||{};if(!values||typeof values!=='object'||Array.isArray(values)||Object.keys(values).length>1000)fail('Invalid '+key+'.');for(const [id,weight] of Object.entries(values)){if(!valid(id))fail('Unknown loot pool override: '+id);validWeight(weight,key+' override');}}
   for(const [key,valid] of [['disabledMaps',id=>catalog.locations.has(id)],['disabledContainers',id=>/^[a-f0-9]{24}$/.test(id)]])if(!Array.isArray(l[key]||[])||new Set(l[key]||[]).size!==(l[key]||[]).length||(l[key]||[]).some(id=>!valid(id)))fail('Invalid '+key+'.');
  }else if(typeof l.chancePercent!=='number'||!Number.isFinite(l.chancePercent)||l.chancePercent<0||l.chancePercent>100)fail('Loot chance must be between 0 and 100%.');
  if(!Array.isArray(l.maps)||l.maps.length>50||new Set(l.maps).size!==l.maps.length||l.maps.some(id=>typeof id!=='string'||!catalog.locations.has(id)))fail('Choose installed loot maps.');
  if(!Array.isArray(l.containers)||l.containers.length>100||new Set(l.containers).size!==l.containers.length||l.containers.some(id=>typeof id!=='string'||!/^[a-f0-9]{24}$/.test(id)))fail('Choose valid container pool IDs.');
  if(l.enabled&&(l.mode==='independent'?(l.defaultWeight>0||['mapWeights','containerWeights','mapContainerWeights','loosePoolWeights'].some(key=>Object.values(l[key]||{}).some(w=>w>0))):l.chancePercent>0)){if(!l.looseLoot&&!l.containerLoot)fail('Enable loose loot or container loot.');if(l.mode==='containers'&&(!l.containerLoot||l.looseLoot||!l.containers.length))fail('Specific container mode requires at least one container pool and no loose loot.');if(l.mode==='independent'&&l.poolMode==='manual'&&(!l.containerLoot||!l.containers.length))fail('Choose at least one manual container pool.');active.push(item);}
 }
 if(!active.length||deferLootPools)return;const index=catalog.lootIndex;if(!index)fail('Loot catalog is not loaded. Reopen Loot Pool Distribution.');
 const matches=(item,map)=>!item.lootDistribution.maps.length||item.lootDistribution.maps.includes(map.id);
 const includes=(item,pool)=>item.lootDistribution.containerLoot&&(!item.lootDistribution.containers.length||item.lootDistribution.containers.includes(pool.id));
 const budget=(list,label)=>{if(list.filter(i=>i.lootDistribution.mode!=='independent').reduce((n,i)=>n+i.lootDistribution.chancePercent,0)>100.000001)fail('Combined loot chances exceed 100% for '+label+'. Reduce the overlapping item shares.');};
 const weight=(l,map,pool,point)=>{let value=l.mapWeights?.[map.id]??l.defaultWeight;if(pool)value=l.containerWeights?.[pool.id]??value;if(pool)value=l.mapContainerWeights?.[`${map.id}|${pool.id}`]??value;if(point)value=l.loosePoolWeights?.[`${map.id}|${point.id}|${point.key}`]??value;return value;};
 for(const item of active){const l=item.lootDistribution,selected=index.maps.filter(m=>matches(item,m)&&!(l.disabledMaps||[]).includes(m.id));for(const id of l.containers){if(!selected.some(m=>m.pools.has(id)))fail('A selected container pool is not present on the selected maps.');if(l.mode==='independent'&&l.poolMode==='manual'&&!containerFits(catalog,item.cloneFrom,id))fail('The source item does not fit a selected container or is excluded by its native grid filter.');}for(const id of Object.keys(l.mapContainerWeights||{}))if(!selected.some(m=>[...m.pools.values()].some(p=>`${m.id}|${p.id}`===id)))fail('A map-specific container override no longer matches the installed pool. Reset that override.');for(const id of Object.keys(l.loosePoolWeights||{}))if(!selected.some(m=>(m.loosePools.get(item.cloneFrom)||[]).some(p=>`${m.id}|${p.id}|${p.key}`===id)))fail('A loose loot pool override no longer matches the installed source item. Reset that override.');const found=selected.some(m=>{
   const inherited=l.mode==='source'||l.mode==='independent'&&l.poolMode!=='manual',manual=l.mode==='containers'||l.mode==='independent'&&l.poolMode==='manual';
   if(inherited&&l.looseLoot&&(m.loosePools.get(item.cloneFrom)||[]).some(p=>l.mode!=='independent'||weight(l,m,null,p)>0))return true;
   return [...m.pools.values()].some(p=>includes(item,p)&&!(l.disabledContainers||[]).includes(p.id)&&(manual||inherited&&p.weights.has(item.cloneFrom))&&(l.mode!=='independent'||weight(l,m,p)>0));
  });if(!found)fail('No eligible loot pools with positive weight found. Choose other maps, containers, or weights.');
  if(l.containerLoot){const source=catalog.items.get(item.cloneFrom);if(source?.properties?.Slots?.some(s=>s._required)&&!catalog.presetItems.has(item.cloneFrom))fail('This item needs a factory preset before it can spawn in containers.');}
 }
 for(const map of index.maps){const rules=active.filter(i=>matches(i,map));const sources=new Set(rules.map(i=>i.cloneFrom));for(const source of sources){if(map.loose.has(source))budget(rules.filter(i=>i.cloneFrom===source&&i.lootDistribution.mode==='source'&&i.lootDistribution.looseLoot),map.name+' loose loot');}
  for(const pool of map.pools.values()){budget(rules.filter(i=>i.lootDistribution.mode==='containers'&&includes(i,pool)),map.name+' / '+pool.name);for(const source of sources)if(pool.weights.has(source))budget(rules.filter(i=>i.cloneFrom===source&&i.lootDistribution.mode==='source'&&includes(i,pool)),map.name+' / '+pool.name+' / source item');}
 }
}
module.exports={ensureLootIndex,lootOptions,validateLoot};
