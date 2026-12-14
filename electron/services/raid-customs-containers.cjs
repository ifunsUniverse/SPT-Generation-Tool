'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');

const types = [
  [/^scontainer_bag_sport(?: \(\d+\))?$/i, new Set(['578f87a3245977356274f2cb'])],
  [/^scontainer_Weapon_box_\d+(?: \(\d+\))?$/i, new Set(['578f87ad245977356274f2cc'])],
  [/^container_supplyBox_opened(?: \(\d+\))?$/i, new Set(['5d6fe50986f77449d97f7463','5d6fd45b86f774317075ed43','5d6fd13186f77424ad2a8c69'])]
];
async function descriptor(cacheRoot, entry, indexCache) {
  const folders = await fs.readdir(path.join(cacheRoot,'maps','bigmap'),{withFileTypes:true}).catch(()=>[]);
  const matches = new Map();
  for(const folder of folders.filter(d=>d.isDirectory())) {
    const file=path.join(cacheRoot,'maps','bigmap',folder.name,'scene-'+entry.sceneIndex+'-objects.json');
    if(!indexCache.has(file)) indexCache.set(file,fs.readFile(file,'utf8').then(JSON.parse).catch(()=>null));
    const index=await indexCache.get(file);
    if(!index||index.sceneIndex!==entry.sceneIndex||index.sourceHash!==entry.sourceHash||index.sourceFile!==entry.sourceFile)continue;
    const objects=index.objects;
    const root=objects.find(n=>String(n.transform)===entry.visualTransform), child=objects.find(n=>String(n.transform)===entry.transform);
    if(!root||!child||String(child.parent)!==entry.visualTransform)continue;
    const container=child.components?.find(c=>c.script==='LootableContainer'&&String(c.pathId)===entry.container.componentPathId)?.container;
    if(!container?.id||!container.operatable||!types.some(([name,templates])=>name.test(root.name)&&templates.has(container.template)))continue;
    const descendants = new Set([root.transform]);
    for(let depth=0;depth<16;depth++){
      const before=descendants.size;
      for(const n of objects)if(descendants.has(n.parent))descendants.add(n.transform);
      if(before===descendants.size)break;
    }
    const interactive=objects.filter(n=>descendants.has(n.transform)).flatMap(n=>n.components||[])
      .filter(c=>['LootableContainer','Door','Trunk','KeycardReader'].includes(c.script));
    if(interactive.length!==1 || !index.sceneName)continue;
    const proof={ donorId:container.id, template:container.template, rootName:root.name, sceneName:index.sceneName };
    matches.set(JSON.stringify(proof),proof);
  }
  return matches.size===1?[...matches.values()][0]:null;
}

async function customsContainerClones(pack, cacheRoot) {
  if(pack.mapId!=='bigmap'||pack.environment?.variantId!=='original'||!cacheRoot) return [];
  const indexCache = new Map();
  {
    const entries=(pack.addedEnvironment||[]).filter(e=>e.enabled&&e.container?.mode==='vanilla'&&
      ['original','unlocked'].includes(e.container.lockState)&&!e.container.requiredKeyId&&e.container.items.length===0&&
      e.scale.every(n=>n>=.25&&n<=3));
    if(entries.length>64)return [];
    const result=[];
    for(const entry of entries){
      const source=await descriptor(cacheRoot, entry, indexCache);
      if(source)result.push({...source,entryId:entry.id,position:entry.position,rotation:entry.rotation,scale:entry.scale,lockState:entry.container.lockState});
    }
    return result;
  }
}

module.exports={ customsContainerClones };


// V2 resolves only the current cache for the authored environment. A matching
// PathID in an old cache from another install is not proof of a runtime donor.
const { cacheIdentity } = require('./raid-variants.cjs');
const readJson = file => fs.readFile(file, 'utf8').then(JSON.parse).catch(() => null);
const safelyNamed = value => typeof value === 'string' && value.length > 0 && value.length <= 250;
const unsupportedParts = new Set(['Rigidbody', 'Terrain', 'Door', 'Trunk', 'WindowBreaker',
  'WorldInteractiveObject', 'KeycardReader', 'LootableContainersGroup', 'Unresolved script']);
const normalizedName = value => String(value || '').replace(/\s+\(\d+\)$/, '');

async function currentProofCache(pack, cacheRoot, variant) {
  const mapId = pack.mapId;
  const variantId = pack.environment?.variantId || 'original';
  if (!cacheRoot || !/^[a-z0-9_]{2,40}$/.test(mapId) || !/^[a-z0-9-]{1,64}$/.test(variantId)) return null;
  const home = path.join(cacheRoot, 'maps', cacheIdentity(mapId, variantId));
  const pointer = await readJson(path.join(home, 'current.json'));
  if (!pointer || !/^[a-f0-9-]{36}$/.test(pointer.folder)) return null;
  const folder = path.join(home, pointer.folder);
  const manifest = await readJson(path.join(folder, 'manifest.json'));
  if (manifest?.schemaVersion !== 6 || manifest.mapId !== mapId || manifest.complete !== true ||
      !Array.isArray(manifest.scenes) || !Array.isArray(manifest.sceneReferences)) return null;
  const replacement = variantId !== 'original';
  if (replacement) {
    const info = manifest.environment;
    if (!variant?.loadable || variant.mapId !== mapId || variant.id !== variantId || !variant.replacement ||
        info?.variantId !== variantId || info.kind !== 'scene-replacement' || !info.sourceMod ||
        info.sourceMod !== variant.sourceMod || !Array.isArray(info.replacedScenes) ||
        !info.replacedScenes.length || !Array.isArray(variant.replacement.scenes) ||
        info.replacedScenes.some(row => !variant.replacement.scenes.some(installed =>
          row.original === installed.original && row.replacement === installed.replacement))) return null;
  } else if (manifest.environment?.variantId && manifest.environment.variantId !== 'original') return null;
  return { folder, manifest, variant: replacement ? variant : null };
}

async function sceneProof(cache, sceneIndex) {
  const scenes = cache.manifest.scenes.filter(scene => scene.index === sceneIndex);
  const references = cache.manifest.sceneReferences.filter(scene => scene.index === sceneIndex);
  if (scenes.length !== 1 || references.length !== 1 || references[0].status !== 'extracted') return null;
  const [scene] = scenes;
  if (!safelyNamed(scene.name) || !path.isAbsolute(scene.source || '') ||
      path.basename(scene.path || '') !== `scene-${sceneIndex}.json` ||
      path.dirname(path.resolve(scene.path)) !== cache.folder) return null;
  if (cache.variant) {
    const reference = references[0].scene;
    const replacement = cache.manifest.environment.replacedScenes.some(row => row.replacement === reference);
    const bundles = cache.variant.replacement.bundles || [];
    // A replacement must come from a declared, installed bundle, never a
    // vanilla metadata fallback written by compatibility-mode indexing.
    if (replacement && !bundles.some(bundle => path.resolve(bundle) === path.resolve(scene.source))) return null;
    if (!replacement && !cache.manifest.environment.unreplacedNativeScenes?.includes(scene.name)) return null;
  }
  const [index, stamp] = await Promise.all([
    readJson(path.join(cache.folder, `scene-${sceneIndex}-objects.json`)),
    fs.stat(scene.source).catch(() => null)
  ]);
  if (!stamp?.isFile() || index?.schemaVersion !== 4 || index.sceneIndex !== sceneIndex ||
      index.sceneName !== scene.name || index.sourceFile !== path.basename(scene.source) ||
      stamp.size !== scene.sourceBytes || stamp.size !== index.sourceBytes ||
      !(Math.abs(stamp.mtimeMs - scene.sourceMtimeMs) <= 1) ||
      !(Math.abs(stamp.mtimeMs - index.sourceMtimeMs) <= 1) ||
      !/^[a-f0-9]{16}$/.test(index.sourceHash) || !Array.isArray(index.objects)) return null;
  const transforms = new Map(), descendants = new Map(), donorCounts = new Map();
  for (const node of index.objects) {
    if (!/^\d+$/.test(node.transform) || !/^\d+$/.test(node.parent) || transforms.has(node.transform) ||
        !Array.isArray(node.components)) return null;
    transforms.set(node.transform, node);
    const siblings = descendants.get(node.parent) || [];
    siblings.push(node);
    descendants.set(node.parent, siblings);
    for (const part of node.components) if (part.script === 'LootableContainer' && part.container?.id) {
      donorCounts.set(part.container.id, (donorCounts.get(part.container.id) || 0) + 1);
    }
  }
  return { index, transforms, descendants, donorCounts };
}

const supplyCrateTypes = new Map([
  ['medical', '5d6fe50986f77449d97f7463'], ['technical', '5d6fd45b86f774317075ed43'],
  ['ration', '5d6fd13186f77424ad2a8c69']
]);
const supplyCrateTemplates = new Set(supplyCrateTypes.values());

function sourceProof(entry, scene) {
  if (!scene || scene.index.sourceHash !== entry.sourceHash || scene.index.sourceFile !== entry.sourceFile) return null;
  const { transforms, descendants, donorCounts } = scene;
  const root = transforms.get(entry.visualTransform);
  const requested = transforms.get(entry.transform);
  if (!root || !requested || !safelyNamed(root.name) || !root.active || !requested.active ||
      (requested !== root && requested.parent !== root.transform)) return null;
  // World corpses and falling airdrops can share LootableContainer's base
  // script but are not supported clone prefabs.
  if (/(?:corpse|airdrop|supply_drop)/i.test(root.name)) return null;
  const nodes = [root], seen = new Set([root.transform]), searchable = [];
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (nodes.length > 256) return null;
    for (const child of descendants.get(node.transform) || []) {
      if (seen.has(child.transform)) return null;
      seen.add(child.transform);
      nodes.push(child);
    }
    for (const component of node.components) {
      if (unsupportedParts.has(component.type) || unsupportedParts.has(component.script)) return null;
      if (component.script !== 'LootableContainer') continue;
      const container = component.container;
      if (!node.active || !container?.operatable || ![1, 2, 4].includes(container.state) ||
          !safelyNamed(container.id) || donorCounts.get(container.id) !== 1 ||
          !/^[a-f0-9]{24}$/i.test(container.template)) return null;
      searchable.push({ node, component, donorId: container.id, template: container.template });
    }
  }
  if (!searchable.some(row => row.node === requested && row.component.pathId === entry.container.componentPathId)) return null;
  if (searchable.length > 1 || normalizedName(root.name).toLowerCase() === 'card_file') {
    const drawers = new Set(['card_file_box_01', 'card_file_box_02', 'card_file_box_03', 'card_file_box_04']);
    if (normalizedName(root.name).toLowerCase() !== 'card_file' || searchable.length !== drawers.size ||
        !searchable.every(row => row.node.parent === root.transform && row.template === '578f87b7245977356274f2cd' &&
          drawers.delete(normalizedName(row.node.name).toLowerCase()))) return null;
  }
  if (entry.container.lockState === 'locked' && !entry.container.requiredKeyId &&
      searchable.some(row => !row.component.container.keyId)) return null;
  const crateType = entry.container.crateType ?? '';
  const lootTemplate = supplyCrateTypes.get(crateType);
  if (crateType && (!lootTemplate || normalizedName(root.name).toLowerCase() !== 'container_supplybox_opened' ||
      searchable.length !== 1 || !supplyCrateTemplates.has(searchable[0].template))) return null;
  const children = searchable.map(({ donorId, template }) => ({ donorId, template, ...(lootTemplate ? { lootTemplate } : {}) }))
    .sort((a, b) => a.donorId < b.donorId ? -1 : a.donorId > b.donorId ? 1 : 0);
  return { sceneName: scene.index.sceneName, rootName: root.name, children };
}

async function containerClonePlan(pack, cacheRoot, { variant } = {}) {
  const entries = (pack.addedEnvironment || []).filter(entry => entry.enabled && entry.container);
  if (!entries.length || entries.length > 64) return [];
  const cache = await currentProofCache(pack, cacheRoot, variant);
  if (!cache) return [];
  const scenes = new Map(), result = [];
  for (const entry of entries) {
    const { container, id, position, rotation, scale, sceneIndex } = entry;
    if (!Number.isSafeInteger(sceneIndex) || sceneIndex < 0 ||
        !['vanilla', 'hybrid', 'custom'].includes(container.mode) ||
        !['original', 'unlocked', 'locked'].includes(container.lockState) ||
        !Array.isArray(scale) || scale.length !== 3 || !scale.every(value => Number.isFinite(value) && value >= .25 && value <= 3)) continue;
    if (!scenes.has(sceneIndex)) scenes.set(sceneIndex, sceneProof(cache, sceneIndex));
    const source = sourceProof(entry, await scenes.get(sceneIndex));
    if (source) result.push({ ...source, entryId: id, position, rotation, scale, lockState: container.lockState });
  }
  return result;
}

// Shared exact-variant scene source proof for native assembly mutations.
async function verifiedReplacementIndexSource(pack,cacheRoot,variant) {
  if (!variant || pack.environment?.variantId === 'original') return null;
  const cache = await currentProofCache(pack, cacheRoot, variant);
  if (!cache) return null;
  const scenes = new Map();
  return async sceneIndex => {
    if (!scenes.has(sceneIndex)) scenes.set(sceneIndex,sceneProof(cache,sceneIndex));
    return (await scenes.get(sceneIndex))?.index || null;
  };
}
module.exports.containerClonePlan = containerClonePlan;
module.exports.verifiedReplacementIndexSource = verifiedReplacementIndexSource;


