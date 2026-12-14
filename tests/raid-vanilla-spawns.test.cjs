const test = require('node:test');
const assert = require('node:assert/strict');
const { buildVanillaSpawns, readVanillaSpawns } = require('../electron/services/raid-vanilla-spawns.cjs');
const p = (x,y,z) => ({x,y,z});

test('vanilla loot keeps alternate positions, per-point weights and the forced distinction', () => {
  const template={Id:'group', Position:p(1,2,3), IsGroupPosition:true,
    GroupPositions:[{Name:'same',Weight:1,Position:p(1,2,3)},{Name:'alternate',Weight:2,Position:p(3,2,1)}],
    Items:[{_tpl:'candidate',composedKey:'root'},{_tpl:'other',composedKey:'other'},{_tpl:'attachment',parentId:'root'}]};
  const result=buildVanillaSpawns('map',{spawnpoints:[{probability:.25, template,
    itemDistribution:[{composedKey:{key:'root'},relativeProbability:4}]},{template:{...template,IsContainer:true}}],
    spawnpointsForced:[{template:{Id:'forced', Position:p(0,0,0),Items:[{_tpl:'fixed'}]}}]},null);
  assert.equal(result.hasLoot,true);
  assert.equal(result.hasCharacters,false);
  assert.deepEqual(result.points.map(x=>x.position),[[1,2,3],[3,2,1],[0,0,0]]);
  assert.deepEqual(result.points[1].pool,[{id:'candidate',weight:4}]);
  assert.equal(result.points[1].groupWeight,2);
  assert.equal(result.points[1].probability,.25);
  assert.equal(result.points[2].source,'forced');
});

test('separates bots and player starts, including sides All, and excludes cooperative-only starts', () => {
  const spawn = (Categories,Sides) => ({Categories,Sides,Position:p(0,0,0),Rotation:90});
  const result=buildVanillaSpawns('map',null,{SpawnPointParams:[
    spawn(['Player','Bot'],['Savage']),
    spawn(['Player','BotPmc'],['Savage']),
    spawn(['Player'],['All']),
    spawn(['Player'],['Pmc']),
    spawn(['Bot','BotPmc'],['Savage']),
    spawn(['Coop','Opposite'],['Pmc']),
    {...spawn(['Player'],['Pmc']),Position:[0,0,0]},
  ]});
  assert.deepEqual(result.points.map(x=>x.kind),['ai','aipmc','pmc','pmc','ai','aipmc']);
  assert.ok(result.points.every(x=>x.yaw===90));
  assert.equal(new Set(result.points.map(x=>x.id)).size,result.points.length);
});

test('rejects map IDs outside the SPT database', async () => {
  await assert.rejects(readVanillaSpawns('unused','../other'),/Invalid vanilla spawn map ID/);
});
