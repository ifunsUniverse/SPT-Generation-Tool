// Keep the same highest-class, then lowest-ID choice. Index each plate once
// instead of walking every plate's parent chain again for every equipment slot.
function armorInfo(catalog) {
  const templates = catalog.templates;
  const ancestors = new Map(), byFilter = new Map();
  const protection = Object.entries(templates)
    .filter(([, t]) => t._type === 'Item' && t._props?.armorClass > 0 && t._props.armorClass <= 6)
    .sort((a, b) => b[1]._props.armorClass - a[1]._props.armorClass || a[0].localeCompare(b[0]));
  const durability = ([, template]) => Number(template._props.MaxDurability || template._props.Durability || 0);
  for (let rank = 0; rank < protection.length; rank++) {
    const [id] = protection[rank];
    const family = new Set();
    for (let node = id; node && !family.has(node); node = templates[node]?._parent) {
      family.add(node);
      if (!byFilter.has(node)) byFilter.set(node, []);
      byFilter.get(node).push(rank);
    }
    ancestors.set(rank, family);
  }
  for (const item of catalog.items.values()) {
    const p = item.properties;
    let total = Number(p.MaxDurability || p.Durability || 0), count = 0;
    for (const slot of p.Slots || []) {
      let best = protection.length;
      for (const filter of slot._props?.filters || []) {
        for (const include of filter.Filter || []) {
          for (const rank of byFilter.get(include) || []) {
            if (rank >= best) break;
            const family = ancestors.get(rank);
            if ((filter.ExcludedFilter || []).some(excluded => family.has(excluded))) continue;
            best = rank;
            break;
          }
        }
      }
      if (best < protection.length) { total += durability(protection[best]); count++; }
    }
    if (total > 0 && (p.armorClass > 0 || count)) item.durabilityMax = total;
  }
}
module.exports = { armorInfo };
