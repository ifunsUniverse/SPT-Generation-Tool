'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { customsContainerClones } = require('../electron/services/raid-customs-containers.cjs');

test('Customs clone publishing requires verified single-container roots and vanilla loot', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'spt-clone-audit-'));
  t.after(() => fs.rm(root,{recursive:true,force:true}));
  const cached = path.join(root,'maps','bigmap','test');
  await fs.mkdir(cached,{recursive:true});
  const match = { sourceHash:'64ffb1044c5afcbc', sceneIndex:8, sourceFile:'level8' };
  const part = {script:'LootableContainer',pathId:'10',container:{id:'container_test_1',operatable:true,template:'578f87a3245977356274f2cb'}};
  const nodes = [
    {transform:'1',parent:'0',name:'scontainer_bag_sport',components:[]},
    {transform:'2',parent:'1',name:'native bag search',components:[part]},
  ];
  const put = async objects=>fs.writeFile(path.join(cached,'scene-8-objects.json'),JSON.stringify({...match,sceneName:'custom_DesignStuff',objects}));
  const entry={...match,id:'a'.repeat(32),name:'Duffel copy',enabled:true,transform:'2',visualTransform:'1',position:[3,4,5],
    rotation:[0,90,0],scale:[.8,1,.9],container:{mode:'vanilla',lockState:'original',componentPathId:'10',items:[]}};
  const pack={mapId:'bigmap',environment:{variantId:'original'},addedEnvironment:[entry]};
  await put(nodes);
  assert.deepEqual(await customsContainerClones(pack,root),[{
    donorId:'container_test_1',template:'578f87a3245977356274f2cb',rootName:'scontainer_bag_sport',sceneName:'custom_DesignStuff',
    entryId:entry.id,position:entry.position,rotation:entry.rotation,scale:entry.scale,lockState:'original'
  }]);
  assert.deepEqual(await customsContainerClones({...pack,environment:{variantId:'backport'}},root),[]);
  assert.deepEqual(await customsContainerClones({...pack,addedEnvironment:[{...entry,sourceHash:'baad0000deadbeef'}]},root),[]);
  assert.deepEqual(await customsContainerClones({...pack,addedEnvironment:[{...entry,container:{...entry.container,mode:'hybrid'}}]},root),[]);
  await put([...nodes,{transform:'3',parent:'1',name:'other searchable drawer',components:[{...part,pathId:'11'}]}]);
  assert.deepEqual(await customsContainerClones(pack,root),[]);
});


const { containerClonePlan } = require('../electron/services/raid-customs-containers.cjs');

async function proofFixture(t, { variant = false } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spt-container-proof-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const mapId = 'interchange';
  const variantId = variant ? 'example-backport' : 'original';
  const mapFolder = path.join(root, 'maps', variant ? `${mapId}--${variantId}` : mapId);
  const current = 'bf10ee96-f908-4959-8250-98984e7ccd04';
  const cache = path.join(mapFolder, current);
  await fs.mkdir(cache, { recursive: true });
  const write = (file, json) => fs.writeFile(file, JSON.stringify(json));
  await write(path.join(mapFolder, 'current.json'), { folder: current, verified: true });
  const source = path.join(root, variant ? 'replacement.bundle' : 'level8');
  await fs.writeFile(source, 'fixture binary');
  const stamp = await fs.stat(source);
  const nativeScene = 'Assets/Vanilla/Test.unity', replacementScene = 'Assets/Example/TestNew.unity';
  const sceneName = variant ? 'TestNew' : 'Test';
  const match = { sceneIndex: 8, sourceHash: '64ffb1044c5afcbc', sourceFile: path.basename(source) };
  const verified = { id: variantId, mapId, loadable: true, sourceMod: 'ExampleBackport',
    replacement: { bundles: [source], scenes: [{ original: nativeScene, replacement: replacementScene }] } };
  const manifest = { schemaVersion: 6, complete: true, mapId,
    scenes: [{ index: 8, name: sceneName, path: path.join(cache, 'scene-8.json'),
      source, sourceBytes: stamp.size, sourceMtimeMs: stamp.mtimeMs }],
    sceneReferences: [{ index: 8, status: 'extracted', scene: variant ? replacementScene : nativeScene }],
    ...(variant ? { environment: { variantId, kind: 'scene-replacement', sourceMod: verified.sourceMod,
      replacedScenes: verified.replacement.scenes } } : {}) };
  const writeManifest = value => write(path.join(cache, 'manifest.json'), value);
  await writeManifest(manifest);
  const put = objects => write(path.join(cache, 'scene-8-objects.json'),
    { schemaVersion: 4, ...match, sceneName, sourceBytes: stamp.size, sourceMtimeMs: stamp.mtimeMs, objects });
  const entry = { ...match, id: 'b'.repeat(32), enabled: true, transform: '2', visualTransform: '1',
    position: [1,2,3], rotation: [0,20,0], scale: [1,1,1],
    container: { mode: 'hybrid', lockState: 'locked', componentPathId: '10', requiredKeyId: 'test-key', items: [{ sourceId: 'test-item' }] } };
  const pack = { mapId, environment: { variantId }, addedEnvironment: [entry] };
  const node = (transform, name, parent = '1', components = []) => ({ transform, name, parent, active: true, components });
  const searchable = (id, template, pathId = '10') => ({ script: 'LootableContainer', pathId,
    container: { id, template, state: 2, operatable: true } });
  const safeTemplate = '578f8782245977354405a1e3', safe = searchable('native-safe', safeTemplate);
  const safeNodes = [node('1', 'safe_01_A', '0'), node('2', 'safe_01_boor', '1', [safe])];
  return { source, root, put, manifest, writeManifest, pack, entry, verified, node, searchable, safe, safeNodes, safeTemplate };
}

test('V2 resolves an exact current-cache safe outside Customs for all three loot modes', async t => {
  const fx = await proofFixture(t);
  await fx.put(fx.safeNodes);
  for (const mode of ['vanilla', 'hybrid', 'custom']) {
    const entry = { ...fx.entry, container: { ...fx.entry.container, mode } };
    assert.deepEqual(await containerClonePlan({ ...fx.pack, addedEnvironment: [entry] }, fx.root), [{
      sceneName: 'Test', rootName: 'safe_01_A', children: [{ donorId: 'native-safe', template: fx.safeTemplate }],
      entryId: entry.id, position: entry.position, rotation: entry.rotation, scale: entry.scale, lockState: 'locked'
    }]);
  }
  await fx.put([...fx.safeNodes, fx.node('3', 'conflicting native id', '0', [fx.safe])]);
  assert.deepEqual(await containerClonePlan(fx.pack, fx.root), []);
  await fx.put(fx.safeNodes);
  await fs.appendFile(fx.source, 'the installed source changed');
  assert.deepEqual(await containerClonePlan(fx.pack, fx.root), []);
});

test('V2 resolves all four unique drawers of one native filing cabinet; unsafe assemblies never qualify', async t => {
  const fx = await proofFixture(t);
  const filing = '578f87b7245977356274f2cd';
  const { node, searchable } = fx;
  const drawers = [4, 1, 3, 2].map(number =>
    node(String(number + 1), `card_file_box_0${number}`, '1',
      [searchable(`drawer-${number}`, filing, String(number + 9))]));
  await fx.put([node('1', 'card_file (1)', '0'), ...drawers]);
  assert.deepEqual((await containerClonePlan(fx.pack, fx.root))[0]?.children,
    [1,2,3,4].map(number => ({ donorId: `drawer-${number}`, template: filing })));
  await fx.put([node('1', 'card_file (1)', '0'), ...drawers.slice(0,3)]);
  assert.deepEqual(await containerClonePlan(fx.pack, fx.root), []);
  await fx.put([node('1', 'card_file (1)', '0'), ...drawers, node('6', 'vehicle trunk', '1', [{ script: 'Trunk' }])]);
  assert.deepEqual(await containerClonePlan(fx.pack, fx.root), []);
  await fx.put([node('1', 'card_file (1)', '0'), node('2', 'card_file_box_01', '1', [searchable('fake-drawer', filing)])]);
  assert.deepEqual(await containerClonePlan(fx.pack, fx.root), []);
});

test('V2 accepts only an installed, resolved replacement environment and its exact extracted scene', async t => {
  const fx = await proofFixture(t, { variant: true });
  await fx.put(fx.safeNodes);
  assert.deepEqual(await containerClonePlan(fx.pack, fx.root), []);
  const opts = { variant: fx.verified };
  const [row] = await containerClonePlan(fx.pack, fx.root, opts);
  assert.equal(row.sceneName, 'TestNew');
  assert.deepEqual(await containerClonePlan(fx.pack, fx.root, { variant: { ...fx.verified, loadable: false } }), []);
  assert.deepEqual(await containerClonePlan(fx.pack, fx.root, { variant: { ...fx.verified,
    replacement: { ...fx.verified.replacement, bundles: [] } } }), []);
  await fx.writeManifest({ ...fx.manifest, complete: false });
  assert.deepEqual(await containerClonePlan(fx.pack, fx.root, opts), []);
});


test('supply crate choices retain verified donor identity and publish the matching native loot template', async t => {
  const fx = await proofFixture(t);
  const med = '5d6fe50986f77449d97f7463', tech = '5d6fd45b86f774317075ed43', ration = '5d6fd13186f77424ad2a8c69';
  const makeNodes = (root, template = med) => [fx.node('1', root, '0'),
    fx.node('2', 'container_supplyBox_opened_Cap', '1', [fx.searchable('native-crate', template)])];
  await fx.put(makeNodes('container_supplyBox_opened (2)'));
  const original = (await containerClonePlan(fx.pack, fx.root))[0];
  assert.deepEqual(original.children, [{ donorId: 'native-crate', template: med }]);
  const change = (crateType, mode = 'vanilla') => ({ ...fx.pack, addedEnvironment: [{
    ...fx.entry, container: { ...fx.entry.container, crateType, mode }
  }] });
  for (const [type, tpl] of [['medical', med], ['technical', tech], ['ration', ration]]) {
    for (const mode of ['vanilla', 'hybrid', 'custom']) {
      const [plan] = await containerClonePlan(change(type, mode), fx.root);
      assert.deepEqual(plan.children, [{ donorId: 'native-crate', template: med, lootTemplate: tpl }]);
      assert.deepEqual(plan.position, original.position);
      assert.deepEqual(plan.scale, original.scale);
    }
  }
  assert.deepEqual(await containerClonePlan(change('unknown'), fx.root), []);
  await fx.put(makeNodes('scontainer_bag_sport', '578f87a3245977356274f2cb'));
  assert.deepEqual(await containerClonePlan(change('medical'), fx.root), []);
});

