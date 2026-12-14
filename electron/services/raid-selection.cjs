// Editor-only resolution. The server runtime can use these same probability rules later.
function seededRandom(seed) {
  let state = (Number(seed) >>> 0) || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function pickWeighted(entries, random) {
  if (entries.some(entry => !Number.isFinite(entry.weight) || entry.weight < 0)) throw new Error('Weights must be zero or positive finite numbers.');
  const eligible = entries.filter(entry => entry.enabled !== false && Number.isFinite(entry.weight) && entry.weight > 0);
  const total = eligible.reduce((sum, entry) => sum + entry.weight, 0);
  if (!total) return null;
  let threshold = random() * total;
  for (const entry of eligible) {
    threshold -= entry.weight;
    if (threshold < 0) return entry;
  }
  return eligible.at(-1);
}

function resolvePoint(point, random) {
  if (!point?.enabled) return null;
  const item = point.itemPool?.length ? pickWeighted(point.itemPool, random)?.sourceId : point.sourceId;
  return item ? { pointId: point.id, sourceId: item } : null;
}

function resolvePack(pack, random = Math.random) {
  const results = [];
  const points = (pack.points || []).filter(point => point.kind === 'loot');
  for (const point of points) {
    if (point.placementGroupId || !point.enabled || random() * 100 >= point.probability) continue;
    const result = resolvePoint(point, random);
    if (result) results.push(result);
  }
  for (const group of pack.groups || []) {
    if (!group.enabled || random() * 100 >= group.probability) continue;
    const candidates = points.filter(point => point.placementGroupId === group.id)
      .map(point => ({ ...point, weight: point.placementWeight ?? 1 }));
    const chosen = pickWeighted(candidates, random);
    const result = resolvePoint(chosen, random);
    if (result) results.push(result);
  }
  return results;
}

function simulate(pack, count, seed = 1) {
  if (!Number.isInteger(count) || count < 1 || count > 100000) throw new Error('Choose 1 to 100,000 trials.');
  for (const group of pack.groups || []) {
    const members = (pack.points || []).filter(point => point.kind === 'loot' && point.placementGroupId === group.id && point.enabled);
    if (!members.some(point => (point.placementWeight ?? 1) > 0)) throw new Error(`${group.name || 'Group'} needs an enabled member with positive weight.`);
  }
  for (const point of pack.points || []) if (point.itemPool?.length && !point.itemPool.some(item => item.enabled && item.weight > 0))
    throw new Error(`${point.name || 'Loot point'} needs a positive item weight.`);
  const random = seededRandom(seed);
  const results = new Map();
  let noSpawn = 0;
  for (let trial = 0; trial < count; trial++) {
    const resolved = resolvePack(pack, random);
    if (!resolved.length) noSpawn++;
    for (const result of resolved) {
      const key = `${result.pointId}:${result.sourceId}`;
      results.set(key, (results.get(key) || 0) + 1);
    }
  }
  return { trials: count, seed, noSpawn, selections: [...results].map(([key, hits]) => ({ key, count: hits, observedPercent: hits / count * 100 })) };
}

module.exports = { seededRandom, pickWeighted, resolvePoint, resolvePack, simulate };
