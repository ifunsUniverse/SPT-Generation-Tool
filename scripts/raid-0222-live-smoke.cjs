const path = require('node:path');
const fs = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const { createRaidViewer } = require('../electron/services/raid-viewer.cjs');
const { createSettingsStore } = require('../electron/services/settings.cjs');
const { createAppearanceService } = require('../electron/services/appearance.cjs');

(async () => {
  const root = path.resolve(__dirname, '..');
  const directory = process.env.SPT_DIR || 'E:\\SPT 4.1.X';
  const settings = createSettingsStore(path.join(root, '.test-output/raid-0222-settings'));
  await settings.save(directory);
  const appearance = createAppearanceService(settings, null, path.join(root, '.test-output/raid-0222-appearance'), path.join(root, 'model-reader-dist/model-reader/model-reader.exe'));
  const viewer = createRaidViewer(settings, path.join(root, '.test-output/raid-map-cache'),
    path.join(root, 'raid-viewer-unity/Build/SPT-Raid-Viewer.exe'),
    ['python', path.join(root, 'scripts/model-reader.py')], () => {},
    (id, asset) => appearance.raidPreview(id, asset));
  const report = { map: process.env.RAID_SMOKE_MAP || 'laboratory', points: [], previews: [] };
  try {
    await viewer.loadMap(report.map);
    let state;
    for (let i = 0; i < 180; i++) {
      await new Promise(resolve => setTimeout(resolve, 1000));
      state = await viewer.status();
      if (state.state === 'loaded') break;
      if (state.state === 'error' || state.state === 'closed') throw Error(state.message || state.state);
    }
    if (state.state !== 'loaded') throw Error('Map did not finish loading.');
    report.resolution = [state.screenWidth, state.screenHeight];
    report.workingSetMB = state.workingSetMB;
    const oldBegan = performance.now();
    const oldCamera = await viewer.status();
    const legacyId = randomUUID();
    const oldPoint = oldCamera.cameraPosition.map((value, axis) => value + oldCamera.cameraForward[axis] * 4);
    await viewer.send({ action: 'marker', id: legacyId, kind: 'loot', name: 'Old sequence', position: oldPoint, rotation: [0, 0, 0], scale: [1, 1, 1] });
    await viewer.send({ action: 'select-marker', id: legacyId });
    await viewer.send({ action: 'mode', kind: 'translate' });
    report.previousSequenceRoundTripMs = Math.round(performance.now() - oldBegan);
    await viewer.send({ action: 'delete-marker', id: legacyId });
    const points = [];
    for (const kind of ['loot', 'bot']) {
      const before = performance.now();
      const created = await viewer.send({ action: 'create-marker', kind });
      const roundTripMs = Math.round(performance.now() - before);
      const events = (await viewer.send({ action: 'drain' })).events;
      const point = JSON.parse(events.find(event => event.action === 'create').value);
      points.push(point);
      report.points.push({ kind, roundTripMs, localMs: created.markerCreationMs,
        distance: Math.hypot(...point.position.map((value, axis) => value - created.cameraPosition[axis])),
        selected: created.selectedId === point.id });
      await viewer.send({ action: 'pack-snapshot', payload: JSON.stringify({ id: 'smoke', name: 'Smoke', mapId: report.map, selectedId: point.id, dirty: true, points }) });
    }
    const screenshot = path.join(root, `.test-output/raid-map-cache/raid-0222-${report.map}-1920.png`);
    await viewer.send({ action: 'screenshot', path: screenshot });
    for (let i = 0; i < 30; i++) { if (await fs.access(screenshot).then(() => true, () => false)) break; await new Promise(resolve => setTimeout(resolve, 100)); }
    const loot = points[0];
    await viewer.send({ action: 'select-marker', id: loot.id });
    for (const attempt of ['cold', 'cached']) {
      const before = performance.now();
      const result = await viewer.previewItem({ pointId: loot.id, sourceId: '54527a984bdc2d4e668b4567', asset: null });
      if (!result.ok || result.skipped) throw Error(result.message || 'Preview skipped');
      let ready;
      for (let i = 0; i < 120; i++) {
        await new Promise(resolve => setTimeout(resolve, 50));
        ready = await viewer.send({ action: 'status' });
        if (!ready.itemPreviewLoading && ready.itemPreviewMs > 0) break;
      }
      report.previews.push({ attempt, roundTripMs: Math.round(performance.now() - before), unityMs: ready.itemPreviewMs,
        workingSetMB: ready.workingSetMB, worldBoundsSize: ready.previewBoundsSize });
    }
    const doubled = await viewer.send({ action: 'marker', id: loot.id, kind: 'loot', name: loot.name,
      position: loot.position, rotation: loot.rotation, scale: [2, 2, 2] });
    report.scaleTwoBounds = doubled.previewBoundsSize;
    await viewer.send({ action: 'delete-marker', id: loot.id });
    await viewer.send({ action: 'delete-marker', id: points[1].id });
    await viewer.send({ action: 'unload' });
    console.log(JSON.stringify(report, null, 2));
    await fs.writeFile(path.join(root, '.test-output/raid-0222-measurements.json'), JSON.stringify(report, null, 2));
  } finally { viewer.dispose(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
