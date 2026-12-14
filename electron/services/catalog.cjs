const fs = require('node:fs/promises');
const path = require('node:path');
const { inspectInstallation } = require('./installation.cjs');
const { describeBot } = require('./bot-metadata.cjs');
const { clothingCatalog } = require('./clothing.cjs');
const caches = new Map();
const readJson = async file => JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, ''));

async function loadCatalog(directory, refresh = false) {
  const installation = await inspectInstallation(directory);
  if (!installation.valid) throw new Error(installation.message);
  const key = installation.serverPath;
  if (!refresh && caches.has(key)) return caches.get(key);
  const database = path.join(key, 'SPT_Data', 'database');
  let [templates, handbook, locale, quests, botFiles, traderFolders, locationFolders, globals] = await Promise.all([
    readJson(path.join(database, 'templates', 'items.json')),
    readJson(path.join(database, 'templates', 'handbook.json')),
    readJson(path.join(database, 'locales', 'global', 'en.json')),
    readJson(path.join(database, 'templates', 'quests.json')),
    fs.readdir(path.join(database, 'bots', 'types')),
    fs.readdir(path.join(database, 'traders'), { withFileTypes: true }),
    fs.readdir(path.join(database, 'locations'), { withFileTypes: true }),
    readJson(path.join(database, 'globals.json'))
  ]);
  const modContent=await require('./mod-content.cjs').snapshot(installation);
  if(modContent.data){templates=modContent.data.templates;handbook=modContent.data.handbook;locale=modContent.data.locale;globals={...globals,ItemPresets:modContent.data.itemPresets};}
  let nativePrices={};try{nativePrices=await readJson(path.join(database,'templates','prices.json'));}catch(e){if(e.code!=='ENOENT')throw e;}
  const handbookEntries = new Map(handbook.Items.map(i => [i.Id, i]));
  const classification=require('./item-categories.cjs').browserCategories(templates,handbook,locale);
  const factoryPresets=new Map(Object.values(globals.ItemPresets||{}).filter(p=>p._encyclopedia).map(p=>[p._encyclopedia,p]));
  const items = new Map(),browseItems=new Map();
  for (const [id, template] of Object.entries(templates)) {
    if (template._type !== 'Item' || !handbookEntries.has(id)) continue;
    const entry = handbookEntries.get(id);
    const browserItem = {
      id, name: locale[`${id} Name`] || template._name || id,
      shortName: locale[`${id} ShortName`] || template._props?.ShortName || template._name,
      description: locale[`${id} Description`] || '',
      categoryId: entry.ParentId, price: entry.Price || 1,
      keyType: require('./keys.cjs').keyType(id, templates),
      parentId: template._parent, properties: template._props,
      width: Math.max(1, Math.min(64, Number(template._props?.Width) || 1)),
      height: Math.max(1, Math.min(64, Number(template._props?.Height) || 1)),
      backgroundColor: template._props?.BackgroundColor || 'default',
      isWeapon: typeof template._props?.weapClass === 'string',
      cloneable: !template._props?.QuestItem&&!template._props?.Unlootable,
      browserCategories:classification.classify(template,entry.ParentId),
      canSellOnRagfair:template._props?.CanSellOnRagfair===true,
      referenceFleaPrice: modContent.data?.prices?.[id] || nativePrices[id] || null
    };
    const footprint=browserItem.isWeapon?require('./item-footprint.cjs').inventoryFootprint(template,templates,factoryPresets.get(id)):{width:browserItem.width,height:browserItem.height};
    browseItems.set(id,{...browserItem,templateWidth:browserItem.width,templateHeight:browserItem.height,...footprint});if(browserItem.cloneable)items.set(id,browserItem);
  }
  const bots = new Map();
  const equipment = new Map();
  await Promise.all(botFiles.filter(file => file.endsWith('.json')).map(async file => {
    const role = path.basename(file, '.json');
    const bot = await readJson(path.join(database, 'bots', 'types', file));
    bots.set(role, bot);
    for (const [slot, pool] of Object.entries(bot.inventory?.equipment ?? {})) {
      if (!equipment.has(slot)) equipment.set(slot, new Set());
      for (const id of Object.keys(pool)) if (items.has(id)) equipment.get(slot).add(id);
    }
  }));
  if(modContent.data?.bots)for(const [role,bot]of Object.entries(modContent.data.bots))bots.set(role,bot);
  for(const bot of bots.values())for(const [slot,pool]of Object.entries(bot.inventory?.equipment||{})){if(!equipment.has(slot))equipment.set(slot,new Set());for(const id of Object.keys(pool))if(items.has(id))equipment.get(slot).add(id);}
  const inherits=(id,ancestor)=>{const seen=new Set();while(id&&!seen.has(id)){if(id===ancestor)return true;seen.add(id);id=templates[id]?._parent;}return false;};
  for(const slot of templates['55d7217a4bdc2d86028b456d']?._props?.Slots||[]){if(!equipment.has(slot._name))equipment.set(slot._name,new Set());for(const id of items.keys())if((slot._props?.filters||[]).some(f=>(f.Filter||[]).some(a=>inherits(id,a))&&!(f.ExcludedFilter||[]).some(a=>inherits(id,a))))equipment.get(slot._name).add(id);}
  // An explicit empty override is valid for a native slot even if no stock bot fills it.
  const inventory=templates['55d7217a4bdc2d86028b456d'];
  for(const slot of inventory?._props?.Slots || [])if(!equipment.has(slot._name))equipment.set(slot._name,new Set());
  const traders = new Map();
  await Promise.all(traderFolders.filter(entry => entry.isDirectory()).map(async entry => {
    const file = path.join(database, 'traders', entry.name, 'base.json');
    try { const base = await readJson(file); traders.set(entry.name, base); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }));
  const locations = new Map();
  await Promise.all(locationFolders.filter(entry => entry.isDirectory()).map(async entry => {
    try {
      const base = await readJson(path.join(database, 'locations', entry.name, 'base.json'));
      if (base._Id && !['hideout', 'develop', 'privatearea'].includes(entry.name)) locations.set(entry.name.toLowerCase(), { id: entry.name.toLowerCase(), gameId: base.Id || entry.name, name: base.Name || entry.name });
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }));
  const categories = handbook.Categories.map(c => ({ id: c.Id, parentId:c.ParentId||null, name: locale[c.Id] || c.Id }));
  if(modContent.data?.traders)for(const trader of modContent.data.traders)if(trader._id)traders.set(trader._id,trader);
  const presetItems = new Set(Object.values(globals.ItemPresets ?? {}).map(p => p._encyclopedia).filter(Boolean));
  let customization = {};
  try { customization = await readJson(path.join(database,'templates','customization.json')); } catch(e) { if(e.code!=='ENOENT') throw e; }
  if(modContent.data?.customization)customization=modContent.data.customization;
  const clothing = clothingCatalog(customization, globals, locale);
  const catalog = { stimProfiles:globals.config?.Health?.Effects?.Stimulator?.Buffs||{}, modStatus:modContent.status, installation, items, browseItems, browserCategories:classification.groups, templates, handbookEntries, categories, bots, equipment, traders, quests, locations, locale, presetItems, itemPresets: globals.ItemPresets || {}, customization, clothing };
  require('./armor-info.cjs').armorInfo(catalog);
  caches.set(key, catalog);
  return catalog;
}

function publicCatalog(catalog) {
  return {
    modStatus:catalog.modStatus,
    inventory: require('./containers.cjs').containerCatalog(catalog),
    installation: catalog.installation,
    items: [...catalog.items.values()].map(({ properties, ...item }) => item).sort((a, b) => a.name.localeCompare(b.name)),
    browseItems:[...catalog.browseItems.values()].map(({properties,...item})=>item).sort((a,b)=>a.name.localeCompare(b.name)),
    browserCategories:catalog.browserCategories,
    categories: catalog.categories,
    clothing: catalog.clothing,
    bots: [...catalog.bots].map(([id, bot]) => describeBot(id, bot, catalog)).sort((a, b) => a.name.localeCompare(b.name)),
    equipment: Object.fromEntries([...catalog.equipment].map(([slot, ids]) => [slot, [...ids]])),
    traders: [...catalog.traders].map(([id, t]) => ({ id, name: t.nickname || t.name || id,loyaltyLevels:t.loyaltyLevels?.length||1, loyaltyTiers:(t.loyaltyLevels||[]).map((tier,index)=>({level:index+1,minLevel:tier.minLevel??0,minSalesSum:tier.minSalesSum??0,minStanding:tier.minStanding??0,buyPriceCoef:tier.buy_price_coef??40,insurancePriceCoef:tier.insurance_price_coef??10})) })),
    quests: Object.values(catalog.quests).map(q => ({ id: q._id, name: catalog.locale?.[q.name] || q.QuestName || q._id })),
    locations: [...catalog.locations.values()]
  };
}

function itemDetails(catalog, id) {
  const item = catalog.items.get(id);
  if (!item) throw new Error('Choose a playable item from the handbook.');
  const properties = Object.fromEntries(Object.entries(item.properties).filter(([key, value]) =>
    ['number', 'boolean', 'string'].includes(typeof value) && !['Name', 'ShortName', 'Description', 'QuestItem', 'Unlootable'].includes(key)));
  return { ...item, properties, stimProfile:require('./item-stim.cjs').describeStim(item,catalog), armorCoverage:[...(item.properties.armorColliders||[]),...(item.properties.armorPlateColliders||[])].filter(x=>typeof x==='string'), containerGrids:(item.properties.Grids || []).map(g=>({name:g._name,width:g._props.cellsH,height:g._props.cellsV})), assetImportSupported: require('./bundle-imports.cjs').supportsItemAsset(catalog,id), recolorSupported: require('./bundle-imports.cjs').supportsItemRecolor(catalog,id), editableProperties: require('./item-properties.cjs').editableProperties(item,catalog) };
}

module.exports = { loadCatalog, publicCatalog, itemDetails, readJson };
