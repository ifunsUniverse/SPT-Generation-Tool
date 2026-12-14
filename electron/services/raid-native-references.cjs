const fs = require('node:fs/promises');
const path = require('node:path');

// Resolve an authored PathID against the exact extracted game scene. The resulting
// hierarchy signature is carried in the published pack; editor caches stay local.
async function referenceFor(cacheRoot, mapId, change, { attach = false, replacementIndex = null } = {}) {
  const mapFolder = path.join(cacheRoot, 'maps', mapId);
  const folders = await fs.readdir(mapFolder, { withFileTypes: true }).catch(() => []);
  const matches = [];
  for (const folder of folders.filter(entry => entry.isDirectory())) {
    const file = path.join(mapFolder, folder.name, `scene-${change.sceneIndex}-objects.json`);
    let index;
    try { index = JSON.parse(await fs.readFile(file, 'utf8')); } catch { continue; }
    if (index.sourceHash !== change.sourceHash || index.sourceFile !== change.sourceFile || index.sceneIndex !== change.sceneIndex) continue;
    if (replacementIndex) {
      const verified = await replacementIndex(change.sceneIndex);
      if (!verified || verified.sourceHash !== index.sourceHash || verified.sourceFile !== index.sourceFile ||
          verified.sceneName !== index.sceneName || JSON.stringify(verified.objects) !== JSON.stringify(index.objects)) continue;
    }
    let scene;
    try { scene = JSON.parse(await fs.readFile(path.join(mapFolder, folder.name, `scene-${change.sceneIndex}.json`), 'utf8')); }
    catch { throw new Error(`${change.alias || change.transform}: paired native scene transform cache is missing.`); }
    if (scene.sceneIndex !== index.sceneIndex || !Array.isArray(scene.transforms))
      throw new Error(`${change.alias || change.transform}: native scene transform cache does not match its object index.`);
    const poses = new Map(scene.transforms.map(transform => [String(transform.id), transform]));
    const objects = new Map((index.objects || []).map(object => [String(object.transform), object]));
    const poseFor = object => {
      const cached = poses.get(String(object.transform));
      return Array.isArray(object.localPosition) && Array.isArray(object.localRotation) && Array.isArray(object.localScale)
        ? { parent: object.parent, position: object.localPosition, rotation: object.localRotation, scale: object.localScale }
        : cached;
    };
    const target = objects.get(String(change.transform));
    if (!target) continue;
    const chain = [];
    let current = target;
    for (let depth = 0; current && depth < 32; depth++) {
      if (!attach && (current === target || current === objects.get(String(target.parent)))) {
        if ((current.components || []).some(part => /^(Door|LootableContainer|WorldInteractiveObject|KeycardReader)$/.test(part.script || part.type || '')))
          throw new Error(`${change.alias || change.transform}: this object belongs to a native interactive; use its state controls.`);
      }
      const pose = poseFor(current);
      if (!pose || String(pose.parent) !== String(current.parent) || !Array.isArray(pose.position) ||
          !Array.isArray(pose.rotation) || !Array.isArray(pose.scale))
        throw new Error(`${change.alias || change.transform}: native hierarchy has incomplete transform metadata.`);
      chain.unshift({ name: current.name, position: pose.position, rotation: pose.rotation, scale: pose.scale });
      current = objects.get(String(current.parent));
    }
    if (current || chain.length < 2) throw new Error(`${change.alias || change.transform}: native hierarchy cannot be resolved safely.`);
    if (attach) {
      if (!index.sceneName || !chain.every(node => node.name)) throw new Error('Imported fixture has no stable native scene identity.');
      matches.push({ sceneName: index.sceneName, chain, sourceHash: index.sourceHash, sceneIndex: index.sceneIndex,
        transform: String(change.transform), colliders: [], ownColliders: [] });
      continue;
    }
    const colliders = (target.components || []).filter(part => /Collider$/.test(part.type || '') && !part.isTrigger);
    const siblings = [...objects.values()].filter(object => String(object.parent) === String(target.parent) && object !== target &&
      (object.components || []).some(part => /Collider$/.test(part.type || '') && !part.isTrigger));
    const prefix = String(target.name || '').replace(/(?:_LOD\d+|_MESH)$/i, '');
    const samePose = object => {
      const a = poseFor(object), b = poseFor(target);
      return a && b && ['position', 'rotation', 'scale'].every(key => Array.isArray(a[key]) &&
        Array.isArray(b[key]) && a[key].length === b[key].length &&
        a[key].every((value, at) => Math.abs(value - b[key][at]) < .005));
    };
    const associated = siblings.filter(object => String(object.name || '').startsWith(prefix) && samePose(object));
    const ambiguous = siblings.filter(object => String(object.name || '').startsWith(prefix) && !associated.includes(object));
    if (ambiguous.length) throw new Error(`${change.alias || change.transform}: associated collider has a different pivot; edit its parent or restore this change.`);
    const reference = { sceneName: index.sceneName, chain, colliders: associated.map(object => ({
      name: object.name, pathId: String(object.transform), components: object.components.filter(part => /Collider$/.test(part.type || '') && !part.isTrigger).map(part => part.type)
    })), ownColliders: colliders.map(part => part.type), sourceHash: index.sourceHash,
      sceneIndex: index.sceneIndex, transform: String(change.transform) };
    matches.push(reference);
  }
  if (!matches.length) throw new Error(`${change.alias || change.transform}: matching native object index is missing. Rebuild this map's cache and retry.`);
  matches.sort((a, b) => b.colliders.length - a.colliders.length);
  if (matches.some(reference => JSON.stringify({ ...reference, colliders: matches[0].colliders }) !== JSON.stringify(matches[0])))
    throw new Error(`${change.alias || change.transform}: conflicting native object indexes were found. Rebuild this map's cache.`);
  return matches[0];
}

// The component PathID is an editor-side proof of which native searchable
// container was selected. EFT identifies that same instance by its stable ID.
async function containerIdFor(cacheRoot, mapId, change) {
  const mapFolder = path.join(cacheRoot, 'maps', mapId);
  const folders = await fs.readdir(mapFolder, { withFileTypes: true }).catch(() => []);
  const matches = new Map();
  for (const folder of folders.filter(entry => entry.isDirectory())) {
    const file = path.join(mapFolder, folder.name, `scene-${change.sceneIndex}-objects.json`);
    let index;
    try { index = JSON.parse(await fs.readFile(file, 'utf8')); } catch { continue; }
    if (index.sourceHash !== change.sourceHash || index.sourceFile !== change.sourceFile || index.sceneIndex !== change.sceneIndex) continue;
    const target = (index.objects || []).find(object => String(object.transform) === String(change.transform));
    const component = target?.components?.find(part => String(part.pathId) === String(change.container?.componentPathId) &&
      (part.script === 'LootableContainer' || /LootableContainer$/.test(part.type || '')));
    if (component) {
      const id = component.container?.id || change.interactiveId;
      if (id && (!component.container?.id || component.container.id === id))
        matches.set(id, { id, nativeKeyId: component.container?.keyId || '', operatable: component.container?.operatable !== false });
    }
  }
  if (matches.size !== 1) throw new Error(matches.size ? 'Conflicting native container identities were found.' :
    'Native searchable container identity is missing. Rebuild this map cache.');
  return [...matches.values()][0];
}

module.exports = { referenceFor, containerIdFor };
