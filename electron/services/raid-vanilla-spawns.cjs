const fs = require('node:fs/promises');
const path = require('node:path');

const list = value => Array.isArray(value) ? value : [];
const position = p => p && [p.x, p.y, p.z].every(Number.isFinite) ? [p.x, p.y, p.z] : null;
const safeId = /^[a-z0-9_]+$/i;
function buildVanillaSpawns(mapId, loot, base) {
  const points = [];
  for (const [source, records] of [['roll', loot?.spawnpoints], ['forced', loot?.spawnpointsForced]]) {
    list(records).forEach((record, index) => {
      const t = record?.template;
      if (!t || t.IsContainer) return;
      const probability = typeof record.probability === 'number' && Number.isFinite(record.probability) ? record.probability : -1;
      const weights = new Map(list(record.itemDistribution).filter(i => i?.composedKey?.key && i.relativeProbability > 0)
        .map(i => [i.composedKey.key, i.relativeProbability]));
      const candidates = new Map();
      for (const item of list(t.Items)) {
        if (!item || item.parentId || typeof item._tpl !== 'string') continue;
        if (weights.size && !weights.has(item.composedKey)) continue;
        const weight = weights.get(item.composedKey) || 0;
        candidates.set(item._tpl, (candidates.get(item._tpl) || 0) + weight);
      }
      const pool = [...candidates].sort((a, b) => b[1] - a[1]).map(([id, weight]) => ({id, weight}));
      const sourceId = t.Id || record.locationId || '';
      const root = position(t.Position);
      const placed = new Set();
      const add = (p, group, suffix, displayWeight = 0) => {
        if (!p || placed.has(p.join(','))) return;
        placed.add(p.join(','));
        points.push({id: 'loot:' + source + ':' + index + ':' + suffix, sourceId, kind:'loot', position:p,
          source, group, groupWeight: displayWeight, probability, pool});
      };
      for (const [idx, g] of list(t.GroupPositions).entries())
        add(position(g?.Position), g?.Name || 'Group position ' + (idx + 1), idx, Number.isFinite(g?.Weight) ? g.Weight : 0);
      add(root, t.IsGroupPosition ? 'Group origin' : '', 'root');
    });
  }
  list(base?.SpawnPointParams).forEach((s, index) => {
    const p=position(s?.Position);
    if (!p) return;
    const categories=list(s.Categories), sides=list(s.Sides);
    const kinds = [];
    if (categories.includes('Bot') || categories.includes('Boss')) kinds.push('ai');
    if (categories.includes('BotPmc')) kinds.push('aipmc');
    if (categories.includes('Player') && (sides.includes('Pmc') || sides.includes('All'))) kinds.push('pmc');
    for (const kind of kinds) points.push({id:kind+':'+index, sourceId:s.Id||'', kind, position:p,
      yaw:Number.isFinite(s.Rotation)?s.Rotation:0, zone:s.BotZoneName||'', infiltration:s.Infiltration||'', categories:categories.join(', '), sides:sides.join(', ')});
  });
  return {schema:1, mapId, hasLoot:loot!=null, hasCharacters:base!=null, points};
}
async function readVanillaSpawns(serverPath, mapId) {
  if (typeof mapId !== 'string' || !safeId.test(mapId)) throw new Error('Invalid vanilla spawn map ID.');
  const root=path.join(serverPath,'SPT_Data','database','locations',mapId);
  async function read(name) {
    try { return JSON.parse((await fs.readFile(path.join(root,name),'utf8')).replace(/^\uFEFF/,'')); }
    catch(error) { if (error.code === 'ENOENT') return null; throw error; }
  }
  const [loot, base]=await Promise.all([read('looseLoot.json'),read('base.json')]);
  return buildVanillaSpawns(mapId,loot,base);
}
module.exports={buildVanillaSpawns,readVanillaSpawns};
