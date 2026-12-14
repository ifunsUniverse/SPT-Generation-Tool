const { app, BrowserWindow, dialog, ipcMain, shell, session, screen, nativeImage } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { inspectInstallation } = require('./services/installation.cjs');
const { createSettingsStore } = require('./services/settings.cjs');
const { createContentService } = require('./services/content.cjs');
const { createModelPreview } = require('./services/model-preview.cjs');
const { createItemIcons } = require('./services/item-icons.cjs');
const { weaponCatalog } = require('./services/weapons.cjs');
const { loadCatalog } = require('./services/catalog.cjs');
const { createReleaseFeed, compareVersions } = require('./services/companion-release-feed.cjs');
const releaseChannel = require('./services/companion-release-channel.cjs');
const companionFeed = require('../package.json').releaseChannel === 'public' && releaseChannel.repository && releaseChannel.publicKey ? createReleaseFeed(releaseChannel) : null;

const storyEncountersEnabled = require('../package.json').releaseChannel !== 'public';
const requireStory = () => { if(!storyEncountersEnabled)throw Error('Story Encounters and Raid Director authoring are unavailable in this release.'); };
const APP_PAGE = path.join(__dirname, '..', 'app', 'index.html');
const APP_URL = pathToFileURL(APP_PAGE).href;
const QUEST_TREE_PAGE = path.join(__dirname, '..', 'app', 'quest-tree.html');
const QUEST_TREE_URL = pathToFileURL(QUEST_TREE_PAGE).href;
const RAID_WEAPON_PAGE = path.join(__dirname, '..', 'app', 'raid-weapon-builder.html');
const RAID_WEAPON_URL = pathToFileURL(RAID_WEAPON_PAGE).href;
const EXAMPLES_URL = 'https://github.com/sp-tarkov/server-mod-examples';
let mainWindow;
let questTreeWindow;
let questTreeTraderId;
let raidWeaponBuilder;
let store;
let content;
let bundleImports;
let voices;
let weaponPreview;
let appearance;
let modelPreview;
let raidViewer;
let raidPacks;

// Development smoke tests use isolated settings and never replace the user's setup.
if (!app.isPackaged && process.env.SPT_GEN_TEST_DATA) {
  app.setPath('userData', path.resolve(process.env.SPT_GEN_TEST_DATA));
}

function trusted(event) {
  return mainWindow && event.sender === mainWindow.webContents && event.senderFrame?.url === APP_URL;
}
function trustedQuestTree(event) {
  return questTreeWindow && event.sender === questTreeWindow.webContents && event.senderFrame?.url === QUEST_TREE_URL;
}

function questTreeHandle(channel, callback) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!trustedQuestTree(event)) throw new Error('Untrusted quest tree request');
    try { return await callback(...args); }
    catch (error) { return { ok: false, message: error.message || 'Quest Tree operation failed.' }; }
  });
}

function raidWeaponHandle(channel, callback) {
  ipcMain.handle(channel, async (event, ...args) => {
    const current = raidWeaponBuilder;
    if (!current || current.window.isDestroyed() || event.sender !== current.window.webContents ||
        event.senderFrame !== current.window.webContents.mainFrame || event.senderFrame.url !== RAID_WEAPON_URL)
      throw new Error('Untrusted weapon builder request');
    try { return await callback(current, ...args); }
    catch (error) { return { ok: false, message: error.message || 'Weapon builder operation failed.' }; }
  });
}

function cleanRaidWeaponBuild(input, data) {
  const rules = require('../app/weapon-rules.js');
  const itemId = id => typeof id === 'string' && /^[a-f0-9]{24}$/.test(id);
  if (!input || !itemId(input.baseId) || !itemId(input.ammoId) || !Array.isArray(input.parts) || input.parts.length > 100 ||
      input.parts.some(p => !rules.validPart(p) || !itemId(p.tpl)))
    throw new Error('Choose a complete, valid in-game weapon build.');
  const build = { baseId: input.baseId, ammoId: input.ammoId, parts: input.parts.map(({ parent, slot, tpl }) => ({ parent, slot, tpl })) };
  const errors = rules.errors(data, build);
  if (errors.length) throw new Error(errors[0]);
  return build;
}

async function openRaidWeaponBuilder(input) {
  if (raidWeaponBuilder) {
    raidWeaponBuilder.window.focus();
    throw new Error('Finish the open weapon builder first.');
  }
  const { directory } = await store.load();
  const catalog = weaponCatalog(await loadCatalog(directory));
  const build = input == null ? null : cleanRaidWeaponBuild(input, catalog);
  if (raidWeaponBuilder || !mainWindow || mainWindow.isDestroyed()) throw new Error('The raid workspace is no longer available.');
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const width = Math.min(1480, area.width - 36), height = Math.min(900, area.height - 44);
  const owner = mainWindow;
  const window = new BrowserWindow({ width, height, x: area.x + Math.floor((area.width - width) / 2),
    y: area.y + Math.floor((area.height - height) / 2), minWidth: Math.min(width,760), minHeight: Math.min(height,525),
    title: 'Weapon Spawn - SPT Generation Tool', backgroundColor: '#111819', alwaysOnTop: true,
    autoHideMenuBar: true, minimizable: false, show: false,
    webPreferences: { preload: path.join(__dirname, 'raid-weapon-preload.cjs'), contextIsolation: true,
      nodeIntegration: false, sandbox: true, webSecurity: true, backgroundThrottling: false } });
  return new Promise(resolve => {
    const current = { window, build, catalog, result: null };
    raidWeaponBuilder = current;
    const closeWithOwner = () => { if (!window.isDestroyed()) window.close(); };
    owner.once('closed', closeWithOwner);
    window.removeMenu();
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event, url) => { if (url !== RAID_WEAPON_URL) event.preventDefault(); });
    window.webContents.on('will-frame-navigate', event => { if (!event.isMainFrame || event.url !== RAID_WEAPON_URL) event.preventDefault(); });
    window.webContents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && input.key === 'Escape') { event.preventDefault(); window.close(); }
    });
    window.webContents.once('render-process-gone', () => {
      if (window.isDestroyed()) return;
      current.result = { ok: false, message: 'The weapon builder closed unexpectedly. No placement was changed.' };
      window.destroy();
    });
    window.once('ready-to-show', () => { if (!window.isDestroyed()) { window.show(); window.focus(); } });
    window.once('closed', () => {
      owner.removeListener('closed', closeWithOwner);
      if (raidWeaponBuilder === current) raidWeaponBuilder = null;
      resolve(current.result || { ok: true, cancelled: true });
    });
    window.loadFile(RAID_WEAPON_PAGE).catch(error => {
      if (window.isDestroyed()) return;
      current.result = { ok: false, message: error.message };
      window.destroy();
    });
  });
}

function openQuestTree(traderId, mode) {
  if (typeof traderId !== 'string' || !/^[a-f0-9]{24}$/.test(traderId)) throw new Error('Choose a saved trader first.');
  questTreeTraderId = traderId;
  const context = {traderId, mode:mode === 'imported' ? 'imported' : 'auto'};
  if (questTreeWindow && !questTreeWindow.isDestroyed()) {
    questTreeWindow.show(); questTreeWindow.focus();
    questTreeWindow.webContents.send('quest-tree:context', context);
    return { ok: true };
  }
  questTreeWindow = new BrowserWindow({
    width: 1120, height: 760, minWidth: 800, minHeight: 550,
    title: 'Quest Tree — SPT Generation Tool', backgroundColor: '#101110', show: false,
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'quest-tree-preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true }
  });
  questTreeWindow.removeMenu();
  questTreeWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  questTreeWindow.webContents.on('will-navigate', (event, url) => { if (url !== QUEST_TREE_URL) event.preventDefault(); });
  questTreeWindow.webContents.once('did-finish-load', () => questTreeWindow?.webContents.send('quest-tree:context', context));
  questTreeWindow.once('ready-to-show', () => questTreeWindow?.show());
  questTreeWindow.on('closed', () => { questTreeWindow = null; });
  questTreeWindow.loadFile(QUEST_TREE_PAGE);
  return { ok: true };
}

function handle(channel, callback) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!trusted(event)) throw new Error('Untrusted request');
    try { return await callback(...args); }
    catch (error) {
      console.error(`[${channel}]`, error);
      return { ok: false, valid: false, code: 'io', message: error.message || 'The operation could not be completed. Check folder permissions and try again.' };
    }
  });
}

function registerHandlers() {
  const localWeaponIcons = createItemIcons(store);
  handle('raid-weapon:open', openRaidWeaponBuilder);
  raidWeaponHandle('raid-weapon:context', current => ({ ok: true, build: current.build }));
  raidWeaponHandle('raid-weapon:catalog', current => current.catalog);
  raidWeaponHandle('raid-weapon:preview', (_, build) => weaponPreview.load(build));
  raidWeaponHandle('raid-weapon:icons', (_, ids) => localWeaponIcons.load(ids));
  raidWeaponHandle('raid-weapon:cancel', current => { setImmediate(() => { if (!current.window.isDestroyed()) current.window.close(); }); return { ok: true }; });
  raidWeaponHandle('raid-weapon:place', (current, raw) => {
    const build = cleanRaidWeaponBuild(raw, current.catalog);
    current.result = { ok: true, build, name: current.catalog.items[build.baseId].name };
    setImmediate(() => { if (!current.window.isDestroyed()) current.window.close(); });
    return { ok: true };
  });
  handle('weapon:preview',build=>weaponPreview.load(build));
  handle('weapon:confirm-build',async name=>{if(typeof name!=='string'||name.length>500)throw Error('Choose a weapon.');const r=await dialog.showMessageBox(mainWindow,{type:'question',message:'Are you sure you want to build '+name+'?',buttons:['Yes','Choose another weapon'],defaultId:1,cancelId:1,noLink:true});return r.response===0;});
  handle('voices:catalog',()=>voices.catalog());
  handle('voices:sample',id=>voices.sample(id));
  handle('preview:bot', (role, options) => modelPreview.load(role, options));
  handle('preview:animations', () => modelPreview.animations());
  handle('preview:status', () => ({ ok: true, ...modelPreview.status() }));
  handle('preview:prioritize', roles => modelPreview.prioritize(roles));
  handle('preview:cancel', () => { modelPreview.cancel(); return { ok: true }; });
  handle('appearance:preview',input=>appearance.preview(input.sourceId,input.asset));
  handle('director:export-pack',async input=>{
    requireStory();
    const pack=require('./services/director-pack.cjs').buildDirectorPack(input);
    const file=await dialog.showSaveDialog(mainWindow,{title:'Export Raid Director incident pack',defaultPath:pack.packId+'.json',filters:[{name:'Raid Director pack',extensions:['json']}]});
    if(file.canceled||!file.filePath)return {ok:true,canceled:true};
    await require('node:fs/promises').writeFile(file.filePath,JSON.stringify(pack,null,2)+'\n');
    return {ok:true};
  });
  handle('appearance:export',input=>appearance.exportProject(input.sourceId,input.asset,input.itemId,input.itemName,input.textureKind,input.projectId||null));
  handle('appearance:export-game-asset',input=>{if(!input||typeof input.sourceId!=='string')throw Error('Choose an item source first.');return appearance.exportGameAsset(input.sourceId,input.asset||null,input.itemName);});
  handle('appearance:export-blender-asset',async input=>{if(!input||typeof input.sourceId!=='string')throw Error('Choose an item source first.');const result=await appearance.exportBlenderAsset(input.sourceId,input.asset||null,input.itemName);const openError=await shell.openPath(result.folder);return{...result,openError:openError||null};});
  handle('appearance:apply',input=>appearance.apply(input.projectId,input.sourceId,input.itemId,input.asset));
  handle('appearance:project',id=>appearance.project(id));
  handle('appearance:organize',()=>appearance.organizeExisting());
  handle('appearance:open',async input=>{const project=await appearance.project(input.projectId);const folder=input.edit?path.join(project.folder,'Textures'):project.folder;const error=await shell.openPath(folder);return error?{ok:false,message:error}:{ok:true};});
  handle('assets:browse',async()=>{const selected=await dialog.showOpenDialog(mainWindow,{title:'Choose a compiled item bundle',filters:[{name:'Unity AssetBundle',extensions:['bundle']}],properties:['openFile']});if(selected.canceled)return{ok:true,canceled:true};return bundleImports.inspect(selected.filePaths[0]);});
  handle('assets:inspect',file=>{if(typeof file!=='string'||!path.isAbsolute(file))throw new Error('Drop a local .bundle file or use Choose bundle.');return bundleImports.inspect(file);});
  handle('assets:describe',asset=>content.bundleInfo(asset));
  handle('content:workspace', () => content.workspace({ deferLootPools: true }));
  handle('content:refresh', () => content.refresh());
  handle('content:draft', kind => {if(kind==='encounters')requireStory();return content.draft(kind);});
  const archive = require('./services/tradergen-quest-archive.cjs').createTraderGenQuestArchive(path.join(app.getPath('userData'),'tradergen-quest-archive'));
  handle('content:tradergen-quests:list',async id => archive.list(await content.traderQuestArchiveTarget(id),id));
  const planning = require('./services/quest-tree-planning.cjs').createQuestPlanning(path.join(app.getPath('userData'),'quest-tree-drafts'));
  const notifyImportedQuests = (id, tree=true) => {
    mainWindow?.webContents.send('tradergen-quests:changed',id);
    if(tree && questTreeTraderId===id)questTreeWindow?.webContents.send('quest-tree:imports-changed');
  };
  const editImportedQuest = async (id,input) => {
    const install=await content.traderQuestArchiveTarget(id);
    const data=await content.workspace({deferLootPools:true});
    if(await content.traderQuestArchiveTarget(id)!==install)throw new Error('The destination installation changed. Reopen the quest.');
    let draft=null;
    if(input?.planning===true){

      const board=await planning.list(install,id);
      draft=board.drafts.find(q=>q.id===input.id&&q.mode==='imported'&&!q.completed);
      if(!draft)throw new Error('That quest draft is no longer available.');
    }
    const result=await archive.edit(install,id,input,[...data.catalog.quests,...data.document.quests].map(q=>q.id),draft);
    if(draft)await planning.complete(install,id,draft.id,'imported').catch(console.error);
    return result;
  };
  handle('content:tradergen-quests:save',async (id,input)=>{
    const result=await editImportedQuest(id,input);
    notifyImportedQuests(id);
    return result;
  });
  handle('content:tradergen-quests:migration',async (id,approval)=>{
    if(approval!=null&&(typeof approval.token!=='string'||!/^[a-f0-9]{64}$/.test(approval.token)))throw new Error('Review the migration before applying.');
    const result=await content.migrateTraderGen(id,archive,approval);
    if(approval!=null){
      questTreeWindow?.webContents.send('quest-tree:refresh');
      notifyImportedQuests(id);
    }
    return result;
  });
  handle('content:tradergen-quests:read',async (id,questId) => archive.detail(await content.traderQuestArchiveTarget(id),id,questId));
  handle('content:tradergen-quests:import', async id => {
    const install = await content.traderQuestArchiveTarget(id);
    const pick = await dialog.showOpenDialog(mainWindow,{title:'Choose this trader’s quests.json',filters:[{name:'TraderGen quest JSON',extensions:['json']}],properties:['openFile']});
    if(pick.canceled||!pick.filePaths[0])return {ok:true,canceled:true};
    if(await content.traderQuestArchiveTarget(id)!==install)throw new Error('The destination installation changed. Select the file again.');
    const result = await archive.import(install,id,pick.filePaths[0]);
    notifyImportedQuests(id);
    return result;
  });
  handle('content:tradergen-import', async () => {
    const result = await dialog.showOpenDialog(mainWindow,{title:'Choose a TraderGen pack folder (contains trader.json)', properties:['openDirectory']});
    if (result.canceled || !result.filePaths[0]) return {ok:true,canceled:true};
    return content.inspectTraderGen(result.filePaths[0], bytes => {
      const image = nativeImage.createFromBuffer(bytes);
      if (image.isEmpty()) return null;
      const size = image.getSize();
      const ratio = Math.min(1,384/Math.max(size.width,size.height));
      const resized = image.resize({width:Math.max(1,Math.round(size.width*ratio)),height:Math.max(1,Math.round(size.height*ratio)),quality:'best'});
      for(const quality of [86,72,56]) {
        const jpg=resized.toJPEG(quality);
        if(jpg.length<=134000) return 'data:image/jpeg;base64,'+jpg.toString('base64');
      }
      return null;
    });
  });
  handle('content:loot-options',id=>content.lootOptions(id));
  handle('content:item', id => content.itemDetails(id));
  const itemIcons = createItemIcons(store,storyEncountersEnabled?{cacheRoot:path.join(app.getPath('userData'),'item-image-cache')}:{});
  handle('content:icons', ids => itemIcons.load(ids));
  handle('content:weapons', async()=>weaponCatalog(await loadCatalog((await store.load()).directory)));
  handle('content:rescan-companion', () => content.rescan());
  handle('content:check-companion-release', async expectedServerPath => {
    if (!companionFeed) return { ok: true, configured: false };
    const settings = await store.load();
    const installation = await inspectInstallation(settings.directory);
    if (!installation.valid || installation.serverPath !== expectedServerPath)
      throw new Error('The selected SPT folder changed. Check again.');
    const { status } = await content.rescan();
    if (status.serverPath !== expectedServerPath || !status.bundledVersion || status.companionState === 'unsupported')
      return { ok: true, configured: true, available: null };
    const installedVersion = status.version && compareVersions(status.version, status.bundledVersion) > 0 ? status.version : status.bundledVersion;
    const available = await companionFeed.check({ sptVersion: installation.displayVersion, appVersion: app.getVersion(), installedVersion });
    return { ok: true, configured: true, available };
  });
  handle('content:install', async expectedServerPath => {
    const result = await content.install(expectedServerPath);
    if (!result.ok) return result;
    const questZoneSync = await raidPacks.refreshQuestZoneExports().catch(error => ({ available: false, warning: error.message }));
    return { ...result, questZoneSync };
  });
  handle('content:save', async input => {
    if(input?.kind==='encounters'||input?.definition?.storyWorkspace)requireStory();
    if (input?.kind === 'quests' && Array.isArray(input.definition?.objectives)) {
      const visits = input.definition.objectives.filter(objective => objective.type === 'visit');
      if (visits.length) {
        const { zones } = await raidPacks.listQuestZones();
        const { document } = await content.workspace();
        const saved = document.quests.find(q => q.id === input.definition.id);
        for (const visit of visits) {
          const zone = zones.find(z => z.triggerId === visit.zoneId && z.active);
          if (zone) {
            visit.zoneName = zone.name;
            visit.location = ''; // WTT creates this uniquely named trigger on its configured map only.
          } else if (!saved?.objectives.some(o => o.id === visit.id && o.type === 'visit' && o.zoneId === visit.zoneId)) {
            throw new Error('Select an enabled quest zone that has been saved and deployed to WTT.');
          }
        }
      }
    }
    const result = await content.save(input);
    if (input?.kind === 'quests') {
      const {traderId,id}=input.definition;
      await content.traderQuestArchiveTarget(traderId).then(install=>planning.complete(install,traderId,id,'generated')).catch(()=>{});
      questTreeWindow?.webContents.send('quest-tree:refresh');
    }
    return result;
  });
  handle('content:delete', async input => { if(input?.kind==='encounters')requireStory(); const result = await content.remove(input); if (input?.kind === 'quests' || input?.kind === 'traders') questTreeWindow?.webContents.send('quest-tree:refresh'); return result; });
  handle('quest-tree:open', (traderId,mode) => openQuestTree(traderId,mode));
  questTreeHandle('quest-tree:planning', async (id,input)=>{
    if(!id||id!==questTreeTraderId)throw new Error('Switch to this trader before planning quests.');
    const install=await content.traderQuestArchiveTarget(id);
    return input===undefined?planning.list(install,id):planning.change(install,id,input);
  });
  questTreeHandle('quest-tree:imports', async id => {
    if(!id || id!==questTreeTraderId)throw new Error('Switch to a trader before loading imported quests.');
    return archive.list(await content.traderQuestArchiveTarget(id),id);
  });
  questTreeHandle('quest-tree:import-layout', async (id,positions,version) => {
    if(!id || id!==questTreeTraderId)throw new Error('Switch to this trader before saving its layout.');
    return archive.layout(await content.traderQuestArchiveTarget(id),id,positions,version);
  });
  questTreeHandle('quest-tree:import-link', async (id,input) => {
    if(!id || id!==questTreeTraderId || typeof input?.previous!=='string' || input.quest!==undefined)throw new Error('Choose two imported quests.');
    const result=await editImportedQuest(id,input);
    notifyImportedQuests(id,false);
    return result;
  });
  questTreeHandle('quest-tree:data', async () => { const data = await content.workspace(); return { ok: true, revision: data.document.revision, quests: data.document.quests, traders: data.document.traders, nativeTraders: data.catalog.traders, nativeQuests: data.catalog.quests }; });
  questTreeHandle('quest-tree:layout', async layout => {
    const fs = require('node:fs/promises');
    const target = path.join(app.getPath('userData'), 'quest-tree-layout.json');
    if (layout === undefined) {
      try { return { ok: true, layout: JSON.parse(await fs.readFile(target, 'utf8')) }; }
      catch (error) { if (error.code === 'ENOENT') return { ok: true, layout: { nodes: {} } }; throw error; }
    }
    if (!layout || typeof layout !== 'object' || !layout.nodes || typeof layout.nodes !== 'object' || Array.isArray(layout.nodes) || layout.groups != null && !Array.isArray(layout.groups)) throw new Error('Invalid graph layout.');
    const entries = Object.entries(layout.nodes);
    if (entries.length > 2000 || entries.some(([id, point]) => !/^[a-f0-9]{24}$/.test(id) || !Number.isFinite(point?.x) || !Number.isFinite(point?.y) || Math.abs(point.x) > 100000 || Math.abs(point.y) > 100000)) throw new Error('Invalid graph positions.');
    const groups = layout.groups || [];
    if (groups.length > 200 || groups.some(group => !/^[a-f0-9]{24}$/.test(group?.id) || !/^[a-f0-9]{24}$/.test(group?.traderId) || typeof group.name !== 'string' || group.name.length > 100 || !/^#[0-9a-fA-F]{6}$/.test(group.color) || ![group.x, group.y, group.width, group.height].every(Number.isFinite) || Math.abs(group.x) > 100000 || Math.abs(group.y) > 100000 || group.width < 180 || group.width > 5000 || group.height < 120 || group.height > 5000)) throw new Error('Invalid chapter groups.');
    const clean = { nodes: Object.fromEntries(entries.map(([id, point]) => [id, { x: point.x, y: point.y }])), groups: groups.map(group => ({ id: group.id, traderId: group.traderId, name: group.name, color: group.color, x: group.x, y: group.y, width: group.width, height: group.height })) };
    await fs.writeFile(target + '.tmp', JSON.stringify(clean));
    await fs.rename(target + '.tmp', target);
    return { ok: true, layout: clean };
  });
  questTreeHandle('quest-tree:prerequisite', async input => {
    if (!input || typeof input.questId !== 'string' || typeof input.previousQuestId !== 'string' || !Number.isSafeInteger(input.expectedDocumentRevision)) throw new Error('Choose two saved quests.');
    const data = await content.workspace();
    if (data.document.revision !== input.expectedDocumentRevision) throw new Error('Quests changed in the main window. Refresh the Quest Tree before editing.');
    const quest = data.document.quests.find(entry => entry.id === input.questId);
    if (!quest) throw new Error('This quest no longer exists.');
    const definition = { ...quest, previousQuestId: input.previousQuestId };
    if(definition.traderGenStory){
      const requirements={...definition.traderGenStory.requirements,previousQuest:input.previousQuestId};
      if(!input.previousQuestId)delete requirements.previousQuestDelaySeconds;
      definition.traderGenStory={...definition.traderGenStory,requirements};
    }
    const result = await content.save({ kind: 'quests', definition, expectedDocumentRevision: input.expectedDocumentRevision });
    mainWindow?.webContents.send('quest-tree:changed');
    return { ok: true, revision: result.document.revision, quests: result.document.quests };
  });
  questTreeHandle('quest-tree:edit', async input => {
    if (!input || !['new', 'open', 'open-imported', 'open-plan'].includes(input.action) || typeof input.traderId !== 'string' || !/^[a-f0-9]{24}$/.test(input.traderId) || input.action !== 'new' && !/^[a-f0-9]{24}$/.test(input.questId) || input.action === 'open-imported' && input.traderId!==questTreeTraderId) throw new Error('Choose a saved quest or trader.');
    if(input.action==='open-plan'){
      if(input.traderId!==questTreeTraderId)throw new Error('Switch to this trader before opening its drafts.');
      const install=await content.traderQuestArchiveTarget(input.traderId);
      const board=await planning.list(install,input.traderId);
      const draft=board.drafts.find(q=>q.id===input.questId&&!q.completed);
      if(!draft)throw new Error('That quest draft is no longer available.');
      input={action:'open-plan',traderId:input.traderId,questId:draft.id,previousQuestId:draft.previousQuestId,mode:draft.mode};
      if(draft.mode==='imported'){
        const pack=await archive.list(install,input.traderId);
        if(!pack.version)throw new Error('Reopen the imported quest tree before editing.');
        input.editor={planning:true,version:pack.version,quests:[...pack.quests,...(await content.workspace({deferLootPools:true})).document.quests.filter(q=>!pack.quests.some(p=>p.id===q.id))],
          quest:{id:draft.id,traderId:input.traderId,name:'',requirements:{previousQuest:draft.previousQuestId},objectives:[],rewards:{}}};

      }
    }
    mainWindow?.show(); mainWindow?.focus(); mainWindow?.webContents.send('quest-tree:edit', input);
    return { ok: true };
  });
  handle('raid:status', () => raidViewer.status());
  handle('raid:start', () => raidViewer.start());
  handle('raid:load-factory', () => raidViewer.loadFactory());
  handle('raid:discover-maps', refresh => raidViewer.discoverMaps(refresh === true));
  handle('raid:load-map', (mapId, options) => raidViewer.loadMap(mapId, options || {}));
  handle('raid:cache-action', async (mapId, action, variantId) => {
    const result = await raidViewer.cacheAction(mapId, action, variantId);
    if (action === 'open' && result.folder) { const error = await shell.openPath(result.folder); if (error) throw new Error(error); }
    return result;
  });
  handle('raid:confirm-switch', async name => {
    const result = await dialog.showMessageBox(mainWindow, { type: 'warning', message: `Save changes to ${String(name || 'this map')} before switching?`,
      buttons: ['Save', 'Discard', 'Cancel'], defaultId: 0, cancelId: 2, noLink: true });
    return { ok: true, choice: ['save', 'discard', 'cancel'][result.response] };
  });
  handle('raid:cancel-load', () => raidViewer.cancelLoad());
  handle('raid:extraction-settings', () => raidViewer.extractionSettings());
  handle('raid:set-extraction-mode', (mode, reserveGB) => raidViewer.setExtractionMode(mode, reserveGB));
  handle('raid:command', input => raidViewer.send(input));
  handle('raid:preview-item', input => raidViewer.previewItem(input));
  const ensureRaidMap = async mapId => { if (!(await raidViewer.discoverMaps()).some(map => map.id === mapId && map.scenes.length && !map.diagnostic)) throw new Error('Choose a compatible discovered map.'); };
  handle('raid:list-packs', async mapId => { await ensureRaidMap(mapId || 'factory4_day'); return raidPacks.list(mapId); });
  handle('raid:load-pack', async (id, mapId) => { await ensureRaidMap(mapId || 'factory4_day'); return raidPacks.load(id, mapId); });
  handle('raid:save-pack', async pack => { await ensureRaidMap(pack?.mapId); return raidPacks.saveAndPublish(pack); });
  handle('raid:autosave-draft', pack => raidPacks.save(pack));
  handle('raid:publish-pack', async (id, mapId) => { await ensureRaidMap(mapId); return raidPacks.publish(id, mapId); });
  handle('raid:launch', () => raidViewer.launchEditor());
  handle('raid:locations', refresh => raidViewer.locations(refresh === true));
  handle('raid:ui-assets', () => raidViewer.uiAssets());
  handle('raid:catalog-packs', () => raidPacks.catalogPacks());
  handle('zones:list', () => raidPacks.listQuestZones());
  handle('zones:set-enabled', input => raidPacks.setQuestZoneEnabled(input));
  handle('raid:create-pack', async input => {
    const resolved = await raidViewer.resolveEnvironment(input?.mapId, input?.variantId || 'original');
    if (!resolved) throw new Error('The selected environment is not installed.');
    if (!resolved.variant.loadable) throw new Error(`${resolved.variant.displayName} cannot be loaded by the editor yet: ${resolved.variant.diagnostics.join(' ')}`);
    const { gameVersion } = await raidViewer.locations(false, false);
    const { variant, location } = resolved;
    return raidPacks.create({ ...input, gameVersion, environment: { variantId: variant.id, displayName: variant.displayName, kind: variant.kind,
      sourceMod: variant.sourceMod || '', sourceVersion: variant.modVersion || '', locationId: location.id, pluginGuid: variant.pluginGuid || '' } });
  });
  handle('raid:rename-pack', (id, mapId, name) => raidPacks.rename(id, mapId, name));
  handle('raid:duplicate-pack', (id, mapId, name) => raidPacks.duplicate(id, mapId, name));
  handle('raid:delete-pack', (id, mapId) => raidPacks.remove(id, mapId));
  handle('raid:pack-folder', async mapId => { const folder = await raidPacks.folder(mapId); await require('node:fs/promises').mkdir(folder, { recursive: true }); const error = await shell.openPath(folder); if (error) throw new Error(error); return { ok: true, folder }; });
  handle('raid:recent', () => raidPacks.recent());
  handle('raid:registry-status', (id, revision) => raidPacks.registryStatus(id, revision));
  handle('raid:touch-recent', entry => raidPacks.touchRecent(entry));
  handle('raid:simulate-pack', async (pack, count, seed) => {
    await ensureRaidMap(pack?.mapId);
    return require('./services/raid-selection.cjs').simulate(pack, count, seed);
  });
  handle('setup:get', async () => {
    const settings = await store.load();
    const installation = settings.directory ? await inspectInstallation(settings.directory) : null;
    // A suggestion is never treated as a saved connection.
    return {
      version: app.getVersion(),
      forceTutorial: !app.isPackaged && (process.env.npm_lifecycle_event === "start" || app.commandLine.hasSwitch("tutorial") || process.argv.includes("--tutorial")),
      features: {storyEncounters:storyEncountersEnabled, onlineCompanionChecks:!!companionFeed},
      settings,
      installation
    };
  });
  handle('setup:browse', async () => {
    const settings = await store.load();
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Select your SPT 4.1.x or newer installation',
      defaultPath: settings.directory || app.getPath('home'),
      buttonLabel: 'Select SPT folder',
      properties: ['openDirectory', 'dontAddToRecent']
    });
    if (result.canceled || !result.filePaths[0]) return { canceled: true };
    return { canceled: false, directory: result.filePaths[0] };
  });
  handle('setup:validate', directory => inspectInstallation(directory));
  handle('setup:save', directory => store.save(directory));
  handle('setup:open-server', async () => {
    const settings = await store.load();
    const installation = await inspectInstallation(settings.directory);
    if (!installation.valid) return { ok: false, message: installation.message };
    const error = await shell.openPath(installation.serverPath);
    return error ? { ok: false, message: error } : { ok: true };
  });
  handle('help:examples', async () => { await shell.openExternal(EXAMPLES_URL); return { ok: true }; });
  ipcMain.on('window:unsaved',(event,dirty)=>{if(trusted(event)&&mainWindow)mainWindow.hasUnsavedChanges=dirty===true;});
  handle('window:confirm-discard',async()=>{const result=await dialog.showMessageBox(mainWindow,{type:'question',message:'Discard unsaved edits?',detail:'Your saved content will stay unchanged.',buttons:['Keep editing','Discard edits'],defaultId:0,cancelId:0,noLink:true});return result.response===1;});
  handle('window:confirm-delete',async input=>{if(!['bots','items','encounters','traders','quests'].includes(input?.kind)||typeof input.name!=='string'||input.name.length>200)throw Error('Choose a saved creation to delete.');const label={bots:'NPC preset',items:'custom item',encounters:'story encounter',traders:'trader',quests:'quest'}[input.kind];const result=await dialog.showMessageBox(mainWindow,{type:'warning',message:`Delete ${input.name}?`,detail:`This removes the ${label} from future server loads. A backup of your generations file will be kept. Referenced creations must be changed before deletion.`,buttons:['Cancel','Delete'],defaultId:0,cancelId:0,noLink:true});return result.response===1;});
  for (const action of ['minimize', 'maximize', 'close']) {
    ipcMain.on(`window:${action}`, event => {
      if (!trusted(event)) return;
      if (action === 'minimize') mainWindow.minimize();
      if (action === 'maximize') mainWindow.isMaximized() ? mainWindow.unmaximize() : mainWindow.maximize();
      if (action === 'close') mainWindow.close();
    });
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1260,
    height: 840,
    minWidth: 960,
    minHeight: 720,
    title: 'SPT Generation Tool',
    backgroundColor: '#101310',
    frame: false,
    show: false,
    icon: path.join(__dirname, '..', 'build', 'icon.ico'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  });
  mainWindow.removeMenu();
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => { if (url !== APP_URL) event.preventDefault(); });
  mainWindow.once('ready-to-show', () => { if (app.isPackaged || process.env.SPT_GEN_TEST_HIDDEN !== '1') mainWindow.show(); });
  let confirmingClose=false;
  mainWindow.on('close',event=>{if(!mainWindow.hasUnsavedChanges)return;event.preventDefault();if(confirmingClose)return;confirmingClose=true;void dialog.showMessageBox(mainWindow,{type:'question',message:'Close without saving?',detail:'Unsaved edits in your workspaces will be discarded.',buttons:['Keep editing','Discard and close'],defaultId:0,cancelId:0,noLink:true}).then(result=>{confirmingClose=false;if(result.response===1&&mainWindow){mainWindow.hasUnsavedChanges=false;mainWindow.close();}}).catch(()=>{confirmingClose=false;});});
  mainWindow.on('closed', () => { questTreeWindow?.close(); modelPreview?.dispose(); raidViewer?.dispose(); mainWindow = null; });
  mainWindow.loadFile(APP_PAGE);
}

app.whenReady().then(() => {
  app.setAppUserModelId('com.sptgeneration.tool');
  store = createSettingsStore(app.getPath('userData'));
  bundleImports=require('./services/bundle-imports.cjs').createBundleImports(path.join(app.getPath('userData'),'bundle-imports'),app.isPackaged?path.join(process.resourcesPath,'model-reader','model-reader.exe'):path.join(__dirname,'..','model-reader-dist','model-reader','model-reader.exe'));
  appearance=require('./services/appearance.cjs').createAppearanceService(store,bundleImports,path.join(app.getPath('userData'),'appearance-projects'),app.isPackaged?path.join(process.resourcesPath,'model-reader','model-reader.exe'):path.join(__dirname,'..','model-reader-dist','model-reader','model-reader.exe'));
  voices=require('./services/voices.cjs').createVoiceService(store,path.join(app.getPath('userData'),'voice-cache'),app.isPackaged?path.join(process.resourcesPath,'model-reader','model-reader.exe'):path.join(__dirname,'..','model-reader-dist','model-reader','model-reader.exe'));
  weaponPreview=require('./services/weapon-preview.cjs').createWeaponPreview(store,path.join(app.getPath('userData'),'weapon-preview-cache'),app.isPackaged?path.join(process.resourcesPath,'model-reader','model-reader.exe'):path.join(__dirname,'..','model-reader-dist','model-reader','model-reader.exe'));
  content = createContentService(store, app.isPackaged ? path.join(process.resourcesPath, 'server-mod') : path.join(__dirname, '..', 'server-dist'),bundleImports);
  modelPreview = createModelPreview(store, path.join(app.getPath('userData'), 'character-cache'), app.isPackaged
    ? path.join(process.resourcesPath, 'model-reader', 'model-reader.exe')
    : path.join(__dirname, '..', 'model-reader-dist', 'model-reader', 'model-reader.exe'), {
      bundleImports,weaponPreview,
      onProgress: progress => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('preview:progress', progress); }
    });
  raidViewer = require('./services/raid-viewer.cjs').createRaidViewer(store, path.join(app.getPath('userData'), 'raid-editor'),
    app.isPackaged ? path.join(process.resourcesPath, 'raid-viewer', 'SPT-Raid-Viewer.exe') : path.join(__dirname, '..', 'raid-viewer-unity', 'Build', 'SPT-Raid-Viewer.exe'),
    app.isPackaged ? path.join(process.resourcesPath, 'model-reader', 'model-reader.exe') : ['python', path.join(__dirname, '..', 'scripts', 'model-reader.py')],
    progress => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('raid:progress', progress); },
    async (sourceId, asset, build) => {
      if (build) {
        if (build.baseId !== sourceId) throw new Error('Weapon build base does not match the placement.');
        return weaponPreview.world(build);
      }
      if (!asset) {
        const saved = await store.load();
        const catalog = await require('./services/catalog.cjs').loadCatalog(saved.directory);
        if (catalog.items.get(sourceId)?.isWeapon) {
          try {
            const build = require('../app/weapon-rules.js').factory(require('./services/weapons.cjs').weaponCatalog(catalog), sourceId);
            return await weaponPreview.world(build);
          } catch { /* Some weapons have no usable factory preset; the native base mesh remains available. */ }
        }
      }
      return appearance.raidPreview(sourceId, asset);
    });
  raidPacks = require('./services/raid-packs.cjs').createRaidPacks(async () => {
    const saved = await store.load();
    if (!saved.directory) throw new Error('Set up your SPT installation before saving raid packs.');
    const installation = await inspectInstallation(saved.directory);
    if (!installation.valid) throw new Error(installation.message);
    return path.join(installation.modsPath, 'SPT-Generation', 'content', 'raid-editor-packs');
  }, { recentFile: path.join(app.getPath('userData'), 'raid-editor', 'recent.json'),
    readQuestZoneStatus: async () => {
      const saved = await store.load();
      const installation = await inspectInstallation(saved.directory);
      return require('./services/wtt-quest-zones.cjs').wttQuestZoneStatus(installation);
    },
    syncQuestZones: async zones => {
      const saved = await store.load();
      const installation = await inspectInstallation(saved.directory);
      if (!installation.valid) throw new Error(installation.message);
      return require('./services/wtt-quest-zones.cjs').syncWttQuestZones(installation, zones);
    },
    cacheRoot: path.join(app.getPath('userData'), 'raid-editor'), raidVariant: async (mapId, variantId) => {
      const saved = await store.load();
      const found = await inspectInstallation(saved.directory);
      if (!found.valid) return null;
      const all = await require('./services/raid-variants.cjs').discoverVariants(found.rootPath, found.version);
      return all.variants.find(entry => entry.loadable && entry.mapId === mapId && entry.id === variantId) || null;
    }, catalog: async () => {
    const saved = await store.load();
    const catalog = await require('./services/catalog.cjs').loadCatalog(saved.directory);
    const { document: generations } = await content.workspace();
    return { catalog, generations };
  } });
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  registerHandlers();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', () => { modelPreview?.dispose(); raidViewer?.dispose(); });
