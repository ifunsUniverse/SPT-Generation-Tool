const LABELS = {
  assault: 'Scav', marksman: 'Sniper Scav', assaultgroup: 'Scav squad', cursedassault: 'Tagged Scav',
  usec: 'USEC PMC', bear: 'BEAR PMC', pmcbot: 'Raider', exusec: 'Rogue',
  pmcusec: 'USEC PMC · role', pmcbear: 'BEAR PMC · role',
  bossbully: 'Reshala', bosskilla: 'Killa', bosskillaagro: 'Killa · aggressive', bosstagilla: 'Tagilla',
  bossgluhar: 'Glukhar', bosskojaniy: 'Shturman', bosssanitar: 'Sanitar', bossknight: 'Knight',
  followerbigpipe: 'Big Pipe', followerbirdeye: 'Birdeye', bosszryachiy: 'Zryachiy',
  bossboar: 'Kaban', bosskolontay: 'Kollontay', bosspartisan: 'Partisan',
  sectantpriest: 'Cultist priest', sectantwarrior: 'Cultist warrior',
  gifters: 'Santa', arenafighter: 'Arena fighter', arenafighterevent: 'Arena fighter · event',
  followerbully: 'Reshala guard', followergluharassault: 'Glukhar assault guard',
  followergluharsecurity: 'Glukhar security guard', followergluharscout: 'Glukhar scout',
  followergluharsnipe: 'Glukhar sniper', followerkojaniy: 'Shturman guard',
  followersanitar: 'Sanitar guard', followerzryachiy: 'Zryachiy guard',
  followerboar: 'Kaban guard', followerboarclose1: 'Basmach', followerboarclose2: 'Gus',
  followerkolontayassault: 'Kollontay assault guard', followerkolontaysecurity: 'Kollontay security guard',
  infectedassault: 'Infected Scav', infectedpmc: 'Infected PMC', infectedcivil: 'Infected civilian',
  infectedlaborant: 'Infected scientist', infectedtagilla: 'Infected Tagilla',
  bossboarsniper: 'Kaban sniper', bosstagillaagro: 'Tagilla · aggressive',
  crazyassaultevent: 'Event Scav', gifter: 'Santa', peacemaker: 'Peacemaker',
  ravangezryachiyevent: 'Vengeful Zryachiy', sectantoni: 'Oni', sectantpredvestnik: 'Harbinger',
  sectantprizrak: 'Ghost', shooterbtr: 'BTR gunner', skier: 'Skier',
  spiritspring: 'Spring spirit', spiritwinter: 'Winter spirit', tagillahelperagro: 'Tagilla helper'
};
function category(id) {
  if (['usec', 'bear', 'pmcusec', 'pmcbear'].includes(id)) return 'PMCs';
  if (id.startsWith('infected')) return 'Infected';
  if (/event|arena|gifter|spirit|peace|shooter|skier|helper/.test(id)) return 'Special';
  if (id.startsWith('boss')) return 'Bosses';
  if (id.startsWith('follower')) return 'Guards';
  if (id.startsWith('sectant')) return 'Cultists';
  if (id === 'pmcbot') return 'Raiders';
  if (id === 'exusec') return 'Rogues';
  return 'Scavs';
}
function describeBot(id, bot, catalog) {
  const totals = (bot.health?.BodyParts ?? []).map(parts => Object.values(parts).reduce((sum, p) => sum + (p.max ?? 0), 0));
  const equipment = Object.entries(bot.inventory?.equipment ?? {}).flatMap(([slot, pool]) => {
    const itemId = Object.keys(pool).sort((a, b) => pool[b] - pool[a])[0];
    return itemId ? [{ slot, id: itemId, name: catalog.items.get(itemId)?.name || catalog.locale?.[`${itemId} Name`] || itemId }] : [];
  });
  return { id, name: LABELS[id] || id.replace(/([a-z])([A-Z])/g, '$1 $2'), category: category(id),
    bodyPartHealth:Object.fromEntries(['Head','Chest','Stomach','LeftArm','RightArm','LeftLeg','RightLeg'].map(name=>{const values=(bot.health?.BodyParts||[]).map(p=>p[name]).filter(Boolean);return[name,values.length?{min:Math.min(...values.map(p=>p.min)),max:Math.max(...values.map(p=>p.max))}:null];})),
    level: bot.experience?.level || null, health: totals.length ? { min: Math.min(...totals), max: Math.max(...totals) } : null,
    appearanceCount: Object.keys(bot.appearance?.body ?? {}).length, equipment };
}
module.exports = { describeBot };
