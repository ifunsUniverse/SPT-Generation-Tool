const fs = require('node:fs/promises');
const path = require('node:path');
const { ID, newId, createDraft, validateDocument, KINDS } = require('./content-validation.cjs');

const MAX_JSON = 2 * 1024 * 1024;
const MAX_PORTRAIT = 8 * 1024 * 1024;
const idText = value => typeof value === 'string' && ID.test(value);
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const int = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max;
const short = (s, max) => typeof s === 'string' && !s.includes('\u0000') ? s.trim().slice(0, max) : '';
function inside(root, target) {
  const relative = path.relative(root, target);
  return relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

async function packBytes(root, relative, limit, optional = false) {
  const file = path.resolve(root, relative);
  if (!inside(root, file)) throw new Error('A TraderGen file points outside the selected pack.');
  try {
    const resolved = await fs.realpath(file);
    if (!inside(root, resolved)) throw new Error('A linked file points outside the selected TraderGen pack.');
    const info = await fs.lstat(resolved);
    if (!info.isFile() || info.size > limit) throw new Error(path.basename(file) + ' is not a supported file or is too large.');
    const fd = await fs.open(resolved, 'r');
    try {
      const data = Buffer.allocUnsafe(info.size + 1);
      const {bytesRead} = await fd.read(data, 0, data.length, 0);
      if (bytesRead !== info.size) throw new Error(path.basename(file) + ' changed while being read. Try again.');
      return data.subarray(0, bytesRead);
    } finally { await fd.close(); }
  } catch (error) { if (optional && error.code === 'ENOENT') return null; throw error; }
}
async function packJson(root, file, optional, max = MAX_JSON) {
  const raw = await packBytes(root, file, max, optional);
  if (!raw) return null;
  try { return JSON.parse(raw.toString('utf8').replace(/^\uFEFF/, '')); }
  catch { throw new Error(file + ' is not valid JSON.'); }
}
async function traderGenHasId(modsPath, id) {
  // A TraderGen pack and a Generation Tool definition cannot register the same trader.
  const directory = path.join(modsPath, 'TraderGen', 'traders');
  let entries;
  try { entries = await fs.readdir(directory, {withFileTypes:true}); }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const trader = await packJson(path.join(directory, entry.name), 'trader.json', true).catch(error => {
      if (/valid JSON/.test(error.message)) return null;
      throw error;
    });
    if (trader?.id === id) return true;
  }
  return false;
}

async function inspectTraderGenPack(directory, {catalog, document, encodePortrait}) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory)) throw new Error('Choose a local TraderGen trader folder.');
  const root = await fs.realpath(directory);
  const raw = await packJson(root, 'trader.json', true);
  if (!record(raw) || !idText(raw.id)) throw new Error('Choose the specific TraderGen pack folder containing trader.json.');
  if (await traderGenHasId(catalog.installation.modsPath, raw.id)) {
    throw new Error('This trader ID is already installed through TraderGen in the connected SPT copy. Connect a different destination; the original pack has not been changed.');
  }
  if (KINDS.some(kind => document[kind]?.some(row => row.id === raw.id)) || catalog.traders.has(raw.id) || catalog.templates[raw.id] || catalog.quests[raw.id]) {
    throw new Error('This trader ID already exists in the connected SPT copy. Nothing was overwritten.');
  }
  const definition = createDraft('traders', catalog);
  const name = short(raw.fullName, 200) || short([raw.firstName, raw.lastName].filter(v => typeof v === 'string').join(' '), 200) || short(raw.nickname,100);
  if (!name) throw new Error('The source trader is missing a name.');
  Object.assign(definition, {
    id: raw.id, name, description: short(raw.description,20000), nickname: short(raw.nickname,100) || name.slice(0,100),
    location: short(raw.location,200) || 'Tarkov', enabled: raw.enabled !== false
  });
  const warnings = ['TraderGen-specific settings such as trader balances, buyer categories, Ragfair, insurance and repair do not carry over. The new trader uses its selected base trader defaults for those settings.'];
  if (['RUB','USD','EUR'].includes(raw.currency)) definition.currency = raw.currency;
  else if (raw.currency) warnings.push('The source currency is not supported. Check the draft currency.');
  if (int(raw.refreshTimeMin,60,86400)) definition.refreshSeconds = raw.refreshTimeMin;
  if (raw.refreshTimeMax !== undefined && raw.refreshTimeMax !== definition.refreshSeconds) warnings.push('The editor uses one fixed restock interval instead of a range.');

  const levels = Array.isArray(raw.loyaltyLevels) ? raw.loyaltyLevels : [];
  const offers = Array.isArray(raw.assort) ? raw.assort : [];
  if (offers.length > 1000) throw new Error('This pack has more than 1,000 offers. Split it before importing.');
  const need = Math.min(4, Math.max(1,...levels.map((x,i)=>x?.level || i+1),...offers.map(x=>int(x?.loyaltyLevel,1,4)?x.loyaltyLevel:1)));
  const count = id => Math.min(4, catalog.traders.get(id)?.loyaltyLevels?.length || 1);
  if (count(definition.cloneFrom) < need) definition.cloneFrom = [...catalog.traders.keys()].find(id => count(id)>=need) || definition.cloneFrom;
  definition.loyaltyOverrides = {};
  for (const [i, tier] of levels.entries()) {
    const level = tier?.level ?? i+1;
    if (!record(tier) || !int(level,1,count(definition.cloneFrom)) || !int(tier.minLevel,0,79) ||
        !int(tier.minSalesSum,0,1e10) || !Number.isFinite(tier.minStanding) || Math.abs(tier.minStanding)>100 ||
        !int(tier.buyPriceCoef,0,100) || !int(tier.insurancePriceCoef,0,100) || Object.hasOwn(definition.loyaltyOverrides,level)) {
      warnings.push('Loyalty tier ' + String(level) + ' uses base defaults because its source settings do not fit the editor.'); continue;
    }
    definition.loyaltyOverrides[level] = Object.fromEntries(['minLevel','minSalesSum','minStanding','buyPriceCoef','insurancePriceCoef'].map(key=>[key,tier[key]]));
  }
  const skipped = [];
  let unlimited = 0;
  for (const [index, offer] of offers.entries()) {
    const item = catalog.items.get(offer?.itemTpl) || catalog.items.get(document.items.find(item=>item.id===offer?.itemTpl)?.cloneFrom);
    const template = idText(offer?.itemTpl) ? catalog.templates[offer.itemTpl] : null;
    const baseName = item?.name || (template && (catalog.locale?.[offer.itemTpl + ' Name'] || template._props?.Name || template._name)) || short(offer?.itemTpl,40) || 'Unknown item';
    const extra = Object.keys(offer || {}).filter(k=>!['itemTpl','loyaltyLevel','unlimitedStock','price','stock','stockCount','currency'].includes(k) && offer[k] != null && offer[k] !== false && offer[k] !== '' && !(Array.isArray(offer[k]) && !offer[k].length));
    let reason = '';
    if (!record(offer) || !idText(offer.itemTpl) || !item) reason = template ? 'Item is not in the destination playable handbook' : 'Item not available in the destination';
    else if (item.properties?.Slots?.some(slot=>slot._required) && !catalog.presetItems.has(item.id)) reason = 'No default assembled preset in the destination';
    else if (extra.length) reason = 'Unsupported offer fields: ' + extra.join(', ');
    else if (offer.currency && offer.currency !== definition.currency) reason = 'Different offer currency';
    else if (!int(offer.price,1,1e10) || !int(offer.loyaltyLevel,1,count(definition.cloneFrom))) reason = 'Unsupported price or loyalty tier';
    else if (offer.unlimitedStock !== true && !int(offer.stockCount ?? offer.stock,1,1e6)) reason = 'Missing or unsupported stock';
    if (reason) { skipped.push({row:index+1,name:baseName,reason}); continue; }
    if (offer.unlimitedStock === true) unlimited++;
    definition.offers.push({ id:newId(), itemId:offer.itemTpl, price:offer.price, loyaltyLevel:offer.loyaltyLevel, stock:offer.unlimitedStock === true ? 1000000 : offer.stockCount ?? offer.stock, questId:'' });
  }
  if (unlimited) warnings.push(unlimited + ' unlimited-stock offers use a finite stock of 1,000,000 per restock, the editor’s current maximum.');

  const questData = await packJson(root,'quests.json',true);
  const quests = Array.isArray(questData?.storyQuests) ? questData.storyQuests.map(quest=>short(quest?.name,200)||'Unnamed quest') : [];
  const hasOtherQuestData = !!questData && (!record(questData) || Object.keys(questData).some(k=>k!=='storyQuests' && (Array.isArray(questData[k]) ? questData[k].length : Object.keys(questData[k] || {}).length)));
  if (quests.length || hasOtherQuestData) warnings.push('Story quests and zone rules are not published with the trader. After saving, use Import TraderGen quests in its Quests tab to review the source quests.');
  let portraitImported = false;
  if (raw.avatar && encodePortrait) {
    try {
      if (typeof raw.avatar !== 'string' || !/^assets[\\/][^\\/]+\.(jpe?g|png|webp)$/i.test(raw.avatar)) throw new Error('Unsupported portrait path.');
      const bytes = await packBytes(root,raw.avatar.replace(/\\/g,'/'),MAX_PORTRAIT);
      const portrait = await encodePortrait(bytes);
      if (!portrait) throw new Error('Could not read the portrait.');
      definition.portrait = portrait; portraitImported = true;
    } catch { warnings.push('The original portrait could not be loaded. You can add it in Trader setup.'); }
  }
  const candidate = structuredClone(document);
  candidate.traders.push({...definition,revision:1});
  validateDocument(candidate,catalog,{deferLootPools:true});
  return {ok:true,definition,report:{offers:definition.offers.length,totalOffers:offers.length,tiers:Object.keys(definition.loyaltyOverrides).length,portraitImported,warnings,skipped,quests}};
}

module.exports = { inspectTraderGenPack, traderGenHasId, packJson };
