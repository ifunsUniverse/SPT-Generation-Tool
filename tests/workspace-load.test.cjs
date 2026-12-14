const test = require('node:test');
const assert = require('node:assert/strict');
const { armorInfo } = require('../electron/services/armor-info.cjs');
const { contentFixture, BANDAGE, write } = require('./content-fixtures.cjs');
const path = require('node:path');

test('armor indexing preserves class, ID ordering, ancestry, and per-filter exclusions', () => {
  const plate = (parent, armorClass, MaxDurability) => ({
    _type: 'Item', _parent: parent, _props: { armorClass, MaxDurability }
  });
  const templates = {
    highB: plate('upper', 6, 88), highA: plate('upper', 6, 58),
    mid: plate('plates', 5, 40), experimental: plate('upper', 7, 90),
    upper: { _parent: 'plates' }, plates: { _parent: 'upper' }
  };
  const slot = (...filters) => ({ _props: { filters } });
  const item = (...Slots) => ({ properties: { MaxDurability: 10, Slots } });
  const basic = item(slot({ Filter: ['plates'] }));
  const excluded = item(slot({ Filter: ['plates'], ExcludedFilter: ['highA', 'highB'] }));
  const alternate = item(slot({ Filter: ['plates'], ExcludedFilter: ['upper'] }, { Filter: ['highB'] }));
  const none = item(slot({ Filter: ['unknown'] }));
  armorInfo({templates,items:new Map(Object.entries({basic,excluded,alternate,none}))});
  assert.equal(basic.durabilityMax, 68);
  assert.equal(excluded.durabilityMax, 50);
  assert.equal(alternate.durabilityMax, 98);
  assert.equal(none.durabilityMax, undefined);
});

test('opening the shell defers only native-pool lookup, while saves still validate it', async () => {
  const fixture = await contentFixture(true);
  await fixture.service.install();
  const target = path.join(fixture.modPath, 'content', 'generations.json');
  const { document } = await fixture.service.workspace();
  const { definition } = await fixture.service.draft('items');
  // The draft API normally receives a source ID from the UI.
  definition.cloneFrom = BANDAGE;
  definition.name = 'Bandage pool fixture'; definition.shortName = 'Bandage';
  definition.lootDistribution = {
    enabled:true,mode:'source',looseLoot:true,containerLoot:false,chancePercent:15,
    maps:['woods'],containers:[]
  };
  await write(target, {...document, items:[{...definition,revision:1}]});
  const quick = await fixture.service.workspace({deferLootPools:true});
  assert.equal(quick.document.items[0].name,definition.name);
  await assert.rejects(fixture.service.workspace(), /No eligible loot pools/);
  await assert.rejects(fixture.service.save({kind:'items',definition:{...definition,revision:1},expectedDocumentRevision:document.revision}), /No eligible loot pools/);
  definition.lootDistribution.chancePercent = -1;
  await write(target, {...document, items:[{...definition,revision:1}]});
  await assert.rejects(fixture.service.workspace({deferLootPools:true}), /Loot chance/);
});
