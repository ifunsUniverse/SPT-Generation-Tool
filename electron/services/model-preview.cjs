const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const os = require('node:os');
const { loadCatalog, readJson } = require('./catalog.cjs');
const { describeBot } = require('./bot-metadata.cjs');
const { createPreviewCache } = require('./preview-cache.cjs');
const { validateAppearance } = require('./clothing.cjs');

const PREVIEW_VERSION = 9;
const customizationCache = new Map();
async function customizationAt(file) {
  const info = await fs.stat(file), stamp = `${info.size}:${info.mtimeMs}`;
  if (customizationCache.get(file)?.stamp === stamp) return customizationCache.get(file).value;
  const value = await readJson(file); if (customizationCache.size >= 4) customizationCache.clear();
  customizationCache.set(file, { stamp, value }); return value;
}
function highest(pool = {}) { return Object.keys(pool).filter(id => pool[id] > 0).sort((a, b) => pool[b] - pool[a])[0]; }
async function gameRoot(serverPath) {
  for (const root of [serverPath, path.dirname(serverPath)]) {
    const windows = path.join(root, 'EscapeFromTarkov_Data', 'StreamingAssets', 'Windows');
    try { await fs.access(path.join(windows, 'Windows.json')); return windows; } catch {}
  }
  throw new Error('Character assets were not found beside this SPT installation. The game client folder must contain EscapeFromTarkov_Data/StreamingAssets/Windows.');
}
async function modelRequest(catalog, role, options = {}) {
  if (typeof role !== 'string' || !catalog.bots.has(role)) throw new Error('Select a bot from your installed catalog.');
  const root = await gameRoot(catalog.installation.serverPath);
  const customization = catalog.modStatus?.snapshotAvailable ? catalog.customization
    : await customizationAt(path.join(catalog.installation.serverPath, 'SPT_Data', 'database', 'templates', 'customization.json'));
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw new Error('Invalid character preview options.');
  validateAppearance(options.appearance, customization);
  const equipment = options.equipment ?? {};
  if(typeof equipment !== 'object' || Array.isArray(equipment) || Object.keys(equipment).length>30)throw new Error('Invalid equipment preview selections.');
  for(const [slot,pool] of Object.entries(equipment))if(!catalog.equipment.has(slot) || !Array.isArray(pool) || pool.length>100 || pool.some(id=>!catalog.equipment.get(slot).has(id)))throw new Error(`Choose compatible equipment for ${slot}.`);
  const bot = catalog.bots.get(role), parts = [];
  for (const part of ['body', 'feet', 'head']) {
    const id = options.appearance?.[part] || highest(bot.appearance?.[part]);
    const bundle = customization[id]?._props?.Prefab?.path;
    if (!bundle) throw new Error(`This bot has no ${part} appearance in your installed database.`);
    parts.push({ part, bundle });
  }
  for (const part of ['ArmorVest', 'TacticalVest', 'Backpack', 'Headwear', 'FaceCover', 'Eyewear', 'Earpiece']) {
    if(options.hideEquipment) continue;
    if(equipment[part]?.length===0)continue;
    if (!equipment[part] && (bot.chances?.equipment?.[part] ?? 100) < 50) continue;
    const id = equipment[part]?.[0] || highest(bot.inventory?.equipment?.[part]);
    const bundle = catalog.templates[id]?._props?.Prefab?.path;
    if (bundle) parts.push({ part, bundle });
    if (bundle && part === 'Headwear') {
      const modId = bot.inventory?.mods?.[id]?.mod_equipment?.[0];
      const modBundle = catalog.templates[modId]?._props?.Prefab?.path;
      if (modBundle) parts.push({ part, bundle: modBundle, attachment: { bundle, slot: 'mod_equipment' } });
    }
  }
  const nativeManifest=await readJson(path.join(root,'Windows.json'));
  for(const p of parts){const file=path.resolve(root,p.bundle);if(!file.startsWith(path.resolve(root)+path.sep))throw Error('Invalid game asset path.');if(!nativeManifest[p.bundle])try{if((await fs.stat(file)).isFile())nativeManifest[p.bundle]={Dependencies:[]};}catch{}}
  const missing=parts.filter(p=>!nativeManifest[p.bundle]&&!catalog.previewFiles?.some(f=>f.key===p.bundle));
  const modFiles=missing.length?await require('./mod-content.cjs').closure(catalog,missing.map(p=>p.bundle),nativeManifest):[];
  catalog={...catalog,previewFiles:[...(catalog.previewFiles||[]),...modFiles]};
  const manifest = await fs.stat(path.join(root, 'Windows.json'));
  const stamps = await Promise.all(parts.map(async p => {
    const target = catalog.previewFiles?.find(f=>f.key===p.bundle)?.file || path.resolve(root, p.bundle);
    if (!catalog.previewFiles?.some(f=>f.key===p.bundle&&f.file===target) && !target.startsWith(path.resolve(root) + path.sep)) throw new Error('Invalid game asset path.');
    const info = await fs.stat(target); return [info.size, info.mtimeMs];
  }));
  const key = createHash('sha256').update(JSON.stringify({ version: PREVIEW_VERSION, root, parts, stamps, manifest: manifest.mtimeMs })).digest('hex');
  return { request: { root, parts, bundleFiles:catalog.previewFiles || [] }, key };
}
function createModelPreview(settings, cacheRoot, helper, options = {}) {
  const optionsBundleImports=options.bundleImports;
  const optionsWeaponPreview=options.weaponPreview;
  const animationJobs = new Map();
  let animationData;
  let selection = 0, generation = 0, disposed = false, session, starting;
  let batch = { total: 0, completed: 0, failed: 0, batchSize: 5, batchNumber: 0, batchCompleted: 0, batchRoles: [], preloading: false, available: false };
  const publish = () => options.onProgress?.(status());
  const cache = createPreviewCache(cacheRoot, options.decode || decode, { ...options.cacheOptions, onChange: publish });
  function status() { return { ...batch, batchRoles: [...batch.batchRoles], ...cache.status() }; }
  async function context() {
    const saved = await settings.load();
    return loadCatalog(saved.directory);
  }
  async function decode(request, target, signal, background, mode) {
    const input = path.join(cacheRoot, `request-${randomUUID()}.json`);
    await fs.writeFile(input, JSON.stringify(request));
    try {
      await new Promise((resolve, reject) => {
        const child = execFile(helper, [input, target, ...(mode ? [mode] : [])], { windowsHide: true, timeout: 120000, maxBuffer: 1024 * 1024, signal }, (error, stdout) => {
          if (!error) return resolve();
          let message; try { message = JSON.parse(stdout.trim().split('\n').at(-1)).message; } catch {}
          reject(new Error(message || (error.code === 'ENOENT' ? 'The character model reader is missing. Rebuild or reinstall the app.' : signal.aborted ? 'Preview cache closed.' : 'The character model could not be read from this installation.')));
        });
        if (background && child.pid) { try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {} }
      });
    } finally { await fs.rm(input, { force: true }); await fs.rm(target.replace(/\.json$/, '.tmp'), { force: true }).catch(() => {}); }
  }
  async function animations() {
    const catalog = await context(), root = await gameRoot(catalog.installation.serverPath);
    const files = ['assets/content/commonprefabs/playersuperior.bundle','assets/content/characters/character/skeleton.bundle', 'assets/content/characters/animations/character_animations.bundle'];
    const stamps = await Promise.all(files.map(async file => { const s = await fs.stat(path.join(root, file)); return [s.size, s.mtimeMs]; }));
    const key = createHash('sha256').update(JSON.stringify({ version: 4, root, stamps })).digest('hex');
    if (animationData?.key === key) return { ok: true, library: animationData.library };
    if (animationJobs.has(key)) return animationJobs.get(key).promise;
    const controller = new AbortController();
    const promise = (async () => {
      await fs.mkdir(cacheRoot, { recursive: true });
      const target = path.join(cacheRoot, `animations-${key}.json`);
      let library;
      try {
        library = await readJson(target);
        if (![1,2].includes(library.version) || !library.bones?.length || !library.clips?.length) throw new SyntaxError('Invalid animation cache');
      } catch (error) {
        if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
        await decode({ root }, target, controller.signal, false, '--animations');
        library = await readJson(target);
      }
      if (disposed) throw new Error('Preview cache closed.');
      animationData = { key, library }; return { ok: true, library };
    })().finally(() => animationJobs.delete(key));
    animationJobs.set(key, { promise, controller }); return promise;
  }
  async function load(role, options) {
    const current = ++selection;
    let catalog = await context();
    const modPath=path.join(catalog.installation.modsPath,'SPT-Generation');
    let custom=[];try{custom=(await readJson(path.join(modPath,'content','generations.json'))).items || [];}catch(e){if(e.code!=='ENOENT')throw e;}
    catalog={...catalog,templates:{...catalog.templates},equipment:new Map([...catalog.equipment].map(([s,ids])=>[s,new Set(ids)])),previewFiles:[]};
    const selected=new Set(Object.values(options?.equipment || {}).flat());
    for(const item of custom){
      const base=catalog.templates[item.cloneFrom];if(!base)continue;
      const template=structuredClone(base);template._id=item.id;template._props={...template._props,...item.overrides};
      if(item.asset && selected.has(item.id)){
        if(!optionsBundleImports)throw Error('Custom appearance loader is unavailable.');
        const spec=await optionsBundleImports.source({catalog,modPath},item.asset);
        catalog.previewFiles.push(...spec.files);template._props.Prefab={...template._props.Prefab,path:item.asset.bundleKey};
      }
      catalog.templates[item.id]=template;
      for(const ids of catalog.equipment.values())if(ids.has(item.cloneFrom))ids.add(item.id);
    }
    const entry = await modelRequest(catalog, role, options);
    if (disposed || current !== selection) throw new Error('Preview selection changed.');
    cache.pin(entry.key);
    const result = await cache.get(entry);
    if (disposed || current !== selection) throw new Error('Preview selection changed.');
    const model=optionsWeaponPreview?await require('./character-weapons.cjs').addCharacterWeapons(result.model,catalog,role,options||{},optionsWeaponPreview,()=>!disposed&&current===selection):result.model;
    if(disposed||current!==selection)throw Error('Preview selection changed.');
    return { ok: true, role, ...result,model };
  }
  async function batches(currentSession, token) {
    while (!disposed && token === generation && currentSession.remaining.length) {
      const roles = currentSession.remaining.splice(0, 5); batch.batchRoles = roles; batch.batchNumber++; batch.batchCompleted = 0; publish();
      await Promise.all(roles.map(async role => {
        let failed = false;
        try { const entry = await modelRequest(currentSession.catalog, role); if (token !== generation || disposed) return; await cache.get(entry, true); }
        catch { failed = true; }
        if (token === generation && !disposed) { batch.completed++; batch.batchCompleted++; if (failed) batch.failed++; publish(); }
      }));
    }
    if (token === generation && !disposed) { batch.preloading = false; batch.batchRoles = []; publish(); }
  }
  async function start() {
    if (disposed) return status();
    if (starting) return starting;
    starting = (async () => {
      try {
        const catalog = await context(), directory = catalog.installation.serverPath;
        if (disposed) return status();
        if (session?.directory === directory) return status();
        await gameRoot(directory);
        const roles = [...catalog.bots].map(([role, bot]) => ({ role, name: describeBot(role, bot, catalog).name })).sort((a, b) => a.name.localeCompare(b.name)).map(b => b.role);
        const token = ++generation;
        session = { directory, catalog, remaining: roles };
        batch = { total: roles.length, completed: 0, failed: 0, batchSize: 5, batchNumber: 0, batchCompleted: 0, batchRoles: [], preloading: true, available: true };
        publish(); void batches(session, token); return status();
      } catch (error) {
        generation++; session = null;
        batch = { ...batch, preloading: false, available: false, message: error.message }; publish(); return status();
      }
    })();
    try { return await starting; } finally { starting = null; }
  }
  async function prioritize(roles) {
    if (!Array.isArray(roles) || roles.length > 5 || roles.some(r => typeof r !== 'string')) throw new Error('Choose up to five NPC previews to prepare.');
    await start();
    if (session) {
      const wanted = [...new Set(roles)].filter(role => session.remaining.includes(role));
      session.remaining = [...wanted, ...session.remaining.filter(role => !wanted.includes(role))];
    }
    return { ok: true, ...status() };
  }
  return { load, animations, start, prioritize, status, cancel: () => { selection++; }, dispose: () => { disposed = true; generation++; selection++; for (const job of animationJobs.values()) job.controller.abort(); animationJobs.clear(); animationData = null; cache.dispose(); } };
}
module.exports = { createModelPreview, modelRequest, highest, gameRoot };
