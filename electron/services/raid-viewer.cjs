const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { execFile } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const { inspectInstallation } = require('./installation.cjs');
const { MODES, createExtractionPool, defaultReserveGB, cachedLoadTier } = require('./raid-extraction.cjs');
const { readVanillaSpawns } = require('./raid-vanilla-spawns.cjs');
const { discoverVariants, buildLocations, defaultReplacement } = require('./raid-variants.cjs');

function createRaidViewer(settings, cacheRoot, executable, extractor, onProgress = () => {}, getItemPreview = null) {
  let processHandle = null;
  let exporting = null;
  let extractionChild = null;
  let activePool = null;
  let schedulerStatus = null;
  let extractionFolder = null;
  let cancelRequested = false;
  let extractionStart = 0;
  let lastCacheReused = false;
  let discovered = [];
  let currentMapId = '';
  let currentCacheId = '';
  const variantMaps = new Map();
  // Original environments keep their established folders; variants use their own cache identity.
  const homeOf = map => path.join(cacheRoot, 'maps', map.cacheId || map.id);
  let lastState = 'closed';
  let loadStarted = 0;
  let lastProgressSent = 0, lastProgressStage = '';
  const previewEpoch = new Map();
  let previewSequence = 0;
  // Tests run an isolated viewer on another port; the Unity player reads the same variable.
  const port = /^\d{4,5}$/.test(process.env.SPT_RAID_VIEWER_PORT || '') && +process.env.SPT_RAID_VIEWER_PORT >= 1024 && +process.env.SPT_RAID_VIEWER_PORT <= 65535 ? +process.env.SPT_RAID_VIEWER_PORT : 47612;
  const diagnostic = path.join(cacheRoot, 'raid-editor.log');
  const extractionSettingsFile = path.join(cacheRoot, 'extraction-settings.json');
  const log = async message => {
    await fs.mkdir(cacheRoot, { recursive: true });
    await fs.appendFile(diagnostic, `[${new Date().toISOString()}] ${message}\n`);
  };
  function reportProgress(update) {
    // Throttled so diagnostics never compete with extraction for the event loop or IPC.
    const at = Date.now();
    if (update.stage === lastProgressStage && at - lastProgressSent < 250 && update.progress !== 1) return;
    lastProgressSent = at; lastProgressStage = update.stage;
    onProgress(update);
    const s = update.scheduler || {};
    void command({ action: 'loading-progress', kind: update.stage || 'Loading', name: update.operation || '', path: update.scene || '', payload: update.cache ? 'cache' : 'extract', progress: update.progress || 0, completedScenes: update.completedScenes || 0, totalScenes: update.totalScenes || 0, meshesDone: update.meshesDone || 0, meshesTotal: update.meshesTotal || 0, materialsDone: update.materialsDone || 0, materialsTotal: update.materialsTotal || 0, availableMemoryGB: +(os.freemem() / 1073741824).toFixed(1),
      scheduler: !!update.scheduler, cpuPercent: s.cpuPercent || 0, activeWorkers: s.activeWorkers || 0, maxWorkers: s.maxWorkers || 0, targetWorkers: s.targetWorkers || 0,
      pendingJobs: s.pendingJobs || 0, completedJobs: s.completedJobs || 0, totalJobs: s.totalJobs || 0, throughputPerMinute: s.throughputPerMinute || 0,
      extractionMemoryMB: s.extractionMemoryMB || 0, cacheHits: s.cacheHits || 0, cacheMisses: s.cacheMisses || 0, elapsedSeconds: s.elapsedSeconds || 0,
      etaSeconds: s.etaSeconds ?? -1, performanceMode: s.modeLabel || '', schedulerNote: s.note || (s.memoryHold ? 'Holding dispatch for the memory reserve.' : '') }).catch(() => {});
  }
  async function readExtractionSettings() {
    let saved = {};
    try { saved = JSON.parse(await fs.readFile(extractionSettingsFile, 'utf8')); } catch { /* defaults */ }
    return { mode: MODES[saved.mode] ? saved.mode : 'auto',
      reserveGB: Number.isFinite(saved.reserveGB) && saved.reserveGB >= 2 && saved.reserveGB <= 24 ? saved.reserveGB : defaultReserveGB(os.totalmem()) };
  }
  async function extractionMode() { return (await readExtractionSettings()).mode; }
  async function setExtractionMode(mode, reserveGB) {
    if (!MODES[mode]) throw new Error('Choose a supported extraction mode.');
    const current = await readExtractionSettings();
    const reserve = reserveGB === undefined ? current.reserveGB : Number(reserveGB);
    if (!Number.isFinite(reserve) || reserve < 2 || reserve > 24) throw new Error('Choose a memory reserve between 2 and 24 GB.');
    await fs.mkdir(cacheRoot, { recursive: true });
    await fs.writeFile(extractionSettingsFile, JSON.stringify({ mode, reserveGB: reserve }));
    await log(`Extraction mode set to ${MODES[mode].label}; ${reserve} GB memory reserve`);
    return extractionSettings();
  }
  async function extractionSettings() {
    const { mode, reserveGB } = await readExtractionSettings();
    const logicalProcessors = os.availableParallelism?.() ?? os.cpus().length;
    const loadTier = cachedLoadTier(mode, os.totalmem(), os.freemem(), logicalProcessors);
    return { ok: true, mode, reserveGB, loadTier, modes: Object.entries(MODES).map(([id, entry]) => ({ id, label: entry.label })), logicalProcessors };
  }
  let gpuSample = null, gpuSampledAt = 0, gpuUnavailable = false;
  let workingSetAt = 0, workingSetBytes = null;
  // NVIDIA's tool reports whole-GPU utilization and VRAM; per-process graphics usage is not exposed on Windows.
  function gpuStats() {
    if (gpuUnavailable || process.platform !== 'win32') return Promise.resolve(null);
    if (Date.now() - gpuSampledAt < 3000) return Promise.resolve(gpuSample);
    gpuSampledAt = Date.now();
    return new Promise(resolve => execFile('nvidia-smi', ['--query-gpu=utilization.gpu,memory.used,memory.total', '--format=csv,noheader,nounits'], { windowsHide: true, timeout: 3000 }, (error, output) => {
      if (error) { if (error.code === 'ENOENT') gpuUnavailable = true; return resolve(gpuSample = null); }
      const [percent, used, total] = String(output).split('\n')[0].split(',').map(Number);
      resolve(gpuSample = [percent, used, total].every(Number.isFinite) ? { gpuPercent: percent, vramUsedMB: used, vramTotalMB: total } : null);
    }));
  }
  function processWorkingSet(pid) {
    if (!pid || process.platform !== 'win32') return Promise.resolve(null);
    return new Promise(resolve => execFile('powershell.exe', ['-NoProfile', '-Command', `(Get-Process -Id ${Number(pid)} -ErrorAction SilentlyContinue).WorkingSet64`], { windowsHide: true, timeout: 3000 }, (error, output) => resolve(error ? null : Number(output.trim()) || null)));
  }
  function command(input) {
    return new Promise((resolve, reject) => {
      const socket = net.connect({ host: '127.0.0.1', port });
      let buffer = '';
      const timer = setTimeout(() => { socket.destroy(); reject(new Error('Raid viewer did not respond.')); }, 5000);
      socket.on('connect', () => socket.write(JSON.stringify(input) + '\n'));
      socket.on('data', data => { buffer += data; if (buffer.includes('\n')) { clearTimeout(timer); socket.end(); try { resolve(JSON.parse(buffer.split('\n')[0])); } catch (error) { reject(error); } } });
      socket.on('error', error => { clearTimeout(timer); reject(error); });
    });
  }
  let starting = null;
  // Concurrent launch requests share one start so a double click cannot spawn two editors.
  function start() {
    if (!starting) starting = startOnce().finally(() => { starting = null; });
    return starting;
  }
  async function startOnce() {
    if (processHandle && !processHandle.killed) return status();
    // A viewer left running by an earlier session still owns the control port; reuse it
    // instead of launching a second editor that could not bind the port.
    try { const reply = await command({ action: 'status' }); if (reply.ok) { await log('Existing Unity viewer found on the control port; reusing it'); return { ok: true, reused: true, ...reply }; } } catch { /* not running */ }
    await fs.access(executable);
    processHandle = spawn(executable, ['-logFile', path.join(cacheRoot, 'unity-player.log')], { cwd: path.dirname(executable), windowsHide: false, stdio: 'ignore' });
    processHandle.on('exit', (code, signal) => { processHandle = null; void log(`Viewer exited: ${code ?? signal}`); });
    await log(`Viewer launched: ${executable}`);
    for (let i = 0; i < 60; i++) {
      await new Promise(resolve => setTimeout(resolve, 500));
      try { const reply = await command({ action: 'status' }); if (reply.ok) { await log(`Unity ${reply.unityVersion || 'unknown'} connected over loopback IPC`); return { ok: true, ...reply }; } } catch { /* still starting */ }
      if (!processHandle) break;
    }
    throw new Error('Unity viewer could not start. Check the Raid Editor diagnostic log.');
  }
  async function status() {
    try {
      const reply = { ok: true, ...(await command({ action: 'status' })), availableMemoryGB: +(os.freemem() / 1073741824).toFixed(1) };
      reply.mapId = currentMapId;
      // Each sample starts a PowerShell process, so refresh it every 10 seconds rather than on every 1.5-second poll.
      if (processHandle && Date.now() - workingSetAt > 10000) { workingSetAt = Date.now(); workingSetBytes = await processWorkingSet(processHandle.pid); }
      const viewerBytes = processHandle ? workingSetBytes : null;
      if (viewerBytes) {
        reply.workingSetMB = +(viewerBytes / 1048576).toFixed(1);
        const gpu = reply.state === 'loaded' ? await gpuStats() : null;
        void command({ action: 'memory-report', progress: reply.workingSetMB, availableMemoryGB: reply.availableMemoryGB, ...(gpu || {}) }).catch(() => {});
      }
      reply.extractionWorkingSetBytes = activePool && schedulerStatus ? schedulerStatus.extractionMemoryMB * 1048576
        : extractionChild ? await processWorkingSet(extractionChild.pid) : null;
      if (activePool && schedulerStatus) reply.extraction = schedulerStatus;
      if (reply.state !== lastState) {
        lastState = reply.state;
        await log(`Viewer ${reply.state}; ${reply.objects} objects; ${reply.meshes} meshes; ${reply.availableMemoryGB} GB free${reply.state === 'loaded' && loadStarted ? `; load ${((Date.now() - loadStarted) / 1000).toFixed(1)} seconds` : ''}${reply.message ? `; ${reply.message}` : ''}`);
        if (reply.state === 'loaded' && currentMapId && !String(reply.message || '').startsWith('PARTIAL MAP')) {
          const pointer = path.join(cacheRoot, 'maps', currentCacheId || currentMapId, 'current.json');
          try { const value = JSON.parse(await fs.readFile(pointer, 'utf8')); value.verified = true; await fs.writeFile(pointer, JSON.stringify(value)); } catch { /* legacy cache */ }
        }
      }
      return reply;
    }
    catch { return { ok: true, state: 'closed', availableMemoryGB: +(os.freemem() / 1073741824).toFixed(1) }; }
  }
  async function installation() {
    const saved = await settings.load();
    if (!saved.directory) throw new Error('Set up your SPT installation first.');
    const found = await inspectInstallation(saved.directory);
    if (!found.valid) throw new Error(found.message);
    return found;
  }
  async function runReader(requestFile, output, action, onLine = () => {}) {
    const [program, args] = Array.isArray(extractor) ? [extractor[0], [...extractor.slice(1), requestFile, output, action]] : [extractor, [requestFile, output, action]];
    return new Promise((resolve, reject) => {
      const child = spawn(program, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      extractionChild = child;
      let pending = '', final = null, stderr = '';
      child.stdout.on('data', bytes => {
        pending += bytes;
        for (;;) {
          const index = pending.indexOf('\n'); if (index < 0) break;
          const line = pending.slice(0, index).trim(); pending = pending.slice(index + 1);
          try { final = JSON.parse(line); onLine(final); } catch { /* diagnostic text */ }
        }
      });
      child.stderr.on('data', bytes => { stderr += bytes; if (stderr.length > 20000) stderr = stderr.slice(-20000); });
      child.on('error', reject);
      child.on('exit', code => { extractionChild = null; code === 0 && !cancelRequested && final?.ok !== false ? resolve(final) : reject(new Error(cancelRequested ? 'Map loading was canceled.' : `Map asset reader failed (${code}): ${final?.message || stderr.slice(-2000)}`)); });
    });
  }
  const REGISTRY_SCHEMA = 1;
  const DISCOVERY_STEPS = 6;
  const registryFile = path.join(cacheRoot, 'location-registry.json');
  let discoveryState = {}, discoverySentAt = 0;
  // Live discovery stages for the Unity picker. Progress is -1 whenever the stage has no measurable fraction.
  function reportDiscovery(update, force = false) {
    discoveryState = { ...discoveryState, ...update };
    const at = Date.now();
    if (!force && at - discoverySentAt < 150) return;
    discoverySentAt = at;
    const s = discoveryState;
    void command({ action: 'discovery-progress', kind: s.stage || '', name: s.detail || '', path: s.current || '', progress: s.progress ?? -1,
      completedScenes: s.step || 0, totalScenes: DISCOVERY_STEPS, elapsedSeconds: (at - (s.started || at)) / 1000,
      payload: JSON.stringify({ locations: s.locations || 0, cached: s.cached || 0, extract: s.extract || 0, registry: s.registry || '',
        warnings: (s.warnings || []).slice(0, 6), error: s.error || '', done: !!s.done }) }).catch(() => {});
  }
  // A registry entry is reused only while the install, game version, schema and every file it was built from are unchanged.
  async function registryStamp(found, maps) {
    const database = path.join(found.rootPath, 'SPT_Runtime', 'SPT_Data', 'database', 'locations');
    const files = [path.join(found.rootPath, 'EscapeFromTarkov_Data', 'globalgamemanagers'),
      ...(await fs.readdir(database).catch(() => [])).map(name => path.join(database, name, 'base.json'))];
    for (const map of maps || []) { if (map.scenePreset) files.push(map.scenePreset); for (const scene of map.scenes || []) files.push(scene.path); }
    const stamps = await Promise.all([...new Set(files.map(file => file.toLowerCase()))].sort().map(async file => {
      const stat = await fs.stat(file).catch(() => null); return [file, stat ? stat.size : -1, stat ? Math.round(stat.mtimeMs) : -1];
    }));
    return createHash('sha256').update(JSON.stringify([REGISTRY_SCHEMA, found.rootPath.toLowerCase(), found.version, stamps])).digest('hex');
  }
  async function enrichAll(report) {
    let done = 0, cached = 0, extract = 0;
    const total = discovered.length;
    if (report) reportDiscovery({ step: 4, stage: 'Checking existing map caches', detail: `0 of ${total} locations`, progress: 0 }, true);
    return Promise.all(discovered.map(async map => {
      const enriched = await enrichMap(map);
      done++;
      if (['Ready to load', 'Experimental support'].includes(enriched.cache?.status)) cached++;
      else if (enriched.scenes?.length && !enriched.diagnostic) extract++;
      if (report) reportDiscovery({ detail: `${done} of ${total} locations`, current: enriched.displayName, progress: done / Math.max(1, total), cached, extract }, done === total);
      return enriched;
    }));
  }
  async function discoverMaps(refresh = false, report = false) {
    const found = await installation();
    if (!refresh && discovered.length) {
      if (report) reportDiscovery({ step: 2, stage: 'Reading the native location database', detail: 'Using the location registry already loaded this session.', registry: 'session', locations: discovered.length, progress: 1 }, true);
      return enrichAll(report);
    }
    if (!refresh) {
      try {
        const saved = JSON.parse(await fs.readFile(registryFile, 'utf8'));
        if (saved.schema === REGISTRY_SCHEMA && Array.isArray(saved.maps) && saved.maps.length && saved.stamp === await registryStamp(found, saved.maps)) {
          discovered = saved.maps;
          await log(`Location registry reused: ${discovered.length} locations, unchanged since ${saved.savedAt}`);
          if (report) reportDiscovery({ step: 2, stage: 'Reading the native location database', detail: 'Saved location registry is valid for this installation; no game asset scan needed.', registry: 'cached', locations: discovered.length, progress: 1 }, true);
          return enrichAll(report);
        }
      } catch { /* no usable registry */ }
    }
    await fs.mkdir(cacheRoot, { recursive: true });
    const requestFile = path.join(cacheRoot, 'discover-request.json');
    await fs.writeFile(requestFile, JSON.stringify({ root: found.rootPath }));
    if (report) reportDiscovery({ step: 2, stage: 'Reading the native location database', detail: 'Scanning installed locations and their scene presets.', registry: 'scan', progress: 0 }, true);
    const reply = await runReader(requestFile, cacheRoot, '--raid-discover', line => {
      if (report && line?.discovery) reportDiscovery({ step: 3, stage: 'Resolving map scene manifests', current: line.location, detail: `${line.done + 1} of ${line.total} location records`, progress: line.done / Math.max(1, line.total), locations: line.done });
    });
    if (!Array.isArray(reply?.maps)) throw new Error('The installed map registry could not be read.');
    discovered = reply.maps.filter(map => map.enabled || map.id === 'factory4_night');
    const temporary = `${registryFile}.${randomUUID()}.tmp`;
    await fs.writeFile(temporary, JSON.stringify({ schema: REGISTRY_SCHEMA, savedAt: new Date().toISOString(), stamp: await registryStamp(found, discovered), maps: discovered }));
    await fs.rename(temporary, registryFile);
    if (report) reportDiscovery({ locations: discovered.length, progress: 1 }, true);
    return enrichAll(report);
  }
  async function cacheKey(map) {
    const found = await installation();
    const sources = [map.scenePreset, ...map.scenes.map(scene => scene.path)];
    const stamps = await Promise.all(sources.map(async source => { const stat = await fs.stat(source); return [path.basename(source), stat.size, stat.mtimeMs]; }));
    const identity = [found.rootPath.toLowerCase(), found.version, map.id, stamps, 6];
    if (map.cacheId) {
      // Variant caches also follow the mod's own rule files and its extraction treatment.
      const rules = await Promise.all((map.variantSources || []).map(async source => { const stat = await fs.stat(source).catch(() => null); return [path.basename(source), stat?.size || 0, stat?.mtimeMs || 0]; }));
      identity.push(map.cacheId, rules, 'overlay-1');
    }
    return createHash('sha256').update(JSON.stringify(identity)).digest('hex').slice(0, 12);
  }
  const verifiedManifests = new Map();
  async function validationStamps(files) {
    return Promise.all(files.map(file => fs.stat(file)
      .then(st => [st.size, st.mtimeMs, st.ctimeMs].join(':'))
      .catch(error => { if (error.code !== 'ENOENT') throw error; return null; })));
  }
  async function validManifest(file, map, schema = 6) {
    try {
      const identity = JSON.stringify([schema, map.id, map.scenes.map(scene => [scene.index, scene.path]), map.expectedScenePaths || []]);
      const memo = verifiedManifests.get(file);
      if (memo?.identity === identity) {
        const stamps = await validationStamps(memo.files);
        if (stamps.every((stamp, i) => stamp === memo.stamps[i])) return memo.value;
      }
      if (memo) verifiedManifests.delete(file);
      const value = JSON.parse(await fs.readFile(file, 'utf8'));
      if (value.schemaVersion !== schema || value.mapId !== map.id || !Array.isArray(value.scenes) || !value.scenes.length) return null;
      const cacheFolder = path.dirname(file);
      const meshFiles = new Set(await fs.readdir(path.join(cacheFolder, 'meshes')).catch(() => []));
      const textureFiles = new Set(await fs.readdir(path.join(cacheFolder, 'textures')).catch(() => []));
      const expected = new Map(map.scenes.map(scene => [scene.index, scene]));
      const invalidScenes = [];
      const seen = new Set();
      for (const scene of value.scenes) {
        if (!expected.has(scene.index) || seen.has(scene.index)) return null;
        seen.add(scene.index);
        try {
          if (path.dirname(path.resolve(scene.path)) !== cacheFolder || path.basename(scene.path) !== `scene-${scene.index}.json`) throw Error('Invalid scene path');
          const content = JSON.parse(await fs.readFile(scene.path, 'utf8'));
          if ((content.instances || []).some(item => !meshFiles.has(item.mesh)) ||
              (content.materials || []).some(item => item.texture && !textureFiles.has(item.texture))) throw Error('Missing mesh or texture asset');
          for (const terrain of content.terrains || []) {
            const terrainRoot = path.join(cacheFolder, 'terrains');
            await fs.access(path.join(terrainRoot, terrain.file));
            for (const layer of terrain.layers || []) if (layer.diffuse) await fs.access(path.join(terrainRoot, layer.diffuse));
            for (const alpha of terrain.alphamaps || []) await fs.access(path.join(terrainRoot, alpha));
          }
          if (content.extractionRevision < 5 || scene.extractionRevision < 5) throw Error('Legacy geometry needs completeness review');
          // Refresh Lighthouse scenes built before native rock albedo export. Other map caches stay warm.
          if (map.id === 'lighthouse' && (content.extractionRevision < 7 || scene.extractionRevision < 7))
            throw Error('Lighthouse rock materials need refresh');
          const stamp = await fs.stat(expected.get(scene.index).path);
          if (scene.sourceBytes !== stamp.size || Math.abs((scene.sourceMtimeMs || 0) - stamp.mtimeMs) > 1) throw Error('Installed scene changed');
          if ((content.rendererAudit?.unresolvedMeshDependencies || 0) > 0 || (content.rendererAudit?.unexportableMeshes || 0) > 0)
            throw Error('Unresolved renderable geometry');
        } catch (error) { invalidScenes.push({ index: scene.index, name: scene.name, reason: error.message }); }
      }
      for (const scene of map.scenes) if (!seen.has(scene.index)) invalidScenes.push({ index: scene.index, name: scene.name, reason: 'Scene is missing from cache' });
      value.invalidScenes = invalidScenes;
      const expectedPaths = new Set(map.expectedScenePaths || map.scenes.map(scene => scene.scene));
      const referencedPaths = new Set((value.sceneReferences || []).map(scene => scene.scene));
      const referencesMatch = expectedPaths.size === referencedPaths.size && [...expectedPaths].every(scene => referencedPaths.has(scene));
      value.needsRepair = invalidScenes.length > 0 || !referencesMatch || value.complete !== true;
      value.partial = value.complete !== true;
      if (!value.needsRepair) {
        const files = [file, ...value.scenes.map(scene => scene.path), ...map.scenes.map(scene => scene.path),
          ...['meshes', 'textures', 'terrains'].map(name => path.join(cacheFolder, name))];
        const stamps = await validationStamps(files);
        const bound = value.scenes.every(scene => {
          const installed = expected.get(scene.index).path;
          const stamp = stamps[files.indexOf(installed)];
          return stamp && scene.sourceBytes === Number(stamp.split(':')[0]) && Math.abs(scene.sourceMtimeMs - Number(stamp.split(':')[1])) <= 1;
        });
        if (bound) {
          if (verifiedManifests.size >= 24) verifiedManifests.delete(verifiedManifests.keys().next().value);
          verifiedManifests.set(file, { identity, files, stamps, value });
        }
      }
      return value;
    } catch { return null; }
  }
  async function cacheInfo(map) {
    if (!map.scenes.length || map.diagnostic) return { status: 'Unsupported', diagnostic: map.diagnostic };
    const key = await cacheKey(map);
    const home = homeOf(map);
    const pointer = path.join(home, 'current.json');
    let stalePointer = false;
    try {
      const current = JSON.parse(await fs.readFile(pointer, 'utf8'));
      stalePointer = true;
      if (typeof current.folder === 'string' && /^[a-f0-9-]{36}$/.test(current.folder)) {
        const folder = path.join(home, current.folder);
        const manifest = path.join(folder, 'manifest.json');
        const checked = await validManifest(manifest, map);
        if (checked) {
          const stat = await fs.stat(manifest);
          const needsRepair = checked.needsRepair || current.key !== key;
          return { status: needsRepair ? 'Completeness repair needed' : checked.partial ? 'Partial map' : current.verified ? 'Ready to load' : 'Experimental support', key, folder, manifest, needsRepair,
            invalidScenes: checked.invalidScenes, expectedScenes: map.scenes.length, extractedScenes: checked.scenes.length,
            diagnostic: checked.partial ? [...(checked.failedScenes || []).map(scene => `${scene.name}: ${scene.reason}`), ...(checked.missingScenePaths || [])].join('; ') : '',
            lastExtracted: stat.mtime.toISOString(), cacheSizeBytes: current.cacheSizeBytes || 0, verified: !!current.verified };
        }
      }
    } catch { /* no current cache */ }
    if (map.id === 'factory4_day' && !map.cacheId) {
      const found = await installation();
      const dataRoot = path.join(found.rootPath, 'EscapeFromTarkov_Data');
      const names = ['globalgamemanagers', ...map.scenes.map(scene => `level${scene.index}`)];
      const stamps = await Promise.all(names.map(async name => { const stat = await fs.stat(path.join(dataRoot, name)); return [name, stat.size, stat.mtimeMs]; }));
      const oldKey = createHash('sha256').update(JSON.stringify([found.rootPath.toLowerCase(), found.version, stamps, 4])).digest('hex').slice(0, 12);
      const folder = path.join(cacheRoot, `factory-${oldKey}`);
      const manifest = path.join(folder, 'manifest.json');
      if (await validManifest(manifest, map, 4)) return { status: 'Completeness repair needed', key, folder, manifest, verified: true, legacy: true, needsRepair: true };
    }
    if (stalePointer) return { status: 'Cache outdated', key, folder: home, manifest: null, diagnostic: 'The map cache needs a rebuild for the current game assets or cache format.' };
    try {
      const failed = JSON.parse(await fs.readFile(path.join(home, 'last-error.json'), 'utf8'));
      return { status: 'Extraction failed', key, folder: home, manifest: null, diagnostic: failed.message, failedAt: failed.at };
    } catch { return { status: 'Extraction required', key, folder: home, manifest: null }; }
  }
  async function enrichMap(map) {
    try {
      const cache = await cacheInfo(map);
      if (extractionFolder && path.dirname(extractionFolder) === homeOf(map)) cache.status = 'Extracting';
      return { ...map, cache };
    }
    catch (error) { return { ...map, cache: { status: 'Unsupported', diagnostic: error.message } }; }
  }
  async function folderSize(folder) {
    let total = 0;
    for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
      const file = path.join(folder, entry.name);
      total += entry.isDirectory() ? await folderSize(file) : (await fs.stat(file)).size;
    }
    return total;
  }
  async function sharedAssets(folder, version) {
    const sharedStarted = Date.now();
    const shared = path.join(cacheRoot, 'shared-assets', String(version).replace(/[^a-z0-9.-]/gi, '_'), 'v6');
    let checked = 0, linked = 0;
    const files = [];
    for (const kind of ['meshes', 'textures', 'terrains']) {
      const sourceFolder = path.join(folder, kind);
      await fs.mkdir(path.join(shared, kind), { recursive: true });
      for (const name of await fs.readdir(sourceFolder).catch(() => [])) files.push({ kind, source: path.join(sourceFolder, name), name });
    }
    async function share({ kind, source, name }) {
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(source)) hash.update(chunk);
      const destination = path.join(shared, kind, `${hash.digest('hex')}${path.extname(name)}`);
      checked++;
      if (checked % 250 === 0) reportProgress({ stage: 'Optimizing shared assets', operation: `${checked} of ${files.length} cache assets checked.`, progress: 1 });
      try { await fs.link(source, destination); linked++; return; }
      catch (error) { if (error.code !== 'EEXIST') return; }
      const temporary = `${source}.${randomUUID()}.link`;
      const backup = `${source}.${randomUUID()}.backup`;
      try {
        await fs.link(destination, temporary);
        await fs.rename(source, backup);
        try { await fs.rename(temporary, source); }
        catch (error) { await fs.rename(backup, source); throw error; }
        await fs.rm(backup, { force: true }); linked++;
      } catch { await fs.rm(temporary, { force: true }).catch(() => {}); }
    }
    // Each file is independent, so overlap disk reads and link operations.
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(8, files.length) }, async () => {
      while (next < files.length) {
        if (cancelRequested) throw new Error('Map loading was canceled.');
        await share(files[next++]);
      }
    }));
    await log(`Shared asset cache: ${linked}/${checked} files linked for reuse in ${((Date.now() - sharedStarted) / 1000).toFixed(1)} s`);
  }
  async function pruneUnreferencedSharedAssets() {
    const root = path.join(cacheRoot, 'shared-assets');
    for (const version of await fs.readdir(root).catch(() => [])) {
      for (const kind of ['meshes', 'textures', 'terrains']) {
        const folder = path.join(root, version, 'v6', kind);
        for (const name of await fs.readdir(folder).catch(() => [])) {
          const file = path.join(folder, name);
          try { if ((await fs.stat(file)).nlink <= 1) await fs.rm(file); }
          catch { /* another cache may be changing its links */ }
        }
      }
    }
  }
  async function stageRepairCache(previousManifest, destination) {
    const source = path.dirname(previousManifest);
    const old = JSON.parse(await fs.readFile(previousManifest, 'utf8'));
    for (const kind of ['meshes', 'textures', 'terrains']) {
      const from = path.join(source, kind), to = path.join(destination, kind);
      await fs.mkdir(to, { recursive: true });
      for (const name of await fs.readdir(from).catch(() => [])) {
        const original = path.join(from, name), copy = path.join(to, name);
        try { await fs.link(original, copy); }
        catch { await fs.copyFile(original, copy); }
      }
    }
    for (const scene of old.scenes || []) {
      if (!Number.isInteger(scene.index) || scene.index < 0 || scene.index > 10000) continue;
      const file = `scene-${scene.index}.json`;
      await fs.copyFile(path.join(source, file), path.join(destination, file)).catch(() => {});
      scene.path = path.join(destination, file);
      // Object index sidecars are revalidated against their source before use, so copies are safe.
      const sidecar = `scene-${scene.index}-objects.json`;
      if (await fs.copyFile(path.join(source, sidecar), path.join(destination, sidecar)).then(() => true, () => false)) scene.metadata = path.join(destination, sidecar);
    }
    await fs.writeFile(path.join(destination, 'manifest.json'), JSON.stringify(old));
    await log(`Staged ${old.scenes?.length || 0} prior scenes and shared assets for targeted cache repair`);
  }
  function workerCommand() {
    return Array.isArray(extractor) ? [extractor[0], extractor.slice(1)] : [extractor, []];
  }
  async function createPool(mode, folder, requestFile, stage) {
    const [program, baseArgs] = workerCommand();
    const { reserveGB } = await readExtractionSettings();
    const pool = createExtractionPool({ mode, reserveBytes: reserveGB * 1073741824,
      spawnWorker: () => {
        const child = spawn(program, [...baseArgs, requestFile, folder, '--raid-worker'], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
        // Below-normal priority keeps the editor and viewer responsive while workers saturate cores.
        try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* exited or unsupported */ }
        return child;
      },
      onStatus: value => {
        schedulerStatus = value;
        reportProgress({ stage, operation: `${value.completedJobs}/${value.totalJobs} jobs · ${value.activeWorkers} of ${value.targetWorkers} workers active`,
          progress: value.progress, completedScenes: value.completedJobs, totalScenes: value.totalJobs, scheduler: value });
      },
      log: message => { void log(message); } });
    activePool = pool;
    return pool;
  }
  function summarize(value) {
    return value ? `${value.modeLabel}; peak ${value.peakActiveWorkers}/${value.maxWorkers} workers; average CPU ${value.averageCpuPercent}%; peak worker memory ${value.peakExtractionMemoryMB} MB; cache ${value.cacheHits} hits / ${value.cacheMisses} misses` : '';
  }
  async function parallelExtract(map, request, folder, mode) {
    const requestFile = path.join(folder, 'worker-request.json');
    await fs.writeFile(requestFile, JSON.stringify({ worker: true }));
    const pool = await createPool(mode, folder, requestFile, 'Extracting native assets');
    try {
      const [plan] = await pool.run([{ id: 'plan', type: 'plan', weight: 0, payload: { output: folder, request } }]);
      if (!plan.reply.ok) throw new Error(plan.reply.error);
      const { definition, reused, pending } = plan.reply;
      // Mod scene bundles load their dependency bundles too; memory estimates follow the bytes read.
      const size = async file => (await fs.stat(file).catch(() => ({ size: 0 }))).size;
      const jobs = await Promise.all(pending.map(async scene => ({ id: `scene-${scene.index}`, type: 'scene', label: scene.name,
        weight: (await size(scene.path)) + (await Promise.all((scene.dependencies || []).map(size))).reduce((sum, value) => sum + value, 0),
        payload: { output: folder, scene, metadata: true } })));
      await log(`Parallel extraction (${MODES[mode].label}): ${pending.length} scenes to extract, ${reused.length} reused from cache`);
      const extracted = await pool.run(jobs);
      if (cancelRequested) throw new Error('Map loading was canceled.');
      const results = [...reused], failed = [];
      for (const { job, reply } of extracted) {
        if (reply.ok) { results.push(reply.result); if (reply.failure) failed.push(reply.failure); }
        else failed.push({ index: job.payload.scene.index, name: job.payload.scene.name, reason: reply.error });
      }
      const [final] = await pool.run([{ id: 'finalize', type: 'finalize', weight: 0, payload: { output: folder, definition, results, failed } }]);
      if (!final.reply.ok) throw new Error(final.reply.error);
      await log(`Parallel extraction finished: ${summarize(pool.status())}`);
    } finally { pool.close(); activePool = null; }
  }
  async function exportMap(map, rebuild = false) {
    if (exporting) return exporting;
    const home = homeOf(map);
    exporting = (async () => {
      cancelRequested = false; lastCacheReused = false; extractionStart = Date.now();
      const info = await cacheInfo(map);
      if (!rebuild && info.manifest && !info.needsRepair) { lastCacheReused = true; reportProgress({ stage: 'Loading environment geometry', operation: 'Reusing validated map cache.', progress: 0, totalScenes: map.scenes.length, cache: true }); await log(`Map cache reused: ${map.id}: ${info.manifest}`); return info.manifest; }
      const found = await installation();
      const folder = path.join(home, randomUUID());
      extractionFolder = folder;
      await fs.mkdir(folder, { recursive: true });
      if (!rebuild && info.manifest) await stageRepairCache(info.manifest, folder);
      else if (!rebuild && map.cacheId) {
        // A new variant cache starts from the validated original environment; only scenes the
        // variant adds are extracted, and the variant's rules are applied to its own copies.
        const native = (await discoverMaps()).find(entry => entry.id === map.id);
        const nativeInfo = native ? await cacheInfo(native) : null;
        if (nativeInfo?.manifest && !nativeInfo.needsRepair) {
          await stageRepairCache(nativeInfo.manifest, folder);
          await log(`Variant cache ${map.cacheId} seeded from the original ${map.id} cache`);
        }
      }
      const requestFile = path.join(folder, 'request.json');
      const { cache: _cache, ...definition } = map;
      const request = { root: found.rootPath, mapId: map.id, invalidScenes: info.invalidScenes || [], forceRebuild: rebuild, definition };
      await fs.writeFile(requestFile, JSON.stringify(request));
      const mode = await extractionMode();
      reportProgress({ stage: 'Extracting native assets', operation: `Reading ${map.displayName} environment scenes.`, progress: 0, totalScenes: map.scenes.length });
      await log(`Map extraction started: ${map.id}, ${map.scenes.length} scenes, ${MODES[mode].label}`);
      if (mode === 'compatibility') await runReader(requestFile, folder, '--raid-map', update => { if (update.progress != null) reportProgress(update); });
      else await parallelExtract(map, request, folder, mode);
      if (cancelRequested) throw new Error('Map loading was canceled.');
      const manifest = path.join(folder, 'manifest.json');
      const checked = await validManifest(manifest, map);
      if (!checked) throw new Error('The extracted map cache manifest is invalid.');
      if (checked.invalidScenes.length) await log(`Map ${map.id} is partial: ${checked.invalidScenes.map(scene => `${scene.name}: ${scene.reason}`).join('; ')}`);
      for (const scene of checked.failedScenes || []) await log(`Scene ${scene.name} (level${scene.index}) failed: ${scene.reason}`);
      for (const scene of checked.scenes) for (const empty of scene.rendererAudit?.emptyMeshExamples || [])
        await log(`Empty native mesh skipped: ${scene.name} / ${empty.gameObject} / ${empty.mesh} (${empty.assetFile} #${empty.pathId}): ${empty.reason}`);
      for (const scene of checked.unshippedScenePaths || []) await log(`Scene preset reference not shipped in this game build: ${scene}`);
      await sharedAssets(folder, found.version).catch(error => log(`Shared asset optimization skipped: ${error.message}`));
      if (cancelRequested) throw new Error('Map loading was canceled.');
      const current = { key: await cacheKey(map), folder: path.basename(folder), verified: false, cacheSizeBytes: await folderSize(folder) };
      const temporary = path.join(home, 'current.json.tmp');
      await fs.writeFile(temporary, JSON.stringify(current));
      await fs.rename(temporary, path.join(home, 'current.json'));
      await fs.rm(path.join(home, 'last-error.json'), { force: true }).catch(() => {});
      await log(`Map extraction completed: ${map.id}, ${checked.scenes.length}/${map.scenes.length} scenes, ${((Date.now() - extractionStart) / 1000).toFixed(1)} s`);
      return manifest;
    })().catch(async error => {
      if (cancelRequested) throw error;
      await fs.mkdir(home, { recursive: true });
      await fs.writeFile(path.join(home, 'last-error.json'), JSON.stringify({ at: new Date().toISOString(), message: error.message }));
      throw error;
    }).finally(async () => {
      extractionChild = null;
      if (cancelRequested && extractionFolder) {
        const relative = path.relative(cacheRoot, extractionFolder);
        if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) await fs.rm(extractionFolder, { recursive: true, force: true }).catch(() => {});
      }
      extractionFolder = null; exporting = null;
    });
    return exporting;
  }
  const validatedSidecars = new Map();
  async function validateSidecar(file, source, validate) {
    const [side, native] = await Promise.all([fs.stat(file), fs.stat(source)]);
    const stamp = [side.size, side.mtimeMs, native.size, native.mtimeMs].join(':');
    if (validatedSidecars.get(file)?.stamp === stamp && validatedSidecars.get(file)?.source === source) return true;
    const data = JSON.parse(await fs.readFile(file, 'utf8'));
    if (!validate(data, native)) return false;
    if (validatedSidecars.size >= 512) validatedSidecars.delete(validatedSidecars.keys().next().value);
    validatedSidecars.set(file, { stamp, source });
    return true;
  }
  async function ensureProjectedDecals(manifestFile) {
    const folder = path.dirname(manifestFile);
    const manifest = JSON.parse(await fs.readFile(manifestFile, 'utf8'));
    const scenes = [];
    for (const scene of manifest.scenes || []) {
      if (!/^level\d+$/i.test(path.basename(scene.source || ''))) continue;
      const sidecar = path.join(folder, `scene-${scene.index}-projected-decals-v1.json`);
      try {
        if (await validateSidecar(sidecar, scene.source, (data, stamp) => data.sourceBytes === stamp.size && Math.abs(data.sourceMtimeMs - stamp.mtimeMs) < 1 && Array.isArray(data.decals))) continue;
      } catch { /* older cache or incomplete sidecar */ }
      scenes.push(scene);
    }
    if (scenes.length === 0) return;
    reportProgress({ stage: 'Restoring native map decals', operation: 'Reading projection boxes and graffiti textures without rebuilding geometry.' });
    const request = path.join(folder, 'projected-decals-request.json');
    await fs.writeFile(request, JSON.stringify({ scenes }));
    try {
      const result = await runReader(request, folder, '--raid-projected-decals', update => {
        if (update.progress != null) reportProgress(update);
      });
      for (const warning of result?.warnings || []) await log("Projected decal warning: " + warning);
      await log(`Native projected decals prepared: ${result?.count || 0} in ${scenes.length} scenes`);
    } catch (error) { await log(`Projected decals unavailable for ${manifest.mapId}: ${error.message}`); }
  }
  async function ensureObjectMetadata(manifestFile) {
    const folder = path.dirname(manifestFile);
    const manifest = JSON.parse(await fs.readFile(manifestFile, 'utf8'));
    const stale = [];
    let manifestChanged = false;
    for (const scene of manifest.scenes || []) {
      const expected = path.join(folder, `scene-${scene.index}-objects.json`);
      try {
        if (!await validateSidecar(expected, scene.source, (sidecar, stamp) => sidecar.schemaVersion === 4 && sidecar.sourceBytes === stamp.size && Math.abs(sidecar.sourceMtimeMs - stamp.mtimeMs) <= 1)) stale.push(scene);
        else if (scene.metadata !== expected) { scene.metadata = expected; manifestChanged = true; }
      } catch { stale.push(scene); }
    }
    const mode = await extractionMode();
    if (stale.length && mode === 'compatibility') {
      const request = path.join(folder, 'metadata-request.json');
      await fs.writeFile(request, JSON.stringify({ root: (await installation()).rootPath, mapId: manifest.mapId }));
      reportProgress({ stage: 'Indexing native objects', operation: 'Preserving original scene object identities.', progress: 0 });
      await runReader(request, folder, '--raid-metadata', update => { if (update.progress != null) reportProgress(update); });
      await log(`Native object metadata indexed: ${manifest.mapId}, ${manifest.scenes.length} scenes`);
      return;
    }
    if (stale.length) {
      const requestFile = path.join(folder, 'worker-request.json');
      await fs.writeFile(requestFile, JSON.stringify({ worker: true }));
      const pool = await createPool(mode, folder, requestFile, 'Indexing native objects');
      try {
        const jobs = await Promise.all(stale.map(async scene => ({ id: `metadata-${scene.index}`, type: 'metadata', label: scene.name,
          weight: (await fs.stat(scene.source)).size, payload: { output: folder, scene: { index: scene.index, name: scene.name, source: scene.source, path: scene.path } } })));
        for (const { job, reply } of await pool.run(jobs)) {
          if (!reply.ok) throw new Error(`Native object metadata for ${job.label}: ${reply.error}`);
          manifest.scenes.find(scene => `metadata-${scene.index}` === job.id).metadata = reply.metadata;
        }
        await log(`Native object metadata indexed in parallel: ${manifest.mapId}, ${stale.length} scenes; ${summarize(pool.status())}`);
      } finally { pool.close(); activePool = null; }
      manifestChanged = true;
    }
    if (manifestChanged) {
      const temporary = `${manifestFile}.${randomUUID()}.tmp`;
      await fs.writeFile(temporary, JSON.stringify(manifest, null, 2));
      await fs.rename(temporary, manifestFile);
    }
  }
  async function environmentMap(mapId, variantId = 'original') {
    const maps = await discoverMaps();
    const native = maps.find(entry => entry.id === mapId);
    if (!native || !native.scenes.length || native.diagnostic) throw new Error(native?.diagnostic || 'Choose a discovered playable map.');
    const standard = !variantId || variantId === 'original';
    if (standard && mapId !== 'laboratory') return native;
    const found = await installation();
    if (!variantCache) variantCache = await discoverVariants(found.rootPath, found.version);
    const variant = standard ? defaultReplacement(native, variantCache.variants) :
      variantCache.variants.find(entry => entry.mapId === mapId && entry.id === variantId);
    if (standard && !variant) return native;
    if (variant?.replacesOriginal && variant.loadable && !defaultReplacement(native, [variant]))
      throw new Error('The installed Labs preset does not contain the office scene that Manimal replaces.');
    if (!variant) throw new Error(`The ${variantId} environment for ${mapId} is not installed.`);
    if (!variant.loadable || !(variant.overlay || variant.replacement)) throw new Error(`${variant.displayName} cannot be loaded by the editor yet. ${variant.diagnostics.join(' ')}`);
    const recipe = variant.overlay || variant.replacement;
    const sources = [...recipe.bundles, recipe.hideFile, recipe.moveFile, recipe.manifestFile, recipe.sourcePlugin].filter(Boolean);
    const stamp = JSON.stringify(await Promise.all(sources.map(async source => { const stat = await fs.stat(source); return [source, stat.size, stat.mtimeMs]; })));
    const memo = variantMaps.get(variant.cacheId);
    if (memo?.stamp === stamp) return memo.map;
    const { cache: _cache, ...definition } = native;
    await fs.mkdir(cacheRoot, { recursive: true });
    const requestFile = path.join(cacheRoot, 'variant-request.json');
    const identity = { variantId: variant.id, displayName: variant.displayName, sourceMod: variant.sourceMod };
    await fs.writeFile(requestFile, JSON.stringify({ root: found.rootPath, mapId, definition,
      ...(variant.overlay ? { overlay: { ...variant.overlay, ...identity } } : { replacement: { ...variant.replacement, ...identity } }) }));
    const reply = await runReader(requestFile, cacheRoot, '--raid-variant-definition');
    if (!reply?.definition?.scenes?.length) throw new Error(`${variant.displayName} could not be resolved.`);
    const map = { ...reply.definition, cacheId: variant.cacheId, variantId: variant.id, variantSources: sources.slice(recipe.bundles.length) };
    variantMaps.set(variant.cacheId, { stamp, map });
    const modded = map.scenes.filter(scene => scene.overlay || scene.replacement);
    await log(`Variant ${variant.cacheId} resolved: ${map.scenes.length} scenes, ${modded.length} from the mod (${modded.map(scene => scene.name).join(', ')})`);
    return map;
  }
  async function variantCacheSummary(variant) {
    const home = path.join(cacheRoot, 'maps', variant.cacheId);
    try {
      const current = JSON.parse(await fs.readFile(path.join(home, 'current.json'), 'utf8'));
      const stat = await fs.stat(path.join(home, current.folder, 'manifest.json'));
      return { status: current.verified ? 'Ready to load' : 'Experimental support', cacheSizeBytes: current.cacheSizeBytes || 0, lastExtracted: stat.mtime.toISOString(), verified: !!current.verified };
    } catch { /* no cache */ }
    try { const failed = JSON.parse(await fs.readFile(path.join(home, 'last-error.json'), 'utf8')); return { status: 'Extraction failed', diagnostic: failed.message }; }
    catch { return { status: 'Extraction required' }; }
  }
  async function loadMap(mapId, options = {}) {
    const map = await environmentMap(mapId, options.variantId);
    const cacheId = map.cacheId || map.id;
    if (currentCacheId && currentCacheId !== cacheId) await command({ action: 'unload' }).catch(() => {});
    const viewer = await start();
    if (viewer.state === 'loading') throw new Error('Finish or cancel the current map load first.');
    const prepareStarted = Date.now();
    const manifest = await exportMap(map, options.rebuild === true);
    await ensureObjectMetadata(manifest);
    if (!cancelRequested) await ensureProjectedDecals(manifest);
    if (cancelRequested) throw new Error('Map loading was canceled.');
    loadStarted = Date.now(); currentMapId = mapId; currentCacheId = cacheId;
    reportProgress({ stage: 'Loading environment geometry', operation: `Creating ${map.displayName} in Unity.`, progress: 0, cache: lastCacheReused });
    let vanillaPath = '';
    try {
      const found = await installation();
      const overlay = await readVanillaSpawns(found.serverPath, mapId);
      if (overlay.hasLoot || overlay.hasCharacters) {
        const output = path.join(path.dirname(manifest), 'vanilla-spawns-v1.json');
        await fs.writeFile(output, JSON.stringify(overlay));
        vanillaPath = output;
      }
    } catch (error) {
      await log(`Vanilla spawn overlay unavailable for ${mapId}: ${error.message}`);
    }
    if (cancelRequested) throw new Error('Map loading was canceled.');
    const performanceMode = cachedLoadTier(await extractionMode(), os.totalmem(), os.freemem(), os.availableParallelism?.() ?? os.cpus().length);
    const result = await command({ action: 'load', path: manifest, payload: vanillaPath, performanceMode, availableMemoryGB: os.freemem() / 1073741824 });
    await log(`Map load requested: ${mapId}: ${manifest}; cache preparation ${((loadStarted - prepareStarted) / 1000).toFixed(2)} s; estimated loading tier ${performanceMode}`);
    return { ...result, manifest, mapId };
  }
  async function loadFactory() { return loadMap('factory4_day'); }
  async function cacheAction(mapId, action, variantId = 'original') {
    const map = await environmentMap(mapId, variantId);
    const info = await cacheInfo(map);
    if (action === 'info' || action === 'validate') return { ok: true, ...info };
    if (action === 'open') { const folder = info.folder || homeOf(map); await fs.mkdir(folder, { recursive: true }); return { ok: true, folder }; }
    if (action === 'delete') {
      if (currentCacheId === (map.cacheId || map.id) && (await status()).state === 'loaded') throw new Error('Unload this map before deleting its cache.');
      const home = homeOf(map);
      const relative = path.relative(cacheRoot, home);
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Unsafe map cache path.');
      await fs.rm(home, { recursive: true, force: true });
      if (info.legacy && info.folder && /^factory-[a-f0-9]{12}$/.test(path.basename(info.folder)) && path.dirname(info.folder) === cacheRoot)
        await fs.rm(info.folder, { recursive: true, force: true });
      await pruneUnreferencedSharedAssets();
      return { ok: true, status: 'Extraction required' };
    }
    if (action === 'rebuild') {
      if (currentCacheId === (map.cacheId || map.id) && (await status()).state === 'loaded') throw new Error('Unload this map before rebuilding its cache.');
      // Rebuilding extracts and validates the cache without opening the map in the editor.
      return prepareMap(mapId, { rebuild: true, variantId });
    }
    throw new Error('Unknown map cache action.');
  }
  async function send(input) {
    if (!['status', 'drain', 'unload', 'marker', 'create-marker', 'delete-marker', 'delete-local-marker', 'clear-markers', 'select-marker', 'mode', 'axes', 'focus', 'marker-visibility', 'zone-visibility', 'preview-visibility', 'preview-state', 'snap-surface', 'world-reset-pending', 'render-mode', 'detail-distance', 'perf-overlay', 'notice', 'response', 'save-result', 'workspace', 'menu', 'focus-window', 'loading-progress', 'pause-menu', 'pause-action', 'pack-snapshot', 'catalog-snapshot', 'catalog-icons', 'screenshot'].includes(input?.action)) throw new Error('Invalid viewer command.');
    if (input.action === 'screenshot' && (typeof input.path !== 'string' || path.dirname(path.resolve(input.path)) !== cacheRoot || path.extname(input.path).toLowerCase() !== '.png')) throw new Error('Screenshots must stay in the raid editor cache.');
    if (['clear-markers', 'unload'].includes(input.action)) previewEpoch.clear();
    if (input.action === 'delete-marker' || (input.action === 'preview-state' && input.kind === 'clear'))
      previewEpoch.delete(input.id);
    const result = await command(input);
    if (input.action === 'unload' && result.ok) { currentMapId = ''; currentCacheId = ''; }
    if (['marker', 'delete-marker', 'clear-markers', 'unload'].includes(input.action)) await log(`${input.action}: ${input.id || 'all'}; ${result.ok ? 'ok' : result.message}`);
    return result;
  }
  async function previewItem(input) {
    if (!getItemPreview || typeof input?.pointId !== 'string' || typeof input.sourceId !== 'string' || !/^[a-f0-9]{24}$/.test(input.sourceId)) throw new Error('Choose a supported item.');
    const epoch = ++previewSequence;
    previewEpoch.set(input.pointId, epoch);
    input._epoch = epoch;
    await command({ action: 'preview-state', id: input.pointId, kind: 'loading' });
    const displayIfCurrent = async manifestPath => {
      if (previewEpoch.get(input.pointId) !== epoch)
        return { ok: true, skipped: true, message: 'Outdated item preview ignored.' };
      return command({ action: 'item-preview', id: input.pointId, path: manifestPath });
    };
    const build = input.weaponBuild || null;
    if (build && (build.baseId !== input.sourceId || !Array.isArray(build.parts) || build.parts.length > 100 || JSON.stringify(build).length > 100000))
      throw new Error('Choose a valid build for this weapon placement.');
    const key = build ? ['weapon-spawn-v1', input.sourceId, build] : ['native-v3', input.sourceId, input.asset?.sha256 || null];
    const id = createHash('sha256').update(JSON.stringify(key)).digest('hex').slice(0, 24);
    const folder = path.join(cacheRoot, 'item-previews', id);
    const manifest = path.join(folder, 'item.json');
    const cached = await fs.access(manifest).then(() => true, () => false);
    if (cached) return displayIfCurrent(manifest);
    const preview = (await getItemPreview(input.sourceId, input.asset || null, build)).preview;
    if (!preview?.meshes?.length) throw new Error('This item has no visible model meshes.');
    await fs.mkdir(folder, { recursive: true });
    const parts = [];
    for (let partIndex = 0; partIndex < preview.meshes.length; partIndex++) {
      const source = preview.meshes[partIndex];
      const positions = Buffer.from(source.positions, 'base64');
      const indices = Buffer.from(source.indices, 'base64');
      const normals = source.normals ? Buffer.from(source.normals, 'base64') : null;
      const uv = source.uv ? Buffer.from(source.uv, 'base64') : null;
      const count = positions.length / 12, indexCount = indices.length / 4;
      if (!Number.isInteger(count) || count < 1 || count > 250000 || !Number.isInteger(indexCount) || indexCount < 3) continue;
      const bytes = Buffer.alloc(12 + count * 32 + indexCount * 4);
      bytes.write('SPTI', 0); bytes.writeUInt32LE(count, 4); bytes.writeUInt32LE(indexCount, 8);
      for (let i = 0; i < count; i++) {
        const offset = 12 + i * 32;
        bytes.writeFloatLE(-positions.readFloatLE(i * 12), offset); bytes.writeFloatLE(positions.readFloatLE(i * 12 + 4), offset + 4); bytes.writeFloatLE(positions.readFloatLE(i * 12 + 8), offset + 8);
        bytes.writeFloatLE(normals ? -normals.readFloatLE(i * 12) : 0, offset + 12);
        bytes.writeFloatLE(normals ? normals.readFloatLE(i * 12 + 4) : 1, offset + 16);
        bytes.writeFloatLE(normals ? normals.readFloatLE(i * 12 + 8) : 0, offset + 20);
        bytes.writeFloatLE(uv ? uv.readFloatLE(i * 8) : 0, offset + 24);
        bytes.writeFloatLE(uv ? uv.readFloatLE(i * 8 + 4) : 0, offset + 28);
      }
      for (let i = 0; i + 2 < indexCount; i += 3) {
        bytes.writeUInt32LE(indices.readUInt32LE(i * 4), 12 + count * 32 + i * 4);
        bytes.writeUInt32LE(indices.readUInt32LE((i + 2) * 4), 12 + count * 32 + (i + 1) * 4);
        bytes.writeUInt32LE(indices.readUInt32LE((i + 1) * 4), 12 + count * 32 + (i + 2) * 4);
      }
      const file = `${partIndex}.sptm`;
      await fs.writeFile(path.join(folder, file), bytes);
      const material = source.materials?.[0] || {};
      let texture = '';
      if (material.map && preview.textures?.[material.map]) {
        texture = `${partIndex}.png`;
        await fs.writeFile(path.join(folder, texture), Buffer.from(preview.textures[material.map].split(',').at(-1), 'base64'));
      }
      parts.push({ file, texture, color: material.color || [1, 1, 1] });
    }
    if (!parts.length) throw new Error('The native item mesh could not be converted for the viewer.');
    await fs.writeFile(manifest, JSON.stringify({ meshes: parts }));
    const result = await displayIfCurrent(manifest);
    await log(`Item preview ${input.sourceId}: ${parts.length} mesh parts; ${result.message || 'loaded'}`);
    return result;
  }
  async function launchEditor() {
    const reply = await start();
    await command({ action: 'focus-window' }).catch(() => {});
    return { ok: true, ...reply };
  }
  async function uiAssets() {
    const found = await installation();
    const folder = path.join(cacheRoot, 'ui-assets', String(found.version).replace(/[^a-z0-9.-]/gi, '_'));
    const manifest = path.join(folder, 'ui-assets.json');
    try { const value = JSON.parse(await fs.readFile(manifest, 'utf8')); if (value.schemaVersion === 1) return { ok: true, folder, ...value }; } catch { /* extract */ }
    await fs.mkdir(folder, { recursive: true });
    const requestFile = path.join(folder, 'request.json');
    await fs.writeFile(requestFile, JSON.stringify({ root: found.rootPath }));
    const reply = await runReader(requestFile, folder, '--raid-ui-assets');
    await log(`Native location art extracted: region map ${reply.regionMap ? 'found' : 'missing'}, ${Object.keys(reply.banners || {}).length} banners`);
    return { ok: true, folder, ...reply };
  }
  let variantCache = null;
  async function locations(refresh = false, report = true) {
    const started = Date.now();
    if (report) { discoveryState = { started, warnings: [] }; reportDiscovery({ step: 1, stage: 'Locating the configured game installation', detail: '', progress: -1 }, true); }
    try {
      const found = await installation();
      if (report) reportDiscovery({ detail: found.rootPath, progress: 1 }, true);
      const maps = await discoverMaps(refresh, report);
      if (report) reportDiscovery({ step: 5, stage: 'Discovering installed environments', detail: 'Inspecting installed map mods.', current: '', progress: -1 }, true);
      if (refresh || !variantCache) variantCache = await discoverVariants(found.rootPath, found.version);
      for (const failure of variantCache.failures) await log(`Map variant provider ${failure.provider} failed: ${failure.message}`);
      for (const variant of variantCache.variants) if (variant.loadable) variant.cache = await variantCacheSummary(variant);
      const built = buildLocations(maps, variantCache.variants);
      const warnings = [...variantCache.failures.map(failure => `${failure.provider}: ${failure.message}`),
        ...variantCache.variants.filter(entry => entry.replacesOriginal && !entry.loadable).flatMap(entry => entry.diagnostics),
        ...maps.filter(map => map.warning).map(map => `${map.displayName}: ${map.warning}`)];
      if (report) reportDiscovery({ step: 6, stage: 'Validating supported locations', detail: `${built.filter(location => location.available).length} of ${built.length} locations available; ${variantCache.variants.length} modded environments detected.`,
        progress: 1, warnings, done: true }, true);
      await log(`Location discovery finished in ${((Date.now() - started) / 1000).toFixed(1)} s (${discoveryState.registry || 'session'} registry)`);
      return { ok: true, gameVersion: found.version, sptPath: found.rootPath, providers: variantCache.providers,
        locations: built, variants: variantCache.variants, discoverySeconds: (Date.now() - started) / 1000, registry: discoveryState.registry || 'session' };
    } catch (error) {
      if (report) reportDiscovery({ error: error.message, done: true }, true);
      throw error;
    }
  }
  async function resolveEnvironment(mapId, variantId = 'original') {
    const { locations: all } = await locations(false, false);
    for (const location of all) {
      const entry = location.variants.find(item => item.mapId === mapId && item.id === (variantId || 'original'));
      if (entry) return { location, variant: entry };
    }
    return null;
  }
  function dispose() { if (processHandle) { processHandle.kill(); processHandle = null; } currentMapId = ''; currentCacheId = ''; }
  async function cancelLoad() {
    cancelRequested = true;
    if (extractionChild) extractionChild.kill();
    activePool?.cancel();
    try { await command({ action: 'unload' }); } catch { /* viewer may be closed */ }
    currentMapId = ''; currentCacheId = '';
    await log('Map loading canceled by user.');
    return { ok: true, canceled: true };
  }
  async function loggedPreview(input) {
    try { return await previewItem(input); }
    catch (error) {
      if (input?.pointId && previewEpoch.get(input.pointId) === input._epoch)
        await command({ action: 'preview-state', id: input.pointId, kind: 'idle' }).catch(() => {});
      await log(`Item preview failed for ${input?.sourceId || 'unknown'}: ${error.message}`); throw error;
    }
  }
  async function prepareMap(mapId, options = {}) {
    const map = await environmentMap(mapId, options.variantId);
    const started = Date.now();
    const manifest = await exportMap(map, options.rebuild === true);
    const extracted = Date.now();
    await ensureObjectMetadata(manifest);
    return { ok: true, manifest, extractionSeconds: (extracted - started) / 1000, metadataSeconds: (Date.now() - extracted) / 1000, scheduler: schedulerStatus };
  }
  return { environmentMap, start, launchEditor, uiAssets, locations, resolveEnvironment, status, discoverMaps, loadMap, loadFactory, cacheAction, cancelLoad, send, previewItem: loggedPreview, dispose, diagnostic, extractionSettings, setExtractionMode, prepareMap };
}

module.exports = { createRaidViewer };
