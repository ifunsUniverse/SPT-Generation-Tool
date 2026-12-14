const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const root = path.resolve(__dirname, '..');
const exe = process.env.SPT_TEST_VIEWER || path.join(root, 'raid-viewer-unity/Build/SPT-Raid-Viewer.exe');
const original = path.join(root, '.test-output/raid-0234-factory/manifest.json');
const output = path.join(root, '.test-output/raid-inspector-theme');
const port = 47954;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function call(action, args = {}) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1'); let buffer = '';
    socket.setTimeout(9000, () => socket.destroy(new Error(action + ' timed out')));
    socket.on('connect', () => socket.write(JSON.stringify({ action, ...args }) + '\n'));
    socket.on('data', bytes => {
      buffer += bytes; if (!buffer.includes('\n')) return; socket.destroy();
      try { const result = JSON.parse(buffer.split('\n')[0]); assert.equal(result.ok, true, result.message || action); resolve(result); } catch (e) { reject(e); }
    });
    socket.on('error', reject);
  });
}
async function until(label, fn, timeout = 35000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try { const result = await fn(); if (result) return result; } catch {}
    await sleep(200);
  }
  throw new Error('Timed out: ' + label);
}
async function shoot(name) {
  await sleep(400);
  const file = path.join(output, name + '.png');
  await call('screenshot', { path: file }); await until(name, () => fs.existsSync(file) && fs.statSync(file).mtimeMs > Date.now() - 8000, 9000);
}
(async () => {
  fs.mkdirSync(output, { recursive: true });
  const map = JSON.parse(fs.readFileSync(original, 'utf8'));
  const doorScene = map.scenes.find(s => s.index === 530);
  const propScene = map.scenes.find(s => s.index === 533);
  const doorMeta = JSON.parse(fs.readFileSync(doorScene.metadata, 'utf8'));
  const propMeta = JSON.parse(fs.readFileSync(propScene.metadata, 'utf8'));
  const door = doorMeta.objects.find(o => o.components?.some(c => c.door?.operatable && c.door?.keyId));
  const crate = propMeta.objects.find(o => /^container_supplyBox_opened_Cap$/i.test(o.name) && o.components?.some(c => c.script === 'LootableContainer'));
  assert.ok(door && crate, 'Factory fixtures need native door and supply crate');
  const manifest = path.join(output, 'map.json');
  fs.writeFileSync(manifest, JSON.stringify({ ...map, scenes: [doorScene, propScene] }));
  const log = path.join(output, 'viewer.log');
  const player = spawn(exe, ['-popupwindow','-screen-width','1280','-screen-height','900','-logFile',log], {
    cwd: path.dirname(exe), windowsHide: true, stdio: 'ignore', env: { ...process.env, SPT_RAID_VIEWER_PORT: String(port), SPT_RAID_VIEWER_TEST_INPUT: "1" }
  });
  try {
    await until('Unity starts', () => call('status'));
    await call('load', { path: manifest });
    await until('Factory scene subset loads', async () => (await call('status')).state === 'loaded', 90000);
    if (process.env.SPT_TEST_SCENE_SHORTCUTS === '1') {
      const press = kind => call('scene-shortcut-test',{kind});
      await call('interaction-mode',{kind:'placement'});
      assert.equal((await press('F5')).interactionMode,'environment');
      assert.equal((await press('F5')).interactionMode,'placement');
      const start = await press('F6');
      assert.equal(start.interactionMode,'environment'); assert.equal(start.sceneScanActive,true);
      assert.equal((await press('F7')).sceneScanActive,false);
      assert.equal((await press('F6')).sceneScanActive,true);
      const placement = await press('F5');
      assert.equal(placement.interactionMode,'placement'); assert.equal(placement.sceneScanActive,false);
      await call('pause-menu');
      assert.equal((await press('F5')).interactionMode,'placement');
      await call('pause-menu',{kind:'close'});
      console.log('PASS: F5 switched both ways and stopped scan on return to Placement; F6/F7 and modal guard passed.');
    }
    const group = { id: randomUUID(), name: 'Workshop rotation', type: 'placement', mapId: 'factory4_day', enabled: true, probability: 70 };
    const pool = ['5c0530ee86f774697952d952', '544fb25a4bdc2dfb738b4567'];
    const base = { schemaVersion: 1, id: randomUUID(), name: 'Inspector theme fixture', mapId: 'factory4_day', groups: [group], points: [] };
    const point = (name, kind, position, extra={}) => ({ id: randomUUID(), name, kind, enabled: true, position, rotation: [0,0,0], scale: [1,1,1], probability: 70, ...extra });
    const loot = point('Workbench supplies','loot',[0,2,0],{ placementGroupId:group.id, placementWeight: 2, gravity: false, minQuantity:1, maxQuantity:2, itemPool:pool.map((sourceId,i)=>({sourceId,weight: i===0?3:2,enabled:i===0})), sourceId:pool[0] });
    const zone = point('Workshop patrol','zone',[1,2,0],{ dimensions:[5,3,6], behavior:{preset:'patrol',speed:'walk',idleMin:1,idleMax:3,maxExcursion:4,returnToZone:true,leaveForCombat:false,resumeAfterCombat:true}});
    const bot = point('Workshop lookout','bot',[2,2,0],{ sourceId:'assault',difficulty:'normal',zoneId:zone.id });
    base.points.push(loot,zone,bot);
    await call('catalog-snapshot',{ payload:JSON.stringify({ items:[{id:pool[0],name:'LEDX Skin Transilluminator'},{id:pool[1],name:'Aseptic bandage'}],bots:[{id:'assault',name:'Scav'},{id:'pmcBot',name:'Raider'}],categories:[] })});
    for (const item of base.points) await call('marker',{...item,scale:item.dimensions || item.scale});
    const select = id => call('pack-snapshot',{payload:JSON.stringify({...base,selectedId:id})});
    await select(loot.id); await shoot('01-loot-placement');
    await call('inspector-tab',{kind:'pool'}); await shoot('02-loot-pool');
    await select(bot.id); await shoot('03-bot-spawn');
    await select(zone.id); await shoot('04-activity-zone');
    const light = await call('light-create',{kind:'spot'}); assert.ok(light.selectedAuthoredLightId);
    await shoot('05-spot-light');
    const nativeDoor = await call('native-select',{id:doorScene.index+':'+door.transform});
    assert.ok(nativeDoor.nativeSelectedKey); await shoot('06-native-door');
    const clone = await call('container-clone',{id:propScene.index+':'+crate.transform});
    assert.equal(clone.addedSelectedContainer,1);
    if (process.env.SPT_TEST_ADDED_CHANCE === '1') {
      const entries = events => events.filter(event => event.id === clone.selectedAddedId && /^environment-(add|set)$/.test(event.action)).map(event => JSON.parse(event.value));
      assert.equal(entries((await call('drain')).events).at(-1).spawnChance,100);
      for (const chance of [0, 45]) {
        await call('added-spawn-chance-test',{progress:chance});
        assert.equal(entries((await call('drain')).events).at(-1).spawnChance,chance);
      }
    }
    await shoot('07-cloned-crate');
    if (process.env.SPT_TEST_CONTAINER_POOL === '1') {
      const poolCommand = (kind,args={}) => call('container-pool-test',{kind,...args});
      assert.equal((await poolCommand('pool')).sceneScanActive,false,'Vanilla has no Loot Pool tab');
      assert.equal((await poolCommand('mode',{name:'hybrid'})).state,'hybrid');
      assert.equal((await poolCommand('pool')).sceneScanActive,true);
      await shoot('08-container-loot-empty');
      assert.equal((await poolCommand('browse')).pauseOpen,true);
      await shoot('09-container-catalog');
      const newPool = JSON.parse((await poolCommand('choose',{payload:[...pool,pool[0],'invalid'].join(',')})).message);
      assert.deepEqual(newPool.items.map(i=>i.sourceId),pool);
      const adjusted = JSON.parse((await poolCommand('weight',{name:pool[0],payload:'12.5'})).message);
      assert.equal(adjusted.items[0].weight,12.5); assert.equal(adjusted.items[0].maxQuantity,3);
      const editEvents = (await call('drain')).events.filter(e=>e.id===clone.selectedAddedId&&e.action==='environment-set');
      assert.equal(JSON.parse(editEvents.at(-1).value).container.items[0].weight,12.5);
      await shoot('10-container-loot-weighted');
      await poolCommand('mode',{name:'vanilla'});
      assert.equal((await poolCommand('pool')).sceneScanActive,false);
      await poolCommand('mode',{name:'custom'});
      const reopened=await poolCommand('pool');
      assert.equal(reopened.sceneScanActive,true); assert.deepEqual(JSON.parse(reopened.message).items,adjusted.items);
      console.log('PASS: Hybrid/Custom tab, shared catalog, dedupe, weights/quantities, and hiding/restoring the pool in Vanilla.');
    }
    const logs = fs.readFileSync(log,'utf8');
    assert.doesNotMatch(logs,/ArgumentException|NullReferenceException|Invalid GUILayout state|Getting control \d+.*group/);
    console.log('PASS: rendered loot placement and pool, bot, zone, light, native door and cloned crate.');
  } finally { player.kill(); }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });

