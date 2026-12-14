const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { discoverVariants, buildLocations, cacheIdentity } = require('../electron/services/raid-variants.cjs');

// BepInPlugin(guid, name, version) custom attribute blob: prolog then length-prefixed UTF-8 strings.
const pluginBlob = (guid, name, version) => Buffer.concat([Buffer.from([1, 0]),
  ...[guid, name, version].map(value => Buffer.concat([Buffer.from([value.length]), Buffer.from(value)])), Buffer.from([0, 0])]);
const dependencyBlob = guid => Buffer.concat([Buffer.from([1, 0, guid.length]), Buffer.from(guid), Buffer.from([1, 0, 0, 0, 0, 0])]);

async function fakeInstall() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'spt-variants-'));
  const plugins = path.join(root, 'BepInEx', 'plugins');
  const mods = path.join(root, 'SPT_Runtime', 'user', 'mods');
  const write = async (file, data) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, data); };
  await write(path.join(plugins, 'ManimalInterchange', 'ManimalInterchange.dll'), Buffer.concat([Buffer.from('MZ junk'), pluginBlob('com.manimal.interchange', 'Manimal-InterchangeRework', '1.0.10')]));
  await write(path.join(plugins, 'ManimalInterchange', 'bundles', 'a.bundle'), Buffer.alloc(2048));
  await write(path.join(plugins, 'ManimalInterchange', 'interchange-content.json'), JSON.stringify({ Schema: 1, ModVersion: '1.0.10', TargetClientBuild: '0.16.9.40743', Ready: true,
    Scenes: [{ OriginalPath: 'Assets/Content/Locations/Shopping_Mall/Shopping_Mall_2.unity', ReplacementPath: 'Assets/MI/Shopping_Mall_2_MI.unity' }],
    Bundles: [{ Path: 'bundles/a.bundle' }, { Path: 'bundles/missing.bundle' }], ServerFiles: [{ Path: 'db/locations/interchange/base.json' }] }));
  await write(path.join(mods, 'ManimalInterchange', 'ManimalInterchange.Server.dll'), Buffer.from('server'));
  await write(path.join(plugins, 'MapVariants', 'maps.json'), JSON.stringify({ maps: [
    { locationIds: ['interchange'], pluginGuid: 'com.manimal.interchange', displayName: 'Interchange', backportName: 'Manimal' },
    { locationIds: ['lighthouse'], pluginGuid: 'com.manimal.lighthouse', displayName: 'Lighthouse', backportName: 'Manimal' }] }));
  // An event mod that only *depends* on the Lighthouse backport must not count as installing it.
  await write(path.join(plugins, 'Event2026', 'Event.dll'), Buffer.concat([pluginBlob('com.manimal.event2026', 'Event2026', '2.0.0'), dependencyBlob('com.manimal.lighthouse')]));
  await write(path.join(plugins, 'Event2026', 'plugin-data', 'labs', 'event_labs.bundle'), Buffer.alloc(4096));
  await write(path.join(plugins, 'Event2026', 'plugin-data', 'labs', 'labs-layer.json'), JSON.stringify({ hide: [] }));
  await write(path.join(plugins, 'Event2026', 'plugin-data', 'labs', 'extracts.json'), JSON.stringify({ moved: [] }));
  // Same mod, but this area has no layer rules file, so the editor cannot reproduce it.
  await write(path.join(plugins, 'Event2026', 'plugin-data', 'lighthouse', 'event_lighthouse.bundle'), Buffer.alloc(1024));
  return root;
}

test('installed map variants are discovered from real evidence with independent cache identities', async () => {
  const root = await fakeInstall();
  try {
    const { variants, failures } = await discoverVariants(root, '0.16.9.40743');
    assert.deepEqual(failures, []);
    const interchange = variants.filter(entry => entry.mapId === 'interchange');
    assert.equal(interchange.length, 1, 'manifest and registry evidence merge into one environment');
    assert.equal(interchange[0].displayName, 'Manimal Interchange Rework');
    assert.equal(interchange[0].modVersion, '1.0.10');
    assert.equal(interchange[0].compatibility, 'missing-dependency');
    assert.match(interchange[0].diagnostics.join(' '), /1 of 2 declared bundles are missing/);
    assert.equal(interchange[0].loadable, false);
    assert.equal(interchange[0].providers.length, 2);
    assert.equal(interchange[0].cacheId, 'interchange--manimal-interchangerework');
    const lighthouse = variants.find(entry => entry.mapId === 'lighthouse');
    assert.equal(lighthouse.compatibility, 'missing-dependency');
    assert.match(lighthouse.diagnostics[0], /not installed/);
    const labs = variants.find(entry => entry.mapId === 'laboratory');
    assert.equal(labs.kind, 'overlay');
    assert.equal(labs.modVersion, '2.0.0');
    assert.equal(labs.loadable, true);
    assert.match(labs.overlay.hideFile, /labs-layer\.json$/);
    assert.match(labs.overlay.moveFile, /extracts\.json$/);
    assert.equal(labs.overlay.bundles.length, 1);
    const eventLighthouse = variants.find(entry => entry.mapId === 'lighthouse' && entry.kind === 'overlay');
    assert.equal(eventLighthouse.loadable, false);
    assert.equal(eventLighthouse.overlay, undefined);
    const maps = [{ id: 'interchange', scenes: [{ scene: 'a' }] }, { id: 'laboratory', scenes: [{ scene: 'b' }] }, { id: 'newmap', scenes: [] }];
    const locations = buildLocations(maps, variants);
    const interchangeLocation = locations.find(entry => entry.id === 'interchange');
    assert.equal(interchangeLocation.variants[0].id, 'original', 'the original environment stays first and independently selectable');
    assert.equal(interchangeLocation.variants[0].loadable, true);
    assert.equal(interchangeLocation.variants[0].cacheId, 'interchange');
    assert.equal(locations.some(entry => entry.id === 'lighthouse'), false, 'variants never create a location that discovery did not find');
    const unknown = locations.find(entry => entry.id === 'newmap');
    assert.equal(unknown.available, false);
    assert.equal(unknown.x, null);
    assert.equal(cacheIdentity('bigmap', 'original'), 'bigmap');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('Manimal Labs Boiler occupies the Standard slot, never the Halloween slot', async () => {
  const root = await fakeInstall();
  try {
    const pluginDir = path.join(root, 'BepInEx', 'plugins', 'Manimal-LabsBoiler');
    const client = path.join(pluginDir, 'ManimalLabsBoiler.dll');
    const bundle = path.join(pluginDir, 'manimal_labs_boiler.bundle');
    const office = 'Assets/Content/Locations/Laboratory/Laboratory_Office_Above_Boiler_Room_floor_1.unity';
    const map = { id: 'laboratory', scenes: [{ scene: office }, { scene: 'native-lab-power.unity' }] };
    const choices = async () => {
      const result = await discoverVariants(root, '4.1.6-RELEASE');
      assert.deepEqual(result.failures, []);
      return buildLocations([map], result.variants)[0].variants;
    };
    const without = await choices();
    assert.deepEqual(without.map(entry => entry.id), ['original', 'event2026-labs']);
    await fs.mkdir(pluginDir);
    await fs.writeFile(client, pluginBlob('com.manimal.labsboiler', 'Manimal-LabsBoiler', '2.0.1'));
    assert.deepEqual((await choices()).map(entry => entry.id), ['original', 'event2026-labs'], 'No bundle: vanilla Standard remains');
    await fs.writeFile(bundle, Buffer.alloc(2048));
    const installed = await choices();
    assert.deepEqual(installed.map(entry => entry.id), ['manimal-labsboiler', 'event2026-labs']);
    assert.equal(installed[0].cacheId, 'laboratory--manimal-labsboiler');
    assert.equal(installed[0].modVersion, '2.0.1');
    assert.deepEqual(installed[0].replacement.bundles, [bundle]);
    assert.equal(installed[0].replacement.scenes[0].original, office);
    assert.match(installed[0].replacement.scenes[0].replacement, /floor_1_MX\.unity$/);
    assert.deepEqual(installed[1], without[1], 'Halloween definition must be unaffected');
    const mismatch = buildLocations([{ ...map, scenes: [{ scene: 'wrong-office.unity' }] }], installed);
    assert.deepEqual(mismatch[0].variants.map(entry => entry.id), ['original', 'event2026-labs']);
    await fs.unlink(bundle);
    assert.deepEqual((await choices()).map(entry => entry.id), ['original', 'event2026-labs'], 'Removing the mod bundle restores vanilla Standard');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
