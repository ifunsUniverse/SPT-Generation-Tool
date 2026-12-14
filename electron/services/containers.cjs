const R=require('../../app/inventory-rules.js');
const layouts=require('../data/grid-layouts.json');
const cache=new WeakMap();
function containerCatalog(catalog){
 if(cache.has(catalog))return cache.get(catalog);
 const parents={},containers={},items={},equipment={};
 const filters=s=>(s?._props?.filters || []).map(f=>({allow:f.Filter || [],exclude:f.ExcludedFilter || []}));
 for(const [id,t]of Object.entries(catalog.templates)){
  parents[id]=t._parent;
  if(t._props?.Grids?.length)containers[id]={id,name:catalog.items.get(id)?.name || catalog.locale?.[`${id} Name`] || t._name,grids:[...t._props.Grids.map(g=>({name:g._name,kind:'grid',width:g._props.cellsH,height:g._props.cellsV,filters:filters(g)})),...(t._props.Slots || []).filter(s=>/^SpecialSlot\d+$/.test(s._name)).map(s=>({name:s._name,kind:'slot',width:1,height:1,filters:filters(s)}))]};
 }
 for(const [id,item]of catalog.items)items[id]={id,width:item.width,height:item.height,stackMax:Math.max(1,Math.floor(item.properties.StackMaxSize || 1))};
 for(const slot of catalog.templates['55d7217a4bdc2d86028b456d']?._props?.Slots || [])if(R.slots.includes(slot._name))equipment[slot._name]=filters(slot);
 for(const [id,c]of Object.entries(containers)){const props=catalog.templates[id]._props,layout=layouts[props.RigLayoutName || props.GridLayoutName];if(layout?.length===c.grids.filter(g=>g.kind==='grid').length)c.grids.forEach((g,i)=>{if(layout[i])Object.assign(g,layout[i]);});else {let x=0;for(const grid of c.grids.filter(g=>g.kind==='grid')){Object.assign(grid,{x,y:0});x+=grid.width+.12;}}}
 const data={parents,containers,items,equipment};cache.set(catalog,data);return data;
}
function inventoryData(catalog,custom=[]){const source=containerCatalog(catalog),data={...source,items:{...source.items},containers:{...source.containers},parents:{...source.parents}};for(const item of custom){const base=source.items[item.cloneFrom];if(base)data.items[item.id]={...base,id:item.id,...Object.fromEntries(Object.entries({width:item.overrides?.Width,height:item.overrides?.Height,stackMax:item.overrides?.StackMaxSize}).filter(([,v])=>v!==undefined))};data.parents[item.id]=item.cloneFrom;if(source.containers[item.cloneFrom])data.containers[item.id]={...source.containers[item.cloneFrom],id:item.id,grids:source.containers[item.cloneFrom].grids.map(g=>({...g,...item.gridSizes?.[g.name]}))};}return data;}
function validateContents(contents,catalog,custom=[]){
 if(contents===undefined)return;
 if(!contents||typeof contents!=='object'||Array.isArray(contents))throw new Error('Inventory contents must be keyed by container slot.');
 const data=inventoryData(catalog,custom);for(const [slot,content]of Object.entries(contents)){const errors=R.errors(data,slot,content);if(errors.length)throw new Error(errors[0]);}
}
function validateGridSizes(item,props){if(item.gridSizes===undefined)return;if(!item.gridSizes||typeof item.gridSizes!=='object'||Array.isArray(item.gridSizes))throw Error('Invalid container cell dimensions.');for(const [name,size]of Object.entries(item.gridSizes)){if(!props.Grids?.some(g=>g._name===name)||!size||Object.keys(size).some(k=>!['width','height'].includes(k))||!['width','height'].every(k=>Number.isInteger(size[k])&&size[k]>=1&&size[k]<=64))throw Error('Choose a native container grid and whole cell width/height between 1 and 64.');}}
module.exports={containerCatalog,inventoryData,validateContents,validateGridSizes};
