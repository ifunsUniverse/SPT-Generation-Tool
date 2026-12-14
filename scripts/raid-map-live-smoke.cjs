// Manual integration check against the configured SPT install and built Unity viewer.
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { createRaidViewer } = require('../electron/services/raid-viewer.cjs');

async function main() {
  const root = path.resolve(__dirname, '..');
  const directory = process.env.SPT_DIR || 'E:\\SPT 4.1.X';
  const mapId = process.argv[2] || 'woods';
  const cacheRoot = process.env.RAID_SMOKE_CACHE || path.join(root, '.test-output', 'raid-map-cache');
  const viewer = createRaidViewer({ load: async () => ({ directory }) }, cacheRoot,
    path.join(root, 'raid-viewer-unity', 'Build', 'SPT-Raid-Viewer.exe'),
    ['python', path.join(root, 'scripts', 'model-reader.py')],
    progress => { if (progress.completedScenes != null && progress.operation === 'Serialized scene cache') console.log(JSON.stringify(progress)); });
  const began = Date.now();
  try {
    const maps = await viewer.discoverMaps();
    const map = maps.find(entry => entry.id === mapId);
    if (!map) throw new Error(`Map ${mapId} was not discovered.`);
    console.log('DISCOVERED', mapId, map.scenes.length, map.cache.status, map.diagnostic);
    await viewer.loadMap(mapId);
    for (let i = 0; i < 1200; i++) {
      await new Promise(resolve => setTimeout(resolve, 1000));
      const state = await viewer.status();
      if (i % 10 === 0 || state.state === 'loaded' || state.state === 'error')
        console.log('STATUS', Math.round((Date.now() - began) / 1000), state.state, state.objects, state.meshes, state.workingSetMB, state.availableMemoryGB, state.message || '');
      if (state.state === 'error' || state.state === 'closed') throw new Error(state.message || `Viewer ${state.state}`);
      if (state.state !== 'loaded') continue;
      if (process.env.RAID_SMOKE_HOLD_MS) await new Promise(resolve => setTimeout(resolve, Number(process.env.RAID_SMOKE_HOLD_MS)));
      const id = randomUUID();
      const placement = await viewer.send({ action: 'marker', id, kind: 'loot', name: 'Map smoke point', position: map.cameraPosition, rotation: [0, 0, 0], scale: [1, 1, 1] });
      if (!placement.ok) throw new Error(placement.message);
      await viewer.send({ action: 'delete-marker', id });
      await viewer.send({ action: 'unload' });
      console.log('PASS', mapId, 'loaded, marker placed and removed, environment unloaded');
      return;
    }
    throw new Error('Map loading timed out.');
  } finally { viewer.dispose(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
