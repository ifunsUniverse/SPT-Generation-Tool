const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { loadCatalog, publicCatalog, itemDetails, readJson } = require('./catalog.cjs');
const { KINDS, ID, newId, emptyDocument, validateDocument, createDraft } = require('./content-validation.cjs');
const { inspectInstallation } = require('./installation.cjs');
const { MOD_FOLDER, supportsCompanion, readBundledCompanion, scanCompanion } = require('./companion-installation.cjs');
const hash = value => createHash('sha256').update(value).digest('hex');

function createContentService(settings, bundlePath, bundleImports) {
  let queue = Promise.resolve();
  const serial = callback => { const work = queue.then(callback); queue = work.catch(() => {}); return work; };
  async function context() {
    const saved = await settings.load();
    if (!saved.directory) throw new Error('Connect and save your SPT directory first.');
    const catalog = await loadCatalog(saved.directory);
    return { catalog, modPath: path.join(catalog.installation.modsPath, MOD_FOLDER) };
  }
  async function safeDirectory(directory, boundary) {
    const relative = path.relative(boundary, directory);
    if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('The mod path must remain inside the selected SPT installation.');
    const root = await fs.realpath(boundary);
    let segment = boundary;
    for (const part of relative.split(path.sep).filter(Boolean)) {
      segment = path.join(segment, part);
      try { const stat = await fs.lstat(segment); if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('The generation mod must use regular folders inside the installation.'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; await fs.mkdir(segment); }
    }
    const real = await fs.realpath(directory);
    const realRelative = path.relative(root, real);
    if (realRelative.startsWith('..') || path.isAbsolute(realRelative)) throw new Error('A linked folder points outside your SPT installation. Select a regular installation folder.');
    if ((await fs.lstat(directory)).isSymbolicLink()) throw new Error('The generation mod must use a regular folder.');
  }
  async function assertOwned(ctx) {
    const { modPath, catalog } = ctx;
    await safeDirectory(modPath, catalog.installation.serverPath);
    try {
      const marker = await readJson(path.join(modPath, 'loader-manifest.json'));
      if (marker.modGuid !== 'com.sptgeneration.server') throw new Error('This folder belongs to another mod.');
      return true;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const files = await fs.readdir(modPath);
      if (files.length) throw new Error('SPT-Generation already exists without its ownership manifest. Restore the manifest before writing.');
      return false;
    }
  }
  async function atomic(file, bytes) {
    const temporary = `${file}.${randomUUID()}.tmp`;
    try { await fs.writeFile(temporary, bytes, { flag: 'wx' }); await fs.rename(temporary, file); }
    finally { await fs.rm(temporary, { force: true }).catch(() => {}); }
  }
  async function writeCompanionBinary(target, bytes, expectedHash, backupDirectory, prefix, closeHint) {
    let previous;
    try { previous = await fs.readFile(target); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (previous) {
      const digest = hash(previous);
      if (digest === expectedHash) return;
      await fs.writeFile(path.join(backupDirectory, prefix + '-' + digest.slice(0, 16) + '.dll'), previous, { flag: 'wx' })
        .catch(error => { if (error.code !== 'EEXIST') throw error; });
    }
    try { await atomic(target, bytes); }
    catch (error) {
      if (['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) {
        throw new Error('Windows could not replace ' + path.basename(target) + '. Close ' + closeHint + ', then retry Install companions. If it is already closed, check that the SPT folder is writable.', { cause: error });
      }
      throw error;
    }
  }
  async function load(ctx, { deferLootPools = false } = {}) {
    try { const doc = await readJson(path.join(ctx.modPath, 'content', 'generations.json')); if(!deferLootPools&&doc.items?.some(i=>i.lootDistribution?.enabled))await require('./loot-distribution.cjs').ensureLootIndex(ctx.catalog);return validateDocument(doc, ctx.catalog, { deferLootPools }); }
    catch (error) { if (error.code === 'ENOENT') return emptyDocument(); throw new Error(`Saved generations could not be loaded: ${error.message}`); }
  }
  async function clientStatus(ctx,manifest){
    const root=ctx.catalog.installation.rootPath,folder=path.join(root,'BepInEx','plugins','SPT-Generation');
    let available=false;try{available=(await fs.stat(path.join(root,'BepInEx','core','BepInEx.dll'))).isFile();}catch{}
    let installed=false;if(manifest.client)try{const marker=await readJson(path.join(folder,'loader-manifest.json')),config=await readJson(path.join(folder,'client-settings.json'));installed=marker.modGuid==='com.sptgeneration.client'&&hash(await fs.readFile(path.join(folder,'SPT.Generation.Client.dll')))===manifest.client.sha256&&config.runtimeFile===path.join(ctx.modPath,'behavior-runtime.json')&&(config.storyEncountersEnabled!==false)===(manifest.storyEncountersEnabled!==false);}catch{}
    return{clientRequired:!!manifest.client,clientAvailable:available,clientInstalled:installed,clientPath:folder};
  }
  async function installClient(ctx,manifest){
    if(!manifest.client)return;
    const state=await clientStatus(ctx,manifest);if(!state.clientAvailable)return;
    const file=path.join(bundlePath,'SPT.Generation.Client.dll'),bytes=await fs.readFile(file);if(hash(bytes)!==manifest.client.sha256)throw Error('The bundled behavior companion is damaged.');
    await safeDirectory(state.clientPath,ctx.catalog.installation.rootPath);
    try{const marker=await readJson(path.join(state.clientPath,'loader-manifest.json'));if(marker.modGuid!=='com.sptgeneration.client')throw Error('The client companion folder belongs to another mod.');}catch(e){if(e.code!=='ENOENT')throw e;if((await fs.readdir(state.clientPath)).length)throw Error('The behavior client folder has files without its ownership manifest.');}
    const target=path.join(state.clientPath,'SPT.Generation.Client.dll');
    await writeCompanionBinary(target, bytes, manifest.client.sha256, path.join(ctx.modPath, 'backups'), 'client', 'Escape from Tarkov');
    await atomic(path.join(state.clientPath,'client-settings.json'),JSON.stringify({runtimeFile:path.join(ctx.modPath,'behavior-runtime.json'),storyEncountersEnabled:manifest.storyEncountersEnabled!==false},null,2));await atomic(path.join(state.clientPath,'loader-manifest.json'),JSON.stringify({modGuid:'com.sptgeneration.client',version:manifest.version,sha256:manifest.client.sha256},null,2));
  }
  async function status(ctx, doc) {
    const companion = await scanCompanion(ctx.catalog.installation, bundlePath);
    let runtime = null;
    if (companion.installed) {
      try { runtime = await readJson(path.join(ctx.modPath, 'runtime-status.json')); }
      catch (e) { if (e.code !== 'ENOENT' && !(e instanceof SyntaxError)) throw e; }
    }
    let documentHash = null;
    try { documentHash = hash(await fs.readFile(path.join(ctx.modPath, 'content', 'generations.json'))); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    return { ...companion, documentRevision: doc.revision, runtime, restartRequired: !runtime || runtime.loaderVersion !== companion.version || runtime.documentRevision !== doc.revision || runtime.documentHash !== documentHash || runtime.success !== true };
  }
  async function workspace(options) {
    const ctx = await context(); const document = await load(ctx, options);
    return { ok: true, document, catalog: publicCatalog(ctx.catalog), status: await status(ctx, document) };
  }
  async function rescan() {
    const saved = await settings.load();
    const installation = await inspectInstallation(saved.directory);
    if (!installation.valid) throw new Error(installation.message);
    return { ok: true, status: await scanCompanion(installation, bundlePath) };
  }
  async function install(expectedServerPath) {
    return serial(async () => {
      const ctx = await context();
      const installation = ctx.catalog.installation;
      if (expectedServerPath != null && expectedServerPath !== installation.serverPath) throw new Error('The selected SPT folder changed. Rescan before installing.');
      if (!supportsCompanion(installation.displayVersion)) throw new Error('This companion build requires SPT 4.1.6-4.1.x. Rebuild the companion for a different SPT release.');
      const previous = await scanCompanion(installation, bundlePath);
      if (['blocked', 'bundle-unavailable', 'unsupported'].includes(previous.companionState)) throw new Error(previous.message);
      const { manifest, dll } = await readBundledCompanion(bundlePath);
      const alreadyOwned = await assertOwned(ctx);
      const marker = path.join(ctx.modPath, 'loader-manifest.json');
      const manifestBytes = JSON.stringify(manifest, null, 2);
      // Mark a fresh folder before adding files so interrupted first installs can be retried.
      if (!alreadyOwned) await atomic(marker, manifestBytes);
      const contentDir = path.join(ctx.modPath, 'content');
      await safeDirectory(contentDir, ctx.catalog.installation.serverPath);
      await safeDirectory(path.join(ctx.modPath, 'backups'), ctx.catalog.installation.serverPath);
      const target = path.join(ctx.modPath, 'SPT.Generation.dll');
      await writeCompanionBinary(target, dll, manifest.sha256, path.join(ctx.modPath, 'backups'), 'loader', 'the SPT server');
      // Do not advertise a newer loader until the DLL is in place.
      if (alreadyOwned && !(await fs.readFile(marker)).equals(Buffer.from(manifestBytes))) await atomic(marker, manifestBytes);
      const file = path.join(contentDir, 'generations.json');
      try { await fs.writeFile(file, JSON.stringify(emptyDocument(), null, 2) + '\n', { flag: 'wx' }); }
      catch (e) { if (e.code !== 'EEXIST') throw e; }
      await installClient(ctx,manifest);
      const document = await load(ctx);
      return { ok: true, status: await status(ctx, document) };
    });
  }
  async function save(input) {
    return serial(async () => {
      const ctx = await context();
      if (!KINDS.includes(input?.kind) || !input.definition || !ID.test(input.definition.id)) throw new Error('Invalid generation request.');
      await assertOwned(ctx);
      if (input.kind === 'traders' && await require('./tradergen-import.cjs').traderGenHasId(ctx.catalog.installation.modsPath, input.definition.id)) throw new Error('That trader ID is already installed through TraderGen in this SPT copy. Use only one version of the trader per installation.');
      const previous = await load(ctx);
      const previousStatus = await status(ctx, previous);
      if(input.kind==='items'&&input.definition.nightVision!=null&&!previousStatus.clientInstalled)throw Error('Update companions before saving Night Vision effects.');
      if(input.kind==='items'&&input.definition.limbRepair!=null&&!previousStatus.clientInstalled)throw Error('Update companions before saving an item with blackout repair.');
      if(input.kind==='items'&&input.definition.canUnlockAllDoors&&!previousStatus.clientInstalled)throw Error('Install or update the client companion before saving a key that unlocks all doors.');
      if(input.kind==='bots'&&(input.definition.behavior?.enabled||input.definition.leaderId||previous.bots.some(b=>b.leaderId===input.definition.id))&&!previousStatus.clientInstalled)throw Error('Install the client companion beside your game before saving behavior rules or follower squads.');
      if(input.kind==='encounters'&&!previousStatus.clientInstalled)throw Error('Install the in-raid client companion before saving a story encounter.');
      if (!previousStatus.installed) throw new Error('Install or repair the server companion before saving content.');
      await safeDirectory(path.join(ctx.modPath, 'content'), ctx.catalog.installation.serverPath);
      await safeDirectory(path.join(ctx.modPath, 'backups'), ctx.catalog.installation.serverPath);
      const lockPath = path.join(ctx.modPath, '.save.lock');
      let lock;
      try { lock = await fs.open(lockPath, 'wx'); }
      catch (e) { if (e.code === 'EEXIST') throw new Error('Another save is in progress. Try again shortly.'); throw e; }
      try {
        const doc = await load(ctx);
        if (doc.revision !== input.expectedDocumentRevision) throw new Error('Generations changed since you opened this editor. Reload the workspace before saving.');
        const existing = doc[input.kind].find(d => d.id === input.definition.id);
        if ((existing?.revision ?? 0) !== input.definition.revision) throw new Error('This definition has a newer saved revision. Reload it before saving.');
        const now = new Date().toISOString();
        const definition = structuredClone(input.definition);
        definition.revision = (existing?.revision ?? 0) + 1;
        definition.createdAt = existing?.createdAt || now;
        definition.updatedAt = now;
        for (const field of ['offers', 'objectives', 'rewardItems']) {
          if (Array.isArray(definition[field])) for (const row of definition[field]) if (!row.id) row.id = newId();
        }
        const index = doc[input.kind].findIndex(d => d.id === definition.id);
        if (index < 0) doc[input.kind].push(definition); else doc[input.kind][index] = definition;
        doc.revision++; doc.updatedAt = now;
        if(doc.items.some(i=>i.lootDistribution?.enabled))await require('./loot-distribution.cjs').ensureLootIndex(ctx.catalog);
        validateDocument(doc, ctx.catalog);
        if(definition.asset){if(!bundleImports)throw new Error('Bundle importer is unavailable. Reopen this item in the updated app.');await bundleImports.install({...ctx,sourceId:definition.cloneFrom},definition.asset,{safeDirectory,atomic});}
        const target = path.join(ctx.modPath, 'content', 'generations.json');
        const oldBytes = await fs.readFile(target);
        await fs.writeFile(path.join(ctx.modPath, 'backups', `generations-r${previous.revision}-${randomUUID()}.json`), oldBytes, { flag: 'wx' });
        await atomic(target, JSON.stringify(doc, null, 2) + '\n');
        return { ok: true, definition, document: doc, status: await status(ctx, doc) };
      } finally { await lock.close(); await fs.rm(lockPath, { force: true }); }
    });
  }
  async function migrateTraderGen(id,archive,approval) {
    return serial(async ()=>{
      const ctx=await context(), mods=await fs.realpath(ctx.catalog.installation.modsPath);
      const preview=approval==null;
      const build=async doc=>{
        if(!ID.test(id)||!doc.traders.some(t=>t.id===id))throw new Error('Choose a saved trader.');
        if(await require('./tradergen-import.cjs').traderGenHasId(mods,id))throw new Error('The original trader is already installed here. Choose a separate destination.');
        const snapshot=await archive.migrationSource(mods,id);
        const manifest=await readJson(path.join(bundlePath,'loader-manifest.json'));
        const advanced=manifest.storyQuestRules===1;
        const regular=file=>fs.stat(file).then(s=>s.isFile()).catch(()=>false);
        const plugins=path.join(ctx.catalog.installation.rootPath,'BepInEx','plugins');
        const wtt=await regular(path.join(mods,'WTT-ServerCommonLib','WTT-ServerCommonLib.dll')) &&
          (await regular(path.join(plugins,'WTT-ClientCommonLib','WTT-ClientCommonLib.dll')) || await regular(path.join(plugins,'WTT-ClientCommonLib.dll')));
        return {...require('./quest-migration.cjs').buildQuestMigration(snapshot,id,doc,ctx.catalog,{advanced,wtt}),positions:snapshot.positions};
      };
      if(preview){
        const {report}=await build(await load(ctx,{deferLootPools:true}));
        return {ok:true,...report,token:hash(mods+'|'+id+'|'+report.version+'|'+report.revision)};
      }
      const previous=await load(ctx);
      if(!(await status(ctx,previous)).installed)throw new Error('Install or update the companion before migrating quests.');
      await assertOwned(ctx);
      const lockPath=path.join(ctx.modPath,'.save.lock');
      let lock;
      try{lock=await fs.open(lockPath,'wx');}catch(error){if(error.code==='EEXIST')throw new Error('Another save is in progress. Try again shortly.');throw error;}
      try{
        const doc=await load(ctx);
        const {report,definitions,positions}=await build(doc);
        if(approval.token!==hash(mods+'|'+id+'|'+report.version+'|'+report.revision))throw new Error('The quests or destination changed. Review the migration again.');
        if(!definitions.length)throw new Error('No quests are ready to migrate.');
        const now=new Date().toISOString();
        doc.quests.push(...definitions.map(q=>({...q,createdAt:now,updatedAt:now})));
        validateDocument(doc,ctx.catalog);
        const target=path.join(ctx.modPath,'content','generations.json');
        await safeDirectory(path.join(ctx.modPath,'backups'),ctx.catalog.installation.serverPath);

        await fs.writeFile(path.join(ctx.modPath,'backups','generations-r'+doc.revision+'-'+randomUUID()+'.json'),await fs.readFile(target),{flag:'wx'});
        doc.revision++;doc.updatedAt=now;
        await atomic(target, JSON.stringify(doc, null, 2) + '\n');
        return {ok:true,questIds:definitions.map(q=>q.id),positions,document:doc,status:await status(ctx,doc)};
      }finally{await lock.close();await fs.rm(lockPath,{force:true});}
    });
  }
  async function remove(input) {
    return serial(async () => {
      if (!['bots', 'items', 'encounters', 'traders', 'quests'].includes(input?.kind) || !ID.test(input.id) || !Number.isSafeInteger(input.expectedDocumentRevision)) throw new Error('Invalid delete request.');
      const ctx = await context();
      await assertOwned(ctx);
      const currentStatus = await status(ctx, await load(ctx));
      if (!currentStatus.installed) throw new Error('Install or repair the server companion before deleting content.');
      await safeDirectory(path.join(ctx.modPath, 'backups'), ctx.catalog.installation.serverPath);
      const lockPath = path.join(ctx.modPath, '.save.lock');
      let lock;
      try { lock = await fs.open(lockPath, 'wx'); }
      catch (error) { if (error.code === 'EEXIST') throw new Error('Another save is in progress. Try again shortly.'); throw error; }
      try {
        const doc = await load(ctx);
        if (doc.revision !== input.expectedDocumentRevision) throw new Error('Generations changed since you opened this workspace. Refresh status before deleting.');
        const index = doc[input.kind].findIndex(definition => definition.id === input.id);
        if (index < 0) throw new Error('This saved creation no longer exists. Refresh status.');
        const definition = doc[input.kind][index];
        if (definition.revision !== input.expectedRevision) throw new Error('This creation has a newer saved revision. Refresh status before deleting.');
        doc[input.kind].splice(index, 1);
        if (input.kind === 'bots' && doc.bots.some(bot => bot.leaderId === input.id)) throw new Error('Delete this leader’s followers before deleting the leader.');
        try { validateDocument(doc, ctx.catalog); }
        catch (error) { throw new Error(`Cannot delete ${definition.name}: ${error.message}`); }
        const target = path.join(ctx.modPath, 'content', 'generations.json');
        const oldBytes = await fs.readFile(target);
        await fs.writeFile(path.join(ctx.modPath, 'backups', `generations-r${doc.revision}-${randomUUID()}.json`), oldBytes, { flag: 'wx' });
        doc.revision++; doc.updatedAt = new Date().toISOString();
        await atomic(target, JSON.stringify(doc, null, 2) + '\n');
        return { ok: true, document: doc, status: await status(ctx, doc), deleted: { id: definition.id, name: definition.name, kind: input.kind } };
      } finally { await lock.close(); await fs.rm(lockPath, { force: true }); }
    });
  }
  return {
    workspace, rescan, install, save, remove, migrateTraderGen,
    traderQuestArchiveTarget: async id => {
      if(typeof id!=='string'||!ID.test(id))throw new Error('Choose a saved trader first.');
      const ctx=await context(), document=await load(ctx,{deferLootPools:true});
      if(!document.traders.some(trader=>trader.id===id))throw new Error('Save this trader before importing its quests.');
      return fs.realpath(ctx.catalog.installation.modsPath);
    },
    inspectTraderGen: async (folder, encodePortrait) => {
      const ctx = await context();
      const document = await load(ctx,{deferLootPools:true});
      return require('./tradergen-import.cjs').inspectTraderGenPack(folder,{catalog:ctx.catalog,document,encodePortrait});
    },
    bundleInfo: async asset => {if(!bundleImports)throw new Error('Bundle importer unavailable.');return bundleImports.describe(await context(),asset);},
    draft: async kind => { const { catalog } = await context(); return { ok: true, definition: createDraft(kind, catalog) }; },
    lootOptions:async id=>{const {catalog}=await context();return require('./loot-distribution.cjs').lootOptions(catalog,id);},
    itemDetails: async id => { const { catalog } = await context(); return { ok: true, item: itemDetails(catalog, id) }; },
    refresh: async () => { const saved = await settings.load(); await loadCatalog(saved.directory, true); return workspace(); }
  };
}

module.exports = { createContentService, MOD_FOLDER };
