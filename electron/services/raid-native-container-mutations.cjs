'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const text = v => String(v ?? '');
const nativeLoot = n => (n.components || []).filter(c => c.script === 'LootableContainer');
const containerRoot = /^(?:card_file(?:_?\d+)?|s?container_[\w.-]+|safe(?:_\d+(?:_[A-Z])?)?|loot_container[\w.-]*|plastic_suitcase_[\w]+_open|jacket_\d+|cushbox_\d+|pc_(?:systemunitaegis|block)_\d+)(?: \(\d+\))?$/i;
const cabinet = /^card_file(?:_?\d+)?(?: \(\d+\))?$/i;
const cabinetDrawer = /^card_file_box_\d+(?: \(\d+\))?$/i;
const memberId = /^(?:container_[A-Za-z0-9_. -]{1,140}|Lootable_\d{1,12})$/;
const check = (p, n) => Array.isArray(p) && p.length === n && p.every(Number.isFinite);
function proofFromIndex(index, change) {
  if (!index || !Array.isArray(index.objects) || !index.sceneName ||
      index.sceneIndex !== change.sceneIndex || index.sourceHash !== change.sourceHash ||
      index.sourceFile !== change.sourceFile) return null;
  const byId = new Map(index.objects.map(n => [text(n.transform), n]));
  const root = byId.get(text(change.transform));
  if (!root) return null;
  const childLists = new Map();
  for (const node of index.objects) {
    const pid = text(node.parent);
    if (!childLists.has(pid)) childLists.set(pid, []);
    childLists.get(pid).push(node);
  }
  const nodes = [], seen = new Set();
  function visit(node, depth) {
    if (depth > 30 || seen.has(node) || nodes.length > 2048) throw Error('Native container subtree is ambiguous or too broad.');
    seen.add(node);
    nodes.push(node);
    for (const child of childLists.get(text(node.transform)) || []) visit(child, depth + 1);
  }
  visit(root, 0);
  const members = nodes.flatMap(node => nativeLoot(node).map(component => ({node, component})));
  const unsupported = () => { throw Error('Only a verified full native searchable container or a full filing cabinet can be moved or hidden.'); };
  const interactiveAncestor = (() => {
    for (let ancestor = byId.get(text(root.parent)), i = 0; ancestor && i < 32; ancestor = byId.get(text(ancestor.parent)), i++) {
      if (containerRoot.test(ancestor.name)) return ancestor;
    }
    return null;
  })();
  if (interactiveAncestor) return unsupported();
  if (!members.length) return null;
  if (!containerRoot.test(root.name) || cabinetDrawer.test(root.name) || members.length > 8) return unsupported();
  if (members.length > 1 && (!cabinet.test(root.name) ||
      members.some(({node}) => !cabinetDrawer.test(node.name) || text(node.parent) !== text(root.transform)))) return unsupported();
  if (nodes.some(n => (n.components || []).some(c => ['Door','Trunk','KeycardReader','Switch','WorldInteractiveObject','LootableContainersGroup'].includes(c.script) || c.type === 'Rigidbody'))) return unsupported();
  const ids = members.map(({component}) => component.container?.id);
  if (ids.some(id => !memberId.test(id ?? '')) || new Set(ids).size !== ids.length ||
      members.some(({component}) => !component.container?.operatable) ||
      (change.interactiveId && !ids.includes(change.interactiveId)) ||
      (change.container?.componentPathId && !members.some(({component}) => text(component.pathId) === text(change.container.componentPathId)))) return unsupported();
  const chain = [];
  for (let node = root; node; node = byId.get(text(node.parent))) {
    if (!node.name || chain.length === 32) return unsupported();
    chain.push(node.name);
  }
  if (!check(root.localPosition, 3) || !check(root.localRotation, 4) || !check(root.localScale, 3)) return unsupported();
  return {sceneName:index.sceneName, rootName:root.name, chain, originalPosition:root.localPosition, originalRotation:root.localRotation, originalScale:root.localScale, memberIds:ids.sort()};
}
async function nativeContainerMutationFor(cacheRoot, mapId, variantId, change, indexCache = new Map(), verifiedReplacementIndex = null) {
  if (!change.enabled || (!change.position && !change.rotation && !change.scale &&
      (!change.objectState || change.objectState === 'original'))) return null;
  if (!cacheRoot || !/^[a-z0-9_-]{1,50}$/i.test(mapId)) return null;
  if (variantId !== 'original' && verifiedReplacementIndex) {
    const index = await verifiedReplacementIndex(change.sceneIndex);
    const proof = proofFromIndex(index, change);
    if (!proof) return null;
    validateMutationOptions(change);
    return proof;
  }
  const dir = path.join(cacheRoot, 'maps', mapId);
  if (!indexCache.has(dir)) indexCache.set(dir,fs.readdir(dir,{withFileTypes:true}).catch(() => []));
  const folders = await indexCache.get(dir);
  const proofs = new Map();
  let legacyRoot = false, verifiedIndex = false;
  for (const folder of folders.filter(d => d.isDirectory())) {
    const file = path.join(dir, folder.name, 'scene-' + change.sceneIndex + '-objects.json');
    if (!indexCache.has(file)) indexCache.set(file,fs.readFile(file,'utf8').then(JSON.parse).catch(() => null));
    const index = await indexCache.get(file);
    if (!index || index.sceneIndex !== change.sceneIndex || index.sourceHash !== change.sourceHash ||
        index.sourceFile !== change.sourceFile || !Array.isArray(index.objects)) continue;
    if (index.schemaVersion < 4 || !Number.isInteger(index.schemaVersion)) {
      const old = index.objects.find(n => text(n.transform) === text(change.transform));
      if (old && containerRoot.test(old.name)) legacyRoot = true;
      continue;
    }
    verifiedIndex = true;
    const proof = proofFromIndex(index, change);
    if (proof) proofs.set(JSON.stringify(proof), proof);
  }
  if (!proofs.size) {
    if (legacyRoot && !verifiedIndex) throw Error('Rebuild this map cache to verify the native container before moving or hiding it.');
    return null;
  }
  if (variantId !== 'original') throw Error('Native container mutations require the verified Original map variant.');
  if (proofs.size !== 1) throw Error('Native container mutation is ambiguous across cached scenes.');
  validateMutationOptions(change);
  return [...proofs.values()][0];
}
function validateMutationOptions(change) {
  if ((change.objectState && !['original','disabled','removed'].includes(change.objectState)) ||
      change.opening || change.lockState || change.requiredKeyId || change.colliderOverrides?.length ||
      (change.container && (change.container.lockState && change.container.lockState !== 'original' ||
       change.container.requiredKeyId || change.container.mode && change.container.mode !== 'vanilla' || change.container.items?.length)))
    throw Error('Publish native container move/visibility without separate opening, security, loot, or collider overrides.');
  if (change.scale && (!check(change.scale, 3) || change.scale.some(x => x < .25 || x > 3))) throw Error('Native container scale must be between 0.25 and 3.');
}
module.exports = {nativeContainerMutationFor,proofFromIndex};
