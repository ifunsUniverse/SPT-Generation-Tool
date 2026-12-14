'use strict';

// The first supported replacement is limited to the two verified Trunk props
// in original Customs, and a verified native searchable safe on that build.
const sources = Object.freeze([
  { path: '61870', name: 'safe_01_B', trunkId: 'trunk_custom_DesignStuff_00000', anchor: [94.599, 8.600, -57.213] },
  { path: '61869', name: 'safe_01_B (1)', trunkId: 'trunk_custom_Scripts_00000', anchor: [89.426, 7.650, -53.529] }
]);
const donorId = 'container_custom_DesignStuff_00135';
const near = (p, q) => Array.isArray(p) && p.length === 3 && Math.hypot(...p.map((v, i) => v - q[i])) < 1.5;
const verifiedSource = record => record.sourceHash === '64ffb1044c5afcbc' && record.sourceFile === 'level8' && record.sceneIndex === 8;
function companySafeReplacements(pack) {
  if (pack.mapId !== 'bigmap' || pack.environment?.variantId !== 'original') return [];
  const hidden = (pack.worldModifications || []).filter(c => c.enabled && verifiedSource(c) &&
    c.objectState === 'disabled' && c.scope === 'children' && !c.position && !c.rotation && !c.scale &&
    !c.interactiveId && !c.opening && !c.lockState && !c.requiredKeyId && !c.container && !c.colliderOverrides?.length);
  const clones = (pack.addedEnvironment || []).filter(e => e.enabled && verifiedSource(e) &&
    e.transform === '61621' && e.visualTransform === '67350' && e.container?.componentPathId === '180453' &&
    e.container.mode === 'vanilla' && e.container.lockState === 'unlocked' && !e.container.requiredKeyId &&
    e.container.items.length === 0 && e.scale?.every(v => v === 1));
  const result = [];
  for (const source of sources) {
    const originals = hidden.filter(c => c.transform === source.path);
    const replacements = clones.filter(e => near(e.position, source.anchor));
    if (originals.length !== 1 || replacements.length !== 1) return [];
    const [original] = originals, [entry] = replacements;
    result.push({ originalEditId: original.id, entryId: entry.id, trunkId: source.trunkId, donorId,
      position: entry.position, rotation: entry.rotation });
  }
  return new Set(result.map(r => r.entryId)).size === 2 ? result : [];
}

module.exports = { companySafeReplacements };

