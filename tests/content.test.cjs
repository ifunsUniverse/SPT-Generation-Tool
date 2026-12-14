const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { contentFixture, write, BANDAGE } = require('./content-fixtures.cjs');

async function itemDraft(service, name = 'Custom bandage') {
  const { definition } = await service.draft('items');
  return { ...definition, name, description: 'A custom bandage.', cloneFrom: BANDAGE, shortName: 'Custom', price: 1500, overrides: { Weight: .2 } };
}
test('catalog contains only playable handbook items and source properties are readable', async () => {
  const { service } = await contentFixture(); const w = await service.workspace();
  assert.equal(w.catalog.items.length, 2);
  assert.equal(w.status.installed, false);
  assert.equal((await service.itemDetails(BANDAGE)).item.properties.Weight, .1);
  await assert.rejects(service.itemDetails('111111111111111111111111'), /playable item/);
});
test('companion install is repeatable and does not replace generations', async () => {
  const { service, modPath } = await contentFixture();
  assert.equal((await service.install()).status.installed, true);
  const definition = await itemDraft(service);
  await service.save({ kind: 'items', definition, expectedDocumentRevision: 0 });
  const file = path.join(modPath, 'content', 'generations.json'); const before = await fs.readFile(file, 'utf8');
  await service.install(); assert.equal(await fs.readFile(file, 'utf8'), before);
});
test('save writes a stable ID directly to the mod and backs up the previous revision', async () => {
  const { service, modPath } = await contentFixture(); await service.install();
  const draft = await itemDraft(service); const result = await service.save({ kind: 'items', definition: draft, expectedDocumentRevision: 0 });
  assert.equal(result.definition.id, draft.id); assert.equal(result.definition.revision, 1); assert.equal(result.document.revision, 1);
  const saved = JSON.parse(await fs.readFile(path.join(modPath, 'content', 'generations.json'), 'utf8'));
  assert.equal(saved.items[0].name, draft.name); assert.equal((await fs.readdir(path.join(modPath, 'backups'))).length, 1);
  assert.equal(result.status.restartRequired, true);
  const edited = { ...result.definition, name: 'Updated name' };
  const update = await service.save({ kind: 'items', definition: edited, expectedDocumentRevision: 1 });
  assert.equal(update.definition.id, draft.id); assert.equal(update.definition.revision, 2);
  assert.equal((await fs.readdir(path.join(modPath, 'backups'))).length, 2);
});
test('invalid content and stale revisions leave the current file unchanged', async () => {
  const { service, modPath } = await contentFixture(); await service.install();
  const definition = await itemDraft(service); const file = path.join(modPath, 'content', 'generations.json'); const before = await fs.readFile(file, 'utf8');
  for (const changed of [{ cloneFrom: '111111111111111111111111' }, { id: BANDAGE }, { price: NaN }, { overrides: { QuestItem: true } }, { id: '../not-a-path' }, { overrides: { Width: 0 } }, { overrides: { MaxHpResource: 400 } }, { overrides: { effects_health: { Health: 100 } } }]) {
    await assert.rejects(service.save({ kind: 'items', definition: { ...definition, ...changed }, expectedDocumentRevision: 0 }));
    assert.equal(await fs.readFile(file, 'utf8'), before);
  }
  await assert.rejects(service.save({ kind: 'items', definition, expectedDocumentRevision: 3 }), /changed since/);
});
test('concurrent saves cannot silently overwrite one another', async () => {
  const { service } = await contentFixture(); await service.install();
  const a = await itemDraft(service, 'A'), b = await itemDraft(service, 'B');
  const results = await Promise.allSettled([service.save({ kind: 'items', definition: a, expectedDocumentRevision: 0 }), service.save({ kind: 'items', definition: b, expectedDocumentRevision: 0 })]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal((await service.workspace()).document.items.length, 1);
});
test('saved bots and items can be deleted with backups; referenced items and stale requests stay intact',async()=>{
  const {service,modPath}=await contentFixture();await service.install();
  const item=await service.save({kind:'items',definition:await itemDraft(service),expectedDocumentRevision:0});
  const bot=(await service.draft('bots')).definition;Object.assign(bot,{name:'Uses custom bandage',equipment:{Headwear:[item.definition.id]}});
  const savedBot=await service.save({kind:'bots',definition:bot,expectedDocumentRevision:1});
  const file=path.join(modPath,'content','generations.json'),before=await fs.readFile(file,'utf8');
  await assert.rejects(service.remove({kind:'items',id:item.definition.id,expectedRevision:1,expectedDocumentRevision:2}),/Cannot delete/);
  await assert.rejects(service.remove({kind:'bots',id:savedBot.definition.id,expectedRevision:1,expectedDocumentRevision:1}),/changed since/);
  assert.equal(await fs.readFile(file,'utf8'),before);
  const removedBot=await service.remove({kind:'bots',id:savedBot.definition.id,expectedRevision:1,expectedDocumentRevision:2});
  assert.equal(removedBot.document.bots.length,0);assert.equal(removedBot.document.revision,3);
  const removedItem=await service.remove({kind:'items',id:item.definition.id,expectedRevision:1,expectedDocumentRevision:3});
  assert.equal(removedItem.document.items.length,0);assert.equal(removedItem.document.revision,4);
  assert.equal((await service.workspace()).document.items.length,0);
  assert.equal((await fs.readdir(path.join(modPath,'backups'))).length,4);
});
test('custom item references work across traders and quests; cycles and missing references fail', async () => {
  const { service } = await contentFixture(); await service.install();
  const item = await service.save({ kind: 'items', definition: await itemDraft(service), expectedDocumentRevision: 0 });
  const trader = (await service.draft('traders')).definition;
  Object.assign(trader, { name: 'My Trader', description: 'Custom', nickname: 'Custom', offers: [{ itemId: item.definition.id, price: 2000, stock: 10, loyaltyLevel: 1, questId: '' }] });
  const t = await service.save({ kind: 'traders', definition: trader, expectedDocumentRevision: 1 });
  assert.match(t.definition.offers[0].id, /^[a-f0-9]{24}$/);
  const quest = (await service.draft('quests')).definition;
  Object.assign(quest, { name: 'My Task', description: 'Task', traderId: trader.id, objectives: [{ type: 'handover', itemId: item.definition.id, count: 1, foundInRaid: true, location: '' }], rewardItems: [{ itemId: item.definition.id, count: 1 }] });
  const q = await service.save({ kind: 'quests', definition: quest, expectedDocumentRevision: 2 });
  await assert.rejects(service.save({ kind: 'quests', definition: { ...q.definition, previousQuestId: q.definition.id }, expectedDocumentRevision: 3 }), /previous quest/);
  await assert.rejects(service.save({ kind: 'traders', definition: { ...t.definition, offers: [{ ...t.definition.offers[0], itemId: '999999999999999999999999' }] }, expectedDocumentRevision: 3 }), /unavailable/);
});
test('traders and quests delete only after dependent quests are removed', async () => {
  const { service } = await contentFixture(); await service.install();
  const trader = (await service.draft('traders')).definition;
  Object.assign(trader, { name: 'Quest Trader', nickname: 'Quest Trader' });
  const savedTrader = await service.save({ kind: 'traders', definition: trader, expectedDocumentRevision: 0 });
  const first = (await service.draft('quests')).definition;
  Object.assign(first, { name: 'First', traderId: trader.id, objectives: [{ type: 'survive', count: 1, location: '' }] });
  const savedFirst = await service.save({ kind: 'quests', definition: first, expectedDocumentRevision: 1 });
  const second = (await service.draft('quests')).definition;
  Object.assign(second, { name: 'Second', traderId: trader.id, previousQuestId: first.id, objectives: [{ type: 'survive', count: 1, location: '' }] });
  const savedSecond = await service.save({ kind: 'quests', definition: second, expectedDocumentRevision: 2 });
  await assert.rejects(service.remove({ kind: 'traders', id: trader.id, expectedRevision: 1, expectedDocumentRevision: 3 }), /Cannot delete/);
  await assert.rejects(service.remove({ kind: 'quests', id: first.id, expectedRevision: 1, expectedDocumentRevision: 3 }), /Cannot delete/);
  await service.remove({ kind: 'quests', id: second.id, expectedRevision: savedSecond.definition.revision, expectedDocumentRevision: 3 });
  await service.remove({ kind: 'quests', id: first.id, expectedRevision: savedFirst.definition.revision, expectedDocumentRevision: 4 });
  const removedTrader = await service.remove({ kind: 'traders', id: trader.id, expectedRevision: savedTrader.definition.revision, expectedDocumentRevision: 5 });
  assert.equal(removedTrader.document.traders.length, 0);
  assert.equal(removedTrader.document.quests.length, 0);
});
test('bot chance validation prevents overlapping pools over 100 percent', async () => {
  const { service } = await contentFixture(); await service.install();
  const a = (await service.draft('bots')).definition; Object.assign(a, { name: 'Scav A', chance: 80 });
  await service.save({ kind: 'bots', definition: a, expectedDocumentRevision: 0 });
  const b = (await service.draft('bots')).definition; Object.assign(b, { name: 'Scav B', chance: 30, locations: ['woods'] });
  await assert.rejects(service.save({ kind: 'bots', definition: b, expectedDocumentRevision: 1 }), /exceed 100/);
});

test('cleared equipment slots persist as empty overrides, distinct from inherited equipment',async()=>{
  const {service}=await contentFixture();await service.install();const bot=(await service.draft('bots')).definition;
  Object.assign(bot,{name:'No headwear',equipment:{Headwear:[]}});
  const saved=await service.save({kind:'bots',definition:bot,expectedDocumentRevision:0});
  assert.deepEqual((await service.workspace()).document.bots[0].equipment,{Headwear:[]});
  await assert.rejects(service.save({kind:'bots',definition:{...saved.definition,equipment:{UnknownSlot:[]}},expectedDocumentRevision:1}),/Invalid equipment/);
  saved.definition.equipment={};await service.save({kind:'bots',definition:saved.definition,expectedDocumentRevision:1});
  assert.deepEqual((await service.workspace()).document.bots[0].equipment,{});
});
test('corrupt generation files and foreign mod folders are never overwritten', async () => {
  const a = await contentFixture(); await a.service.install();
  const file = path.join(a.modPath, 'content', 'generations.json'); await fs.writeFile(file, '{broken');
  await assert.rejects(a.service.workspace(), /could not be loaded/);
  await assert.rejects(a.service.save({ kind: 'items', definition: await itemDraft(a.service), expectedDocumentRevision: 0 }));
  assert.equal(await fs.readFile(file, 'utf8'), '{broken');
  const b = await contentFixture(); await fs.mkdir(b.modPath); await fs.writeFile(path.join(b.modPath, 'someone-elses-mod.txt'), 'owned');
  await assert.rejects(b.service.install(), /ownership manifest/);
});
test('tampered companion binaries are detected and repaired without losing content', async () => {
  const { service, modPath } = await contentFixture(); await service.install();
  await fs.writeFile(path.join(modPath, 'SPT.Generation.dll'), 'tampered');
  assert.equal((await service.workspace()).status.installed, false);
  await assert.rejects(service.save({ kind: 'items', definition: await itemDraft(service), expectedDocumentRevision: 0 }), /repair/);
  await service.install(); assert.equal((await service.workspace()).status.installed, true);
});

test('older companions require an update before saving and preserve saved content on upgrade', async () => {
  const { service, bundle, modPath } = await contentFixture(); await service.install();
  const definition = await itemDraft(service); await service.save({ kind: 'items', definition, expectedDocumentRevision: 0 });
  const file = path.join(modPath, 'content', 'generations.json'), before = await fs.readFile(file, 'utf8');
  const bytes = Buffer.from('updated companion with clothing support');
  await fs.writeFile(path.join(bundle, 'SPT.Generation.dll'), bytes);
  await write(path.join(bundle, 'loader-manifest.json'), { modGuid: 'com.sptgeneration.server', version: '0.2.1', sha256: require('node:crypto').createHash('sha256').update(bytes).digest('hex') });
  const status = (await service.workspace()).status;
  assert.equal(status.installed, false); assert.equal(status.updateRequired, true);
  await assert.rejects(service.save({ kind: 'items', definition, expectedDocumentRevision: 1 }), /repair/);
  await service.install(); assert.equal((await service.workspace()).status.installed, true);
  assert.equal(await fs.readFile(file, 'utf8'), before);
});

test('trader availability switches persist without changing its stable ID or offers', async () => {
  const { service } = await contentFixture();
  await service.install();
  const trader = (await service.draft('traders')).definition;
  Object.assign(trader, { name: 'Fixture trader', nickname: 'Fixture', enabled: true });
  const saved = await service.save({ kind: 'traders', definition: trader, expectedDocumentRevision: 0 });
  const disabled = await service.save({ kind: 'traders', definition: { ...saved.definition, enabled: false }, expectedDocumentRevision: 1 });
  assert.equal(disabled.definition.id, trader.id);
  assert.equal(disabled.definition.enabled, false);
  assert.deepEqual(disabled.definition.offers, saved.definition.offers);
  const reloaded = await service.workspace();
  assert.equal(reloaded.document.traders[0].enabled, false);
  await assert.rejects(service.save({ kind: 'traders', definition: { ...disabled.definition, enabled: 'off' }, expectedDocumentRevision: 2 }), /availability/);
});

test('a locked server DLL leaves the old manifest and saved generations intact and can be retried', async t => {
  const { service, modPath, bundle } = await contentFixture();
  await service.install();
  const marker = path.join(modPath, 'loader-manifest.json');
  const target = path.join(modPath, 'SPT.Generation.dll');
  const generations = path.join(modPath, 'content', 'generations.json');
  const saved = await fs.readFile(generations);
  const oldMarker = await fs.readFile(marker);
  const oldDll = await fs.readFile(target);
  const updated = Buffer.from('new mock companion, not executable');
  const digest = require('node:crypto').createHash('sha256').update(updated).digest('hex');
  await fs.writeFile(path.join(bundle, 'SPT.Generation.dll'), updated);
  await write(path.join(bundle, 'loader-manifest.json'), { ...JSON.parse(oldMarker), version: '0.2.1', sha256: digest });
  const rename = fs.rename;
  const locked = t.mock.method(fs, 'rename', async (from, to) => {
    if (to === target) throw Object.assign(new Error('Windows sharing failure'), { code: 'EPERM' });
    return rename(from, to);
  });
  await assert.rejects(service.install(), /Close the SPT server/);
  assert.deepEqual(await fs.readFile(marker), oldMarker);
  assert.deepEqual(await fs.readFile(target), oldDll);
  assert.deepEqual(await fs.readFile(generations), saved);
  assert.equal((await fs.readdir(modPath)).some(name => name.endsWith('.tmp')), false);
  locked.mock.restore();
  assert.equal((await service.install()).status.installed, true);
  assert.deepEqual(await fs.readFile(target), updated);
  assert.deepEqual(await fs.readFile(generations), saved);
});
