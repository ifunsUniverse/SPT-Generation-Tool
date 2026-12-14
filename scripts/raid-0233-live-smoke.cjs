const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const output = process.env.RAID_SMOKE_OUTPUT ? path.resolve(process.env.RAID_SMOKE_OUTPUT) : path.join(root, '.test-output', 'raid-0233-interchange');
const manifest = path.join(output, 'manifest.json');
const exe = path.join(root, 'raid-viewer-unity', 'Build', 'SPT-Raid-Viewer.exe');
const preview = path.join(root, '.test-output', 'raid-map-cache', 'item-previews', 'c73b92ede05520aa362ddf95', 'item.json');
const port = Number(process.env.RAID_SMOKE_PORT || 47612);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function command(input) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1');
    let reply = '';
    socket.setTimeout(30000);
    socket.on('connect', () => socket.write(JSON.stringify(input) + '\n'));
    socket.on('data', bytes => { reply += bytes; if (reply.includes('\n')) socket.end(); });
    socket.on('end', () => { try { resolve(JSON.parse(reply.trim())); } catch (error) { reject(error); } });
    socket.on('timeout', () => socket.destroy(new Error('Viewer command timed out')));
    socket.on('error', reject);
  });
}

async function until(check, timeoutMs, label) {
  const began = Date.now();
  let last;
  while (Date.now() - began < timeoutMs) {
    try { last = await check(); if (last) return last; }
    catch (error) { last = error.message; }
    await delay(1000);
  }
  throw new Error(`${label} timed out: ${JSON.stringify(last).slice(0, 300)}`);
}

async function run() {
  if (!fs.existsSync(manifest) || !fs.existsSync(exe)) throw new Error('Build or Interchange extraction is missing');
  const mapId = JSON.parse(fs.readFileSync(manifest, 'utf8')).mapId;
  let loadManifest = manifest;
  if (process.env.RAID_INTERIOR_SHOT) {
    const interior = JSON.parse(fs.readFileSync(manifest, 'utf8'));
    interior.mapId = 'interchange-interior-smoke';
    interior.cameraPosition = [-131, 29, -59];
    interior.cameraYaw = 0;
    loadManifest = path.join(output, 'manifest-interior-smoke.json');
    fs.writeFileSync(loadManifest, JSON.stringify(interior));
  }
  const child = spawn(exe, ['-popupwindow', '-screen-width', '1280', '-screen-height', '720', '-logFile', path.join(output, 'viewer-live.log')], {
    cwd: path.dirname(exe), stdio: 'ignore', windowsHide: true,
    env: { ...process.env, SPT_RAID_VIEWER_PORT: String(port) },
  });
  const began = Date.now();
  try {
    await until(async () => (await command({ action: 'status' })).ok, 30000, 'Viewer startup');
    const load = await command({ action: 'load', path: loadManifest });
    if (!load.ok) throw new Error(load.message);
    let lastState = '';
    const ready = await until(async () => {
      const status = await command({ action: 'status' });
      if (status.state !== lastState) { console.log(JSON.stringify({ stage: status.state, progress: status.progress, objects: status.objects, freeGB: +(os.freemem() / 2 ** 30).toFixed(1) })); lastState = status.state; }
      if (status.state === 'error') throw new Error(status.message);
      return status.state === 'loaded' ? status : null;
    }, 300000, `${mapId} load`);
    const badScenes = ready.sceneLoadStatuses.filter(scene => scene.missingMeshes || scene.instantiatedRenderers !== scene.expectedRenderers);
    if (ready.sceneLoadStatuses.length !== JSON.parse(fs.readFileSync(loadManifest, 'utf8')).scenes.length || badScenes.length)
      throw new Error(`Scene load incomplete: ${JSON.stringify(badScenes)}`);
    const workingSetMB = process.platform === 'win32'
      ? +(Number(execFileSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Process -Id ${child.pid}).WorkingSet64`], { encoding: 'utf8' }).trim()) / 2 ** 20).toFixed(1)
      : null;
    console.log(JSON.stringify({ loadSeconds: +((Date.now() - began) / 1000).toFixed(1), objects: ready.objects, meshes: ready.meshes, scenes: ready.sceneLoadStatuses.length, viewerWorkingSetMB: workingSetMB, freeGB: +(os.freemem() / 2 ** 30).toFixed(1) }));
    if (process.env.RAID_SMOKE_CAMERA) {
      const [x, y, z, pitch, yaw] = process.env.RAID_SMOKE_CAMERA.split(',').map(Number);
      if (![x, y, z, pitch, yaw].every(Number.isFinite)) throw new Error('Invalid RAID_SMOKE_CAMERA coordinates');
      await command({ action: 'set-camera', position: [x, y, z], rotation: [pitch, yaw, 0] });
    }
    const shot = path.join(output, process.env.RAID_INTERIOR_SHOT ? 'viewer-interchange-fixed.png' : 'viewer-map.png');
    fs.rmSync(shot, { force: true });
    await command({ action: 'screenshot', path: shot });
    await until(() => fs.existsSync(shot), 15000, 'Screenshot');
    if (process.env.RAID_INTERIOR_SHOT) {
      await command({ action: 'marker-visibility', kind: 'hide' });
      for (const [index, position] of [[-131, 29, -54], [-140, 29, -38], [-50, 29, -65]].entries()) {
        const focusId = `interior-focus-${index}`;
        await command({ action: 'marker', id: focusId, kind: 'loot', name: focusId, position, rotation: [0, 0, 0], scale: [1, 1, 1] });
        await command({ action: 'focus', id: focusId });
        const interiorShot = path.join(output, `viewer-interior-fixed-${index}.png`);
        fs.rmSync(interiorShot, { force: true });
        await command({ action: 'screenshot', path: interiorShot });
        await until(() => fs.existsSync(interiorShot), 15000, 'Interior screenshot');
        console.log(JSON.stringify({ interiorShot, position }));
        await command({ action: 'delete-marker', id: focusId });
      }
      await command({ action: 'marker-visibility', kind: 'show' });
    }

    const id = 'smoke-loot-0233';
    const point = { id, name: 'Smoke loot point', kind: 'loot', enabled: true, position: [0, 20, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
    await command({ action: 'pack-snapshot', payload: JSON.stringify({ id: 'smoke-pack', name: 'Smoke', mapId, selectedId: id, dirty: false, points: [point] }) });
    await command({ action: 'marker', id, kind: 'loot', name: point.name, position: point.position, rotation: point.rotation, scale: point.scale });
    await command({ action: 'select-marker', id });
    const before = await command({ action: 'status' });
    if (before.selectedMarkerOpacity !== 1) throw new Error('Marker must be opaque before preview loads');
    await command({ action: 'preview-state', id, kind: 'loading' });
    const loading = await command({ action: 'status' });
    if (loading.selectedMarkerOpacity !== 1) throw new Error('Marker must be opaque during preview load');
    await command({ action: 'item-preview', id, path: preview });
    const visible = await until(async () => { const status = await command({ action: 'status' }); return status.previewBoundsSize && !status.itemPreviewLoading ? status : null; }, 30000, 'Item preview');
    if (Math.abs(visible.selectedMarkerOpacity - .15) > .01) throw new Error(`Expected 15% marker opacity, got ${visible.selectedMarkerOpacity}`);
    await command({ action: 'preview-visibility', kind: 'hide' });
    const hidden = await command({ action: 'status' });
    if (hidden.selectedMarkerOpacity !== 1) throw new Error('Hidden preview must restore opaque marker');
    await command({ action: 'preview-visibility', kind: 'show' });
    const shown = await command({ action: 'status' });
    if (Math.abs(shown.selectedMarkerOpacity - .15) > .01) throw new Error('Restored preview must fade marker');
    await command({ action: 'delete-local-marker', id });
    const removed = await command({ action: 'drain' });
    if (!removed.events.some(event => event.action === 'delete' && event.id === id) || removed.selectedId) throw new Error('Local deletion did not clear selection and notify Electron');
    await command({ action: 'pack-snapshot', payload: JSON.stringify({ id: 'smoke-pack', name: 'Smoke', mapId, selectedId: id, dirty: false, points: [point] }) });
    const stale = await command({ action: 'status' });
    if (stale.selectedId) throw new Error('Stale snapshot restored deleted marker');
    await command({ action: 'pack-snapshot', payload: JSON.stringify({ id: 'smoke-pack', name: 'Smoke', mapId, selectedId: '', dirty: true, points: [] }) });
    await command({ action: 'clear-markers' });
    console.log(JSON.stringify({ previewBounds: visible.previewBoundsSize, opaque: before.selectedMarkerOpacity, loadedOpacity: visible.selectedMarkerOpacity, hiddenOpacity: hidden.selectedMarkerOpacity, deleteEvent: true, staleSnapshotBlocked: true, screenshot: shot }));
  } finally {
    child.kill();
  }
}

run().catch(error => { console.error(error.stack); process.exitCode = 1; });
