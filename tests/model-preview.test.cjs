const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { contentFixture, write } = require('./content-fixtures.cjs');
const { loadCatalog } = require('../electron/services/catalog.cjs');
const { modelRequest, highest } = require('../electron/services/model-preview.cjs');
const { describeBot } = require('../electron/services/bot-metadata.cjs');
const { BANDAGE } = require('./content-fixtures.cjs');

test('NPC type filters distinguish bosses, PMCs, rogues, raiders, and infected', () => {
  const catalog = { items: new Map() };
  for (const [role, expected] of Object.entries({ bosskilla: 'Bosses', usec: 'PMCs', pmcbear: 'PMCs', assault: 'Scavs', exusec: 'Rogues', pmcbot: 'Raiders', followerbully: 'Guards', sectantpriest: 'Cultists', infectedassault: 'Infected', arenafighterevent: 'Special' })) {
    assert.equal(describeBot(role, {}, catalog).category, expected, role);
  }
});

test('bot catalog exposes role labels and optional base stats without requiring game assets', async () => {
  const fixture = await contentFixture();
  const result = await fixture.service.workspace();
  assert.deepEqual({ name: result.catalog.bots[0].name, category: result.catalog.bots[0].category, health: result.catalog.bots[0].health }, { name: 'Scav', category: 'Scavs', health: null });
  assert.equal(result.catalog.bots[0].equipment[0].slot, 'Headwear');
});

test('preview requests use installed appearance pools, omit rare equipment, and reject unknown roles', async () => {
  const fixture = await contentFixture();
  const windows = path.join(fixture.installation, 'EscapeFromTarkov_Data', 'StreamingAssets', 'Windows');
  await write(path.join(windows, 'Windows.json'), {});
  const appearance = {};
  for (const [part, id] of [['body', 'body-id'], ['feet', 'feet-id'], ['head', 'head-id']]) {
    appearance[id] = { _props: { Prefab: { path: `assets/${part}.bundle` } } };
    await write(path.join(windows, `assets/${part}.bundle`), {});
  }
  await write(path.join(fixture.db, 'templates', 'customization.json'), appearance);
  await write(path.join(fixture.db, 'bots', 'types', 'assault.json'), { appearance: { body: { 'body-id': 1 }, feet: { 'feet-id': 1 }, head: { 'head-id': 1 } }, chances: { equipment: { Headwear: 10 } } });
  const catalog = await loadCatalog(fixture.installation, true);
  const request = await modelRequest(catalog, 'assault');
  assert.deepEqual(request.request.parts.map(p => p.part), ['body', 'feet', 'head']);
  assert.equal(request.key, (await modelRequest(catalog, 'assault')).key);
  assert.equal(highest({ a: 0, b: 4, c: 10 }), 'c');
  await assert.rejects(modelRequest(catalog, '../assault'), /Select a bot/);
  assert.deepEqual((await fs.readdir(windows)).sort(), ['Windows.json', 'assets'], 'Preparing a preview does not write into the game');
  appearance['head-id']._props.Prefab.path = '../outside.bundle';
  await write(path.join(fixture.db, 'templates', 'customization.json'), appearance);
  await assert.rejects(modelRequest(catalog, 'assault'), /Invalid game asset/);
});

test('equipment overrides replace the inherited wearable preview without changing stock pools', async () => {
  const f=await contentFixture(),windows=path.join(f.installation,'EscapeFromTarkov_Data','StreamingAssets','Windows');
  await write(path.join(windows,'Windows.json'),{});const customization={};
  for(const part of ['body','feet','head']){customization[part]={_props:{Prefab:{path:`assets/${part}.bundle`}}};await write(path.join(windows,`assets/${part}.bundle`),{});}
  await write(path.join(f.db,'templates','customization.json'),customization);
  const itemsFile=path.join(f.db,'templates','items.json'),items=JSON.parse(await fs.readFile(itemsFile));items[BANDAGE]._props.Prefab={path:'assets/helmet.bundle'};await write(itemsFile,items);await write(path.join(windows,'assets/helmet.bundle'),{});
  await write(path.join(f.db,'bots','types','assault.json'),{appearance:{body:{body:1},feet:{feet:1},head:{head:1}},chances:{equipment:{Headwear:0}},inventory:{equipment:{Headwear:{[BANDAGE]:1}}}});
  const catalog=await loadCatalog(f.installation,true);
  const base=await modelRequest(catalog,'assault'),chosen=await modelRequest(catalog,'assault',{equipment:{Headwear:[BANDAGE]}});
  assert.notEqual(base.key,chosen.key);assert.equal(chosen.request.parts.at(-1).bundle,'assets/helmet.bundle');
  const empty=await modelRequest(catalog,'assault',{equipment:{Headwear:[]}});
  assert.equal(empty.request.parts.some(p=>p.part==='Headwear'),false,'Explicitly empty headwear must not inherit a preview item');
  assert.equal(catalog.bots.get('assault').chances.equipment.Headwear,0);
  await assert.rejects(modelRequest(catalog,'assault',{equipment:{Backpack:[BANDAGE]}}),/compatible equipment/);
});
