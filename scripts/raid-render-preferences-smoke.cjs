
'use strict';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const net = require('node:net');
const path = require('node:path');
const exe = path.resolve(process.env.SPT_TEST_VIEWER || 'raid-viewer-unity/Build/SPT-Raid-Viewer.exe');
const profile = randomUUID().replaceAll('-', '');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
function request(port, kind, progress = 0) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1');
    let pending = '';
    socket.setTimeout(2000, () => socket.destroy(new Error('Viewer timed out')));
    socket.on('error', reject);
    socket.on('connect', () => socket.write(JSON.stringify({ action: 'render-preference-test', kind, progress }) + '\n'));
    socket.on('data', chunk => {
      pending += chunk; if (!pending.includes('\n')) return;
      socket.destroy();
      try { const reply = JSON.parse(pending.split('\n')[0]); assert.equal(reply.ok, true, reply.message); resolve(reply); } catch (err) { reject(err); }
    });
  });
}
async function session(port, forced, using) {
  const player = spawn(exe, ['-screen-fullscreen', '0', '-logFile', path.join(path.dirname(exe), 'prefs-' + port + '.log')], {
    cwd: path.dirname(exe), stdio: 'ignore', windowsHide: true,
    env: { ...process.env, SPT_RAID_VIEWER_PORT: String(port), SPT_RAID_VIEWER_TEST_INPUT: '1',
      SPT_GEN_RENDER_TEST_PROFILE: profile, SPT_RAID_VIEWER_FORCE_BALANCED: forced ? '1' : '' }
  });
  const closed = once(player, 'exit');
  try {
    const start = Date.now();
    while (true) {
      try { await request(port, 'read'); break; }
      catch (err) { if (player.exitCode !== null || Date.now() - start > 30000) throw err; await delay(150); }
    }
    await using((kind, value) => request(port, kind, value));
  } finally { player.kill(); await closed; }
}
(async () => {
  await session(47959, false, async ask => {
    const initial = await ask('read');
    assert.equal(initial.fpsPreference, 0);
    assert.equal(initial.fpsCap, [45,90,144][initial.objects]);
    assert.equal(initial.adaptiveFpsGoal, [42,75,110][initial.objects]);
    assert.equal(initial.progress, [500,1200,2500][initial.objects]);
    assert.equal(initial.detailAuto,true); assert.equal(initial.detailRenderDistance,[180,300,700][initial.objects]);
    const full=await ask("detail",0); assert.equal(full.detailAuto,false); assert.equal(full.detailRenderDistance,0);
    assert.equal((await ask('preset', 0)).progress, 500);
    assert.equal((await ask('read')).fpsCap, 45);
    assert.equal((await ask('preset', 1)).fpsCap, 90);
    assert.equal((await ask('preset', 2)).fpsCap, 144);
    assert.equal((await ask('fps', 150)).fpsCap, 150);
    assert.equal((await ask('distance', 777)).progress, 777);
    assert.equal((await ask('aa', 4)).meshes, 4);
    const switched = await ask('preset', 2);
    assert.equal(switched.progress, 777); assert.equal(switched.meshes, 4); assert.equal(switched.fpsCap, 150);
    await delay(950); // Let delayed persistence finish, then kill the process like Electron disposal.
  });
  await session(47960, true, async ask => {
    const restored = await ask('read');
    assert.equal(restored.objects, 1); assert.equal(restored.progress, 777); assert.equal(restored.meshes, 4);
    assert.equal(restored.detailAuto,false); assert.equal(restored.detailRenderDistance,0);
    assert.equal(restored.fpsPreference,150); assert.equal(restored.fpsCap,150);
  });
  await session(47961, false, async ask => {
    try {
      const restored = await ask('read');
      assert.equal(restored.objects, 2); assert.equal(restored.progress, 777); assert.equal(restored.meshes, 4);
      assert.equal(restored.fpsCap,150); assert.equal((await ask("fps", 0)).fpsCap,144);
      const auto=await ask("detail",-1); assert.equal(auto.detailAuto,true); assert.equal(auto.detailRenderDistance,700);
    } finally { await ask('clear'); }
  });
  console.log('PASS: distance and AA survived process termination, forced Balanced, and relaunch; saved preset remained intact.');
})().catch(error => { console.error(error); process.exitCode = 1; });

