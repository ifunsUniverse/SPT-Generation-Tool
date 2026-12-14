const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const manifest = process.env.BLOCKER_TEST_MANIFEST || path.join(root, '.test-output', 'raid-0234-factory', 'manifest.json');
const exe = path.join(root, 'raid-viewer-unity', 'Build', 'SPT-Raid-Viewer.exe');
const port = 47923;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function command(input) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ port, host: '127.0.0.1' });
    let buffer = '';
    socket.on('error', reject);
    socket.setTimeout(3000, () => socket.destroy(new Error('Viewer command timed out')));
    socket.on('connect', () => socket.write(JSON.stringify(input) + '\n'));
    socket.on('data', chunk => {
      buffer += chunk;
      if (!buffer.includes('\n')) return;
      socket.destroy();
      try { resolve(JSON.parse(buffer.split('\n')[0])); } catch (error) { reject(error); }
    });
  });
}

async function until(label, matches, timeout = 90000) {
  const stop = Date.now() + timeout;
  let last;
  while (Date.now() < stop) {
    try { last = await command({ action: 'status' }); } catch { last = null; }
    if (last?.state === 'error') throw Error(last.message);
    if (last && matches(last)) return last;
    await wait(200);
  }
  throw Error(label + ' timed out: ' + JSON.stringify(last));
}

(async () => {
  const cache = JSON.parse(await fs.readFile(manifest, 'utf8'));
  const scene = cache.scenes.find(row => /boiler.*_MX/i.test(row.name)) ??
    cache.scenes.find(row => row.index === 527);
  assert(scene?.metadata, 'A scene with native collider metadata is needed.');
  const index = JSON.parse(await fs.readFile(scene.metadata, 'utf8'));
  const source = index.objects.find(obj => obj.components?.some(part =>
    part.type === 'BoxCollider' && !part.isTrigger && part.size?.some(axis => axis > 0)));
  assert(source, 'A real BoxCollider is needed to focus the nearby scan.');
  const viewer = spawn(exe, ['-batchmode','-logFile',path.join(root,'.test-output','blocker-switch-smoke.log')], {
    cwd: path.dirname(exe), windowsHide: true, stdio: 'ignore',
    env: { ...process.env, SPT_RAID_VIEWER_PORT: String(port) }
  });
  try {
    await until('startup', state => state.ok, 30000);
    assert.equal((await command({action:'load',path:manifest})).ok,true);
    const start = await until('map load', state => state.state === 'loaded');
    assert.equal(start.blockerOutlinesVisible,false);
    assert.equal(start.blockerResults,0);
    const chosen = await command({action:'native-select',id:scene.index+':'+source.transform});
    assert.equal(chosen.nativeSelectedKey,scene.index+':'+source.transform);
    await command({action:'native-focus'});
    await command({action:'scene-scan'});
    await command({action:'blocker-visibility',kind:'show'});
    const enabled = await until('first enable finds blockers', state =>
      !state.blockerScanRunning && state.blockerOutlinesVisible && state.blockerActiveOutlines > 0);
    assert.equal(enabled.sceneScanActive,true);
    const hidden = await command({action:'blocker-visibility',kind:'hide'});
    assert.equal(hidden.blockerOutlinesVisible,false);
    assert.equal(hidden.blockerActiveOutlines,0);
    assert.equal(hidden.blockerResults,enabled.blockerResults);
    assert.equal(hidden.sceneScanActive,true);
    const shown = await command({action:'blocker-visibility',kind:'show'});
    assert.equal(shown.blockerOutlinesVisible,true);
    assert.equal(shown.blockerActiveOutlines,enabled.blockerActiveOutlines);
    assert.equal(shown.blockerScanMs,enabled.blockerScanMs,'Showing existing results should not rescan');
    const cleared = await command({action:'blocker-clear'});
    assert.equal(cleared.blockerResults,0);
    assert.equal(cleared.blockerOutlinesVisible,false);
    console.log('PASS blocker outlines on real scene', JSON.stringify({scene:scene.name,results:enabled.blockerResults,outlines:enabled.blockerActiveOutlines}));
  } finally { viewer.kill(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
