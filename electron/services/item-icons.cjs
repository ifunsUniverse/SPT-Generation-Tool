const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { loadCatalog, readJson } = require('./catalog.cjs');
const { createOnlineItemIcons } = require('./online-item-icons.cjs');

// EFT IconsHash.GetItemHash / MongoID.GetHashCode for an item without attachments.
function itemIconHash(id, extra = 0) {
  return 17 ^ parseInt(id.slice(0,8),16) ^ Math.imul(parseInt(id.slice(8,16),16),3637) ^ Math.imul(parseInt(id.slice(16),16),5807) ^ extra;
}
function nativeStringHash(value) {
  let a=5381,b=a;
  for(let i=0;i<value.length;i+=2){a=Math.imul(a,33)^value.charCodeAt(i);if(i+1<value.length)b=Math.imul(b,33)^value.charCodeAt(i+1);}
  return (a+Math.imul(b,1566083941))|0;
}
function iconHashes(item, catalog) {
  const p = item.properties || {};
  let masks = [0];
  if (p.Foldable) masks = masks.flatMap(m => [m ^ 48, m ^ 46]);
  if (p.Togglable) masks = masks.flatMap(m => [m ^ 23, m ^ 24]);
  if (p.ammoType) masks = masks.map(m => m ^ 1512);
  if (p.Cartridges?.length) masks = masks.map(m => m ^ 92);
  const preferred=[];
  const hashes=masks.map(m => itemIconHash(item.id, m));
  if(catalog){
    // The native cache includes attached soft armor and plates in a container's hash.
    const root={_id:'root',_tpl:item.id},graph=[root];
    for(const slot of p.Slots || []){const plate=slot._props?.filters?.[0]?.Plate;if(catalog.templates[plate])graph.push({_id:slot._id,_tpl:plate,parentId:root._id,slotId:slot._name});}
    const presets=Object.values(catalog.itemPresets || {}).filter(p=>p._encyclopedia===(item.sourceId||item.id) && p._items?.length).map(p=>item.sourceId?{...p,_items:p._items.map(i=>!i.parentId&&i._tpl===item.sourceId?{...i,_tpl:item.id}:i)}:p);
    for(const candidate of [graph,...presets.map(p=>p._items)]){
      const top=candidate.find(i=>!i.parentId);if(!top)continue;
      function sum(entry,seed,depth=0){
        if(depth>12)return 0;
        const native=catalog.items.get(entry._tpl) || {id:entry._tpl,properties:catalog.templates[entry._tpl]?._props || {}};
        let hash=Math.imul(iconHashes(native)[0]^17,seed);
        if(!native.properties.HideEntrails)for(const child of candidate.filter(i=>i.parentId===entry._id)){
          const address=(Math.imul(nativeStringHash(child.slotId || ''),2777)+Math.imul(itemIconHash(entry._tpl)^17,7901))|0;
          hash^=sum(child,Math.imul(seed,6529)^address,depth+1);
        }
        return hash;
      }
      const assembled=17^sum(top,1);hashes.push(assembled);if(item.isWeapon&&candidate!==graph)preferred.push(assembled);
      if(p.Foldable)hashes.push(assembled^48^46);
    }
  }
  return [...new Set(preferred.length?preferred:hashes)];
}
function createItemIcons(settings, options = {}) {
  const online=options.online || (options.cacheRoot ? createOnlineItemIcons(options.cacheRoot) : null);
  const roots = options.roots || [...new Set([
    path.join(os.tmpdir(),'Battlestate Games','EscapeFromTarkov','Icon Cache','live'),
    ...(process.env.LOCALAPPDATA ? [path.join(process.env.LOCALAPPDATA,'Temp','Battlestate Games','EscapeFromTarkov','Icon Cache','live')] : [])
  ])];
  const cache = new Map();
  let hashesCatalog;const hashes = new Map();
  async function image(file) {
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) return null;
    const key = `${file}:${stat.size}:${stat.mtimeMs}`;
    if (cache.has(key)) return cache.get(key);
    const bytes = await fs.readFile(file);
    if (bytes.subarray(0,8).toString('hex') !== '89504e470d0a1a0a') return null;
    const dataUrl = `data:image/png;base64,${bytes.toString('base64')}`;
    if (cache.size >= 256) cache.delete(cache.keys().next().value);
    cache.set(key,dataUrl); return dataUrl;
  }
  async function load(ids) {
    if (!Array.isArray(ids) || ids.length > 60 || ids.some(id => typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id))) throw new Error('Choose up to 60 installed item icons.');
    const saved = await settings.load(), catalog = await loadCatalog(saved.directory);
    if(hashesCatalog!==catalog){hashesCatalog=catalog;hashes.clear();}
    const indexes = await Promise.all(roots.map(async root => {
      try { return { root, index: await readJson(path.join(root,'index.json')) }; }
      catch (e) { if (['ENOENT','ENOTDIR'].includes(e.code) || e instanceof SyntaxError) return null; throw e; }
    }));
    let definitions=[];try{definitions=(await readJson(path.join(catalog.installation.modsPath,'SPT-Generation','content','generations.json'))).items||[];}catch(e){if(e.code!=='ENOENT')throw e;}
    const custom=new Map(definitions.filter(d=>catalog.items.has(d.cloneFrom)).map(d=>[d.id,d]));
    const handbook = await readJson(path.join(catalog.installation.serverPath,'SPT_Data','database','templates','handbook.json'));
    const categories = new Map(handbook.Categories.map(c => [c.Id,c]));
    const icons = await Promise.all([...new Set(ids)].map(async id => {
      const definition=custom.get(id),base=definition?catalog.items.get(definition.cloneFrom):null;
      const item = definition?{...base,id,sourceId:definition.cloneFrom,properties:{...base.properties,...definition.overrides}}:(catalog.browseItems||catalog.items).get(id); if (!item) throw new Error('Choose an installed handbook item.');
      const hashKey=definition?id+':'+definition.revision:id;if(!hashes.has(hashKey))hashes.set(hashKey,iconHashes(item,catalog));
      for (const source of indexes.filter(Boolean)) for (const hash of hashes.get(hashKey)) {
        const fileId = source.index[hash]; if (!Number.isSafeInteger(fileId) || fileId < 0) continue;
        try { const dataUrl = await image(path.join(source.root,`${fileId}.png`)); if (dataUrl) return {id,dataUrl,source:'item'}; }
        catch(e) { if(e.code !== 'ENOENT') throw e; }
      }
      if(definition){const source=await load([definition.cloneFrom]);const icon=source.icons[0];return{...icon,id,dataUrl:icon.source==='category'?null:icon.dataUrl,source:icon.dataUrl&&icon.source!=='category'?'clone-source':'unavailable'};}
      const remote=await online?.get(id);if(remote)return remote;
      let category = categories.get(item.categoryId); const seen = new Set();
      while (category && !seen.has(category.Id)) {
        seen.add(category.Id);
        const name = /^\/files\/handbook\/([\w.-]+\.png)$/.exec(category.Icon || '')?.[1];
        if (name) try { const dataUrl = await image(path.join(catalog.installation.serverPath,'SPT_Data','images','handbook',name)); if (dataUrl) return {id,dataUrl,source:'category'}; } catch(e) { if(e.code !== 'ENOENT') throw e; }
        category = categories.get(category.ParentId);
      }
      return {id,dataUrl:null,source:'unavailable'};
    }));
    return {ok:true,icons};
  }
  return { load };
}
module.exports = { createItemIcons, itemIconHash, iconHashes };
