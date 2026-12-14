const test = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs/promises');
const {testDirectory} = require('./fixtures.cjs');
const {createRaidPacks} = require('../electron/services/raid-packs.cjs');

test('quest zones follow the saved pack, not AI zones or the raid-only publication', async () => {
  const root = await testDirectory('raid-quest-zones');
  try {
    const deployed = [];
    const options = {
      catalog: async () => ({catalog:{items:new Map(),bots:new Map(),locations:new Map([['bigmap',{id:'bigmap'}]])}, generations:{}}),
      syncQuestZones: async zones => {deployed.push(structuredClone(zones));return {available:true,restartRequired:true};}
    };
    const make = () => createRaidPacks(path.join(root,'content','raid-editor-packs'),options);
    const service = make();
    const {pack} = await service.create({mapId:'bigmap',name:'Fixture visit pack'});
    const zone = {id:randomUUID(),kind:'quest-zone',questZoneType:'exploration',name:'Workshop entrance',
      position:[4,7,-12],rotation:[0,31,0],scale:[1,1,1],dimensions:[8,2,4],sourceId:'',enabled:true,probability:100};
    pack.points.push(zone);
    await service.save(pack);
    const before = (await service.listQuestZones()).zones[0];
    assert.deepEqual(before.dimensions,[8,2,4]);
    assert.equal(before.triggerId,'sptgen_'+zone.id.replaceAll('-',''));
    assert.equal(before.active,false);
    assert.equal(deployed.length,0);
    const output = await service.saveAndPublish(pack);
    assert.equal(output.publication.ok,true);
    assert.equal(output.publication.questZoneSync.available,true);
    assert.equal(deployed.at(-1)[0].triggerId,before.triggerId);
    assert.deepEqual(JSON.parse(await fs.readFile(output.publication.path,'utf8')).pack.points,[]);
    assert.equal((await make().listQuestZones()).zones[0].active,true);
    assert.equal((await service.setQuestZoneEnabled({id:zone.id,mapId:pack.mapId,packId:pack.id,enabled:false})).zones[0].active,false);
    assert.equal(deployed.at(-1)[0].enabled,false);
    assert.equal((await service.setQuestZoneEnabled({id:zone.id,mapId:pack.mapId,packId:pack.id,enabled:true})).zones[0].active,true);
    const {pack:copy} = await service.duplicate(pack.id,pack.mapId);
    assert.notEqual(copy.points[0].id,zone.id);
    assert.equal((await service.listQuestZones()).zones.find(z=>z.packId===copy.id).active,false);
    pack.points[0].position=[9,8,7];
    await service.save(pack);
    assert.equal((await service.listQuestZones()).zones.find(z=>z.packId===pack.id).active,false);
    assert.deepEqual(deployed.at(-1)[0].position,[4,7,-12]);
    await service.remove(pack.id,pack.mapId);
    assert.deepEqual(deployed.at(-1),[]);
    assert.equal((await service.listQuestZones()).zones.length,1);
  } finally { await fs.rm(root,{recursive:true,force:true}); }
});
