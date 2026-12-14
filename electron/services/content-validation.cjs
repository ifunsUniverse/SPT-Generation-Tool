const { randomBytes } = require('node:crypto');
const { validateAppearance } = require('./clothing.cjs');
const { validateWeaponBuilds } = require('./weapons.cjs');
const { validateContents } = require('./containers.cjs');
const KINDS = ['items', 'bots', 'traders', 'quests', 'encounters'];
const ID = /^[a-f0-9]{24}$/;
const CURRENCIES = { RUB: '5449016a4bdc2d6f028b456f', USD: '5696686a4bdc2da3298b456a', EUR: '569668774bdc2da2298b4568' };
const newId = () => randomBytes(12).toString('hex');
const emptyDocument = () => ({ schemaVersion: 1, revision: 0, updatedAt: null, items: [], bots: [], traders: [], quests: [], encounters: [] });
const fail = message => { throw new Error(message); };
const text = (value, label, max = 200, required = true) => {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) fail(`${label} must be ${required ? 'non-empty text' : 'text'} of at most ${max} characters.`);
};
const number = (value, label, min, max, integer = false) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) fail(`${label} must be ${integer ? 'a whole number' : 'a number'} between ${min} and ${max}.`);
};

function validateDocument(doc, catalog, { deferLootPools = false } = {}) {
  if (!doc || doc.schemaVersion !== 1 || !Number.isSafeInteger(doc.revision) || doc.revision < 0) fail('This generation file has an unsupported format or revision.');
  doc.encounters ??= [];
  for (const kind of KINDS) if (!Array.isArray(doc[kind]) || doc[kind].length > (kind === 'encounters' ? 8 : 5000)) fail(`Invalid ${kind} collection.`);
  const ids = new Set();
  for (const kind of KINDS) for (const d of doc[kind]) {
    if (!d || !ID.test(d.id) || ids.has(d.id)) fail(`Every generation must have a unique 24-character ID (${d?.id || 'missing'}).`);
    if (catalog.templates[d.id] || catalog.traders.has(d.id) || catalog.quests[d.id]) fail(`ID ${d.id} belongs to existing SPT content. Existing content cannot be overwritten.`);
    ids.add(d.id); text(d.name, 'Name'); text(d.description, 'Description', 20000, false);
    if (!Number.isSafeInteger(d.revision) || d.revision < 1) fail('Invalid definition revision.');
  }
  require('./squad-settings.cjs').inheritSquadSettings(doc);
  const customItems = new Map(doc.items.map(d => [d.id, d]));
  const item = id => catalog.items.has(id) || customItems.has(id);
  const source = id => catalog.items.get(customItems.get(id)?.cloneFrom || id);
  const effectiveProperties = id => ({ ...source(id)?.properties, ...customItems.get(id)?.overrides });
  const assembled = id => {
    const base = source(id);
    if (base?.properties?.Slots?.some(s => s._required) && !catalog.presetItems.has(base.id)) fail(`'${base.name}' requires attachments but has no default assembled preset. Choose an item with a default preset for offers and rewards.`);
  };
  const trader = id => catalog.traders.has(id) || doc.traders.some(t => t.id === id);
  const quest = id => !!catalog.quests[id] || doc.quests.some(q => q.id === id);
  const rowIds = new Set(ids);
  const checkRowId = id => { if (!ID.test(id) || rowIds.has(id) || catalog.templates[id] || catalog.quests[id] || catalog.traders.has(id)) fail('Offer, objective, and reward IDs must be unique.'); rowIds.add(id); };
  for (const d of doc.items) {
    if(d.storyWorkspace!==undefined&&d.storyWorkspace!==true)fail("Invalid story item ownership.");
    const base = catalog.items.get(d.cloneFrom);
    require('./item-stim.cjs').validateRepair(base,catalog,d.limbRepair);
 require('./item-stim.cjs').validateNightVision(base,catalog,d.nightVision);
    if(d.stimEffects!=null)require('./item-stim.cjs').validateStim(base,catalog,d.stimEffects);
    if (!base) fail(`Item '${d.name}' must clone a playable handbook item from this installation.`);
    if(d.canUnlockAllDoors!==undefined && typeof d.canUnlockAllDoors!=='boolean') fail('Can Unlock all Doors must be on or off.');
    if(d.canUnlockAllDoors && !require('./keys.cjs').keyType(d.cloneFrom,catalog.templates)) fail('Only mechanical keys and keycards can unlock all doors.');
    if(d.asset!==undefined&&d.asset!==null){require('./bundle-imports.cjs').validateAsset(d.asset);require('./bundle-imports.cjs').validateRecolorAsset(catalog,d.cloneFrom,d.asset);}
    require('./containers.cjs').validateGridSizes(d,base.properties);
    require('./item-economy.cjs').validateEconomy(d,catalog,doc,checkRowId);
    if(d.economy?.traderEnabled&&d.economy.offers.length)assembled(d.id);
    text(d.shortName, 'Short name', 100); number(d.price, 'Handbook price', 1, 1e10);
    if (!d.overrides || typeof d.overrides !== 'object' || Array.isArray(d.overrides)) fail('Item properties must be a JSON object.');
    for (const [key, value] of Object.entries(d.overrides)) {
      const original = base.properties[key];
      if (!Object.hasOwn(base.properties, key) || !['string', 'boolean', 'number'].includes(typeof original) || typeof original !== typeof value || ['Name','ShortName','Description','QuestItem','Unlootable','StimulatorBuffs','__proto__','constructor','prototype'].includes(key)) fail(`Property '${key}' cannot be overridden. Use an existing scalar property of the source item.`);
      if (typeof value === 'number' && (!Number.isFinite(value) || Math.abs(value) > 1e10)) fail(`Property '${key}' must be a finite number.`);
      if (typeof value === 'string' && value.length > 20000) fail(`Property '${key}' is too long.`);
      if(key==='armorClass'&&value!==original&&(!Number.isInteger(Number(value))||Number(value)<1||Number(value)>6))fail('Armor class must be 1 through 6.');
      if (['Width','Height','StackMaxSize'].includes(key)) number(value, key, 1, key === 'StackMaxSize' ? 1e9 : 64, true);
      if (['Weight','Durability','MaxDurability'].includes(key)) number(value, key, 0, 1e6);
    }
  }
  require('./loot-distribution.cjs').validateLoot(doc,catalog,{ deferLootPools });
  for (const d of doc.bots) {
    if(d.storyWorkspace!==undefined&&d.storyWorkspace!==true)fail("Invalid story NPC ownership.");
    if(d.storyWorkspace&&d.chance!==0)fail("Story NPCs cannot replace random raid bots.");
    if(d.storyWorkspace&&d.leaderId&&!doc.bots.some(b=>b.id===d.leaderId&&b.storyWorkspace))fail("Story followers require a story squad leader.");
    if(d.leaderId){const leader=doc.bots.find(b=>b.id===d.leaderId);if(!leader||leader.leaderId||leader.id===d.id)fail('Followers need an existing leader preset.');if(d.baseRole===leader.baseRole)fail('The leader?s base NPC cannot also be its follower.');if(doc.bots.filter(b=>b.leaderId===leader.id).length>8)fail('A leader can have up to eight followers.');}
    if(d.health!==undefined){if(!d.health||typeof d.health!=='object'||Array.isArray(d.health))fail('Invalid body-part health.');for(const [part,value]of Object.entries(d.health)){if(!['Head','Chest','Stomach','LeftArm','RightArm','LeftLeg','RightLeg'].includes(part))fail('Unknown health body part.');number(value,part+' health',1,10000,true);}}
    if(d.behavior!==undefined&&d.behavior!==null){const b=d.behavior;if(!b||typeof b!=='object'||Array.isArray(b))fail('Invalid behavior settings.');for(const key of ['enabled','guardEnabled','forgivenessEnabled','aimWarning','voiceWarning'])if(typeof b[key]!=='boolean')fail('Invalid behavior option: '+key);if(b.offerMeds!==undefined&&typeof b.offerMeds!=='boolean')fail('Offer meds must be on or off.');number(b.friendlyChance,'Friendly chance',0,100);number(b.warningDistance,'Warning distance',.1,200);number(b.attackDistance,'Attack distance',0,b.warningDistance);if(b.attackDistance>=b.warningDistance)fail('Attack distance must be smaller than warning distance.');number(b.forgivenessSeconds,'Forgiveness time',1,3600);if(!['inherit','hostileOtherGroups'].includes(b.aiRelationships))fail('Choose a supported AI relationship.');}
    if(d.voice&&!catalog.customization?.[d.voice] || d.voice&&catalog.customization[d.voice]._parent!=='5fc100cf95572123ae738483')fail('Choose an installed NPC voice.');
    validateAppearance(d.appearance, catalog.customization || {});
    validateWeaponBuilds(d.weaponBuilds,catalog);
    validateContents(d.inventoryContents,catalog,doc.items);
    for(const [slot,content]of Object.entries(d.inventoryContents || {}))if(d.equipment?.[slot] && (d.equipment[slot].length!==1||d.equipment[slot][0]!==content.containerId))fail('Container contents need a fixed matching container.');
    for(const slot of Object.keys(d.weaponBuilds || {}))if(d.equipment?.[slot])fail('Use either an equipment pool or a gun build for each weapon slot.');
    if (d.faction !== undefined) text(d.faction, 'Faction label', 100, false);
    if (!catalog.bots.has(d.baseRole)) fail(`Bot '${d.name}' has an unknown base role.`);
    number(d.chance, 'Replacement chance', 0, 100); number(d.levelMin, 'Minimum level', 1, 79, true); number(d.levelMax, 'Maximum level', d.levelMin, 79, true); number(d.healthMultiplier, 'Health multiplier', .1, 20);
    if (!Array.isArray(d.names) || d.names.length > 100) fail('Bot names must be a list of up to 100 names.');
    d.names.forEach(n => text(n, 'Bot nickname', 50));
    if (!Array.isArray(d.locations) || d.locations.some(l => !catalog.locations.has(l))) fail('Choose valid bot locations.');
    if (!d.equipment || Array.isArray(d.equipment) || typeof d.equipment !== 'object') fail('Equipment must be an object keyed by equipment slot.');
    for (const [slot, pool] of Object.entries(d.equipment)) {
      if (!catalog.equipment.has(slot) || !Array.isArray(pool) || pool.length > 100) fail(`Invalid equipment pool for ${slot}.`);
      for (const id of pool) if (!item(id) || !catalog.equipment.get(slot).has(source(id)?.id)) fail(`Item ${id} is not valid equipment for ${slot}.`);
    }
  }
  for (const role of new Set(doc.bots.map(b => b.baseRole))) {
    for (const location of ['', ...catalog.locations.keys()]) {
      const sum = doc.bots.filter(b => !b.leaderId && b.baseRole === role && (!b.locations.length || b.locations.includes(location))).reduce((n, b) => n + b.chance, 0);
      if (sum > 100 + 1e-7) fail(`Bot chances for ${role}${location ? ` on ${location}` : ''} exceed 100%.`);
    }
  }
  for (const d of doc.traders) {
    if (!catalog.traders.has(d.cloneFrom)) fail(`Trader '${d.name}' has an unknown base trader.`);
    if (d.enabled !== undefined && typeof d.enabled !== 'boolean') fail('Trader availability must be on or off.');
    if (d.portrait !== undefined) {
      const format = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/;
      const match = typeof d.portrait === 'string' && d.portrait.length <= 180000 && format.exec(d.portrait);
      const jpeg = match ? Buffer.from(match[1], 'base64') : null;
      if (!jpeg || jpeg.length < 6 || jpeg.toString('base64') !== match[1] || jpeg[0] !== 255 || jpeg[1] !== 216 || jpeg[2] !== 255 || jpeg.at(-2) !== 255 || jpeg.at(-1) !== 217) fail('Trader portrait must be a valid workspace JPEG. Re-select the image in Trader setup.');
    }
    text(d.nickname, 'Trader nickname', 100); text(d.location, 'Trader location', 200);
    if (!Object.hasOwn(CURRENCIES, d.currency)) fail('Choose RUB, USD, or EUR.');
    number(d.refreshSeconds, 'Restock interval', 60, 86400, true);
    const tierCount = Math.min(4, catalog.traders.get(d.cloneFrom).loyaltyLevels?.length || 1);
    if (d.loyaltyOverrides !== undefined) {
      if (!d.loyaltyOverrides || typeof d.loyaltyOverrides !== 'object' || Array.isArray(d.loyaltyOverrides)) fail('Loyalty overrides must be keyed by level.');
      for (const [key, tier] of Object.entries(d.loyaltyOverrides)) {
        if (!/^[1-4]$/.test(key) || Number(key) > tierCount || !tier || typeof tier !== 'object' || Array.isArray(tier)) fail('Loyalty override must target a level supported by the base trader.');
        if (Object.keys(tier).sort().join(',') !== 'buyPriceCoef,insurancePriceCoef,minLevel,minSalesSum,minStanding') fail('Complete all five loyalty settings.');
        number(tier.minLevel, 'Minimum player level', 0, 79, true);
        number(tier.minSalesSum, 'Required trade volume', 0, 1e10, true);
        number(tier.minStanding, 'Minimum standing', -100, 100);
        number(tier.buyPriceCoef, 'Buyback discount', 0, 100, true);
        number(tier.insurancePriceCoef, 'Insurance coefficient', 0, 100, true);
      }
    }
    if (!Array.isArray(d.offers) || d.offers.length > 1000) fail('A trader may have up to 1000 offers.');
    for (const offer of d.offers) {
      checkRowId(offer.id);
      if (!item(offer.itemId)) fail(`Trader offer ${offer.id} references an unavailable handbook item.`);
      assembled(offer.itemId);
      number(offer.price, 'Offer price', 1, 1e10); number(offer.stock, 'Stock', 1, 1e6, true); number(offer.loyaltyLevel, 'Loyalty level', 1, Math.min(4, catalog.traders.get(d.cloneFrom).loyaltyLevels?.length || 1), true);
      if (offer.questId && (!quest(offer.questId) || doc.quests.find(q => q.id === offer.questId)?.traderId !== d.id)) fail('Quest-locked offers must use a generated quest belonging to this trader.');
    }
  }
  for (const d of doc.quests) {
    if (!trader(d.traderId)) fail(`Quest '${d.name}' references an unavailable trader.`);
    number(d.minLevel, 'Quest minimum level', 1, 79, true);
    if (d.previousQuestId && (!quest(d.previousQuestId) || d.previousQuestId === d.id)) fail('Choose a valid previous quest.');
    let current = d; const seen = new Set([d.id]);
    while (current.previousQuestId) {
      if (seen.has(current.previousQuestId)) fail('Quest prerequisites cannot form a cycle.');
      seen.add(current.previousQuestId); current = doc.quests.find(q => q.id === current.previousQuestId); if (!current) break;
    }
    if(d.traderGenStory!=null){
      const story=d.traderGenStory;
      if(!Array.isArray(d.traderGenZones)||story.id!==d.id||story.traderId!==d.traderId||(story.requirements?.playerLevel??1)!==d.minLevel||(story.requirements?.previousQuest||'')!==(d.previousQuestId||''))fail('Advanced quest identity or prerequisite mismatch.');
      const issues=require('./quest-story-rules.cjs').storyIssues(story,d.traderGenZones,catalog,doc);
      if(issues.length)fail(issues.join(' '));
      continue;
    }
    if (!Array.isArray(d.objectives) || !d.objectives.length || d.objectives.length > 50) fail('Add between 1 and 50 quest objectives.');
    for (const o of d.objectives) {
      checkRowId(o.id); number(o.count, 'Objective count', 1, 10000, true);
      if (!['handover','kill','survive','visit'].includes(o.type)) fail('Unknown quest objective type.');
      if (o.type === 'visit' && (o.count !== 1 || !/^sptgen_[a-f0-9]{32}$/.test(o.zoneId || '') ||
          typeof o.zoneName !== 'string' || !o.zoneName.trim() || o.zoneName.length > 100 || o.location))
        fail('A visit objective requires one saved WTT quest zone.');
      if (o.type === 'handover' && (!item(o.itemId) || typeof o.foundInRaid !== 'boolean')) fail('Handover objectives require a playable item and a found-in-raid setting.');
      if (o.type === 'kill' && !['Savage','AnyPmc','Any'].includes(o.target)) fail('Choose Scavs, PMCs, or any enemy for kill objectives.');
      if (o.location && ![...catalog.locations.values()].some(m => m.gameId === o.location)) fail('Choose a valid objective location.');
    }
    number(d.rewardXp, 'XP reward', 0, 1e7, true); number(d.rewardRoubles, 'Rouble reward', 0, 1e9, true); number(d.rewardStanding, 'Standing reward', 0, 10);
    if (!Array.isArray(d.rewardItems) || d.rewardItems.length > 50) fail('A quest may have up to 50 item rewards.');
    for (const r of d.rewardItems) { checkRowId(r.id); if (!item(r.itemId)) fail('Quest rewards must use playable items.'); assembled(r.itemId); number(r.count, 'Reward count', 1, Math.min(1000000, effectiveProperties(r.itemId).StackMaxSize || 1), true); }
  }
  const discoveryItems = new Set();
  for (const d of doc.encounters) {
    if (discoveryItems.has(d.triggerItemId)) fail('A custom item may start only one story encounter.');
    discoveryItems.add(d.triggerItemId);
    const trigger = customItems.get(d.triggerItemId);
    if (!trigger?.lootDistribution?.enabled || (trigger.lootDistribution.mode==='independent' ? trigger.lootDistribution.defaultWeight <= 0 : trigger.lootDistribution.chancePercent <= 0)) fail(`Encounter '${d.name}' needs a saved custom item with random loot distribution enabled.`);
    if (d.requiredExtracts !== 3 || !Array.isArray(d.stages) || d.stages.length !== 3) fail('Story encounters currently require three extraction stages.');
    for (const stage of d.stages) {
      if (!doc.bots.some(bot => bot.id === stage.botId && !bot.leaderId)) fail('Each encounter stage needs a saved squad leader NPC preset.');
      number(stage.count, 'Hunter count', 1, 8, true);
    }
  }
  return doc;
}

function createDraft(kind, catalog) {
  if (!KINDS.includes(kind)) fail('Unknown content type.');
  const base = { id: newId(), name: '', description: '', revision: 0 };
  const baseTrader = catalog.traders.has('54cb50c76803fa8b248b4571') ? '54cb50c76803fa8b248b4571' : [...catalog.traders.keys()][0];
  if (kind === 'items') return { ...base, cloneFrom: '', shortName: '', price: 1000, overrides: {} };
  if (kind === 'bots') return { ...base, baseRole: catalog.bots.has('assault') ? 'assault' : [...catalog.bots.keys()][0], chance: 10, levelMin: 10, levelMax: 20, healthMultiplier: 1, names: [], locations: [], equipment: {} };
  if (kind === 'traders') return { ...base, cloneFrom: baseTrader, enabled: true, nickname: '', location: 'Tarkov', currency: 'RUB', refreshSeconds: 3600, offers: [] };
  if (kind === 'encounters') return { ...base, triggerItemId: '', requiredExtracts: 3, stages: Array.from({ length: 3 }, () => ({ botId: '', count: 1 })) };
  return { ...base, traderId: baseTrader, minLevel: 1, previousQuestId: '', objectives: [], rewardXp: 1000, rewardRoubles: 10000, rewardStanding: .01, rewardItems: [] };
}

module.exports = { KINDS, ID, CURRENCIES, newId, emptyDocument, validateDocument, createDraft };
