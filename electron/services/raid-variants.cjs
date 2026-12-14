const fs = require('node:fs/promises');
const path = require('node:path');

// Presentation for known Tarkov locations. Availability always comes from map discovery;
// this table only groups SPT location ids and positions markers on the native region map.
const LOCATIONS = [
  { id: 'customs', name: 'Customs', maps: ['bigmap'], banner: 'banner_bigmap', x: .565, y: .53 },
  { id: 'factory', name: 'Factory', maps: ['factory4_day', 'factory4_night'], banner: 'banner_factory4', x: .49, y: .575 },
  { id: 'woods', name: 'Woods', maps: ['woods'], banner: 'banner_woods', x: .41, y: .4 },
  { id: 'interchange', name: 'Interchange', maps: ['interchange'], banner: 'banner_interchange', x: .585, y: .69 },
  { id: 'reserve', name: 'Reserve', maps: ['rezervbase'], banner: 'banner_RezervBase', x: .55, y: .28 },
  { id: 'shoreline', name: 'Shoreline', maps: ['shoreline'], banner: 'banner_shoreline', x: .235, y: .66 },
  { id: 'lighthouse', name: 'Lighthouse', maps: ['lighthouse'], banner: 'banner_lighthouse', x: .13, y: .52 },
  { id: 'streets', name: 'Streets of Tarkov', maps: ['tarkovstreets'], banner: 'banner_TarkovStreets', x: .79, y: .33 },
  { id: 'laboratory', name: 'The Lab', maps: ['laboratory'], banner: 'banner_laboratory', x: .74, y: .45 },
  { id: 'groundzero', name: 'Ground Zero', maps: ['sandbox', 'sandbox_high'], banner: 'banner_Sandbox', x: .86, y: .2 },
  { id: 'terminal', name: 'Terminal', maps: ['terminal'], banner: 'banner_tarkov', x: .3, y: .2 },
  { id: 'labyrinth', name: 'The Labyrinth', maps: ['labyrinth'], banner: 'banner_default', x: null, y: null }
];
const LABS_BOILER_ID = 'manimal-labsboiler';
const LABS_BOILER_GUID = 'com.manimal.labsboiler';
const LABS_OFFICE = 'Assets/Content/Locations/Laboratory/Laboratory_Office_Above_Boiler_Room_floor_1.unity';
const LABS_OFFICE_MX = 'Assets/labsboiler_import/Content/Locations/Laboratory/Laboratory_Office_Above_Boiler_Room_floor_1_MX.unity';
const ORIGINAL_NAMES = { factory4_day: 'Day', factory4_night: 'Night', sandbox: 'Standard', sandbox_high: 'Level 21+' };

const slug = value => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
const pretty = value => String(value).replace(/[-_]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim();
const exists = file => fs.access(file).then(() => true, () => false);
const readJson = async file => JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
const directories = async folder => (await fs.readdir(folder, { withFileTypes: true }).catch(() => [])).filter(entry => entry.isDirectory()).map(entry => entry.name);

function locationFor(mapId) {
  return LOCATIONS.find(location => location.maps.includes(mapId)) ||
    { id: mapId, name: mapId, maps: [mapId], banner: 'banner_default', x: null, y: null, discoveredOnly: true };
}

// BepInPlugin(guid, name, version) is stored as three length-prefixed UTF-8 strings in the
// custom attribute blob, so reading the bytes after the GUID yields the plugin identity.
async function pluginIdentity(folder, guid) {
  const files = [];
  const walk = async (current, depth) => {
    for (const entry of await fs.readdir(current, { withFileTypes: true }).catch(() => [])) {
      const file = path.join(current, entry.name);
      if (entry.isDirectory() && depth < 2) await walk(file, depth + 1);
      else if (entry.isFile() && entry.name.toLowerCase().endsWith('.dll')) files.push(file);
    }
  };
  await walk(folder, 0);
  const needle = Buffer.from(guid, 'utf8');
  for (const file of files) {
    const stat = await fs.stat(file);
    if (stat.size > 16 * 1048576) continue;
    const bytes = await fs.readFile(file);
    let index = bytes.indexOf(needle);
    while (index > 0) {
      if (bytes[index - 1] === needle.length) {
        let offset = index + needle.length;
        const strings = [];
        for (let i = 0; i < 2 && offset < bytes.length; i++) {
          const length = bytes[offset];
          if (length === 0xff || length > 120) break;
          strings.push(bytes.subarray(offset + 1, offset + 1 + length).toString('utf8'));
          offset += 1 + length;
        }
        const version = strings[1] || '';
        // BepInDependency(guid, flags) has the same prefix; only BepInPlugin carries a name and version.
        if (strings[0] && /^\d+(\.\d+){1,3}$/.test(version)) return { guid, file, name: strings[0], version };
      }
      index = bytes.indexOf(needle, index + 1);
    }
  }
  return null;
}

async function findPlugin(plugins, guid) {
  for (const name of await directories(plugins)) {
    const found = await pluginIdentity(path.join(plugins, name), guid);
    if (found) return { ...found, folder: path.join(plugins, name), folderName: name };
  }
  return null;
}

// Identify the BepInPlugin declared in a plugin folder without knowing its GUID in advance.
async function folderPlugin(folder) {
  const candidates = new Set();
  for (const entry of await fs.readdir(folder).catch(() => [])) {
    if (!entry.toLowerCase().endsWith('.dll')) continue;
    const bytes = await fs.readFile(path.join(folder, entry)).catch(() => Buffer.alloc(0));
    for (const match of bytes.toString('latin1').matchAll(/com\.[A-Za-z0-9_.-]{3,60}/g)) candidates.add(match[0]);
  }
  for (const guid of candidates) {
    const found = await pluginIdentity(folder, guid);
    if (found) return found;
  }
  return null;
}

function variant(fields) {
  return { kind: 'scene-replacement', sourceMod: '', modVersion: '', dependencies: [], sceneReferences: [], assetReferences: [],
    compatibility: 'unsupported', discovery: 'detected', loadable: false, diagnostics: [], preview: '', original: false, ...fields };
}

// Providers each inspect one known mod packaging format. A provider returns variants it can
// identify with evidence from installed files; it never invents an installation.
const providers = [
  {
    id: 'labs-boiler-swap',
    label: 'Manimal Labs Boiler standard scene replacement',
    async discover({ plugins, mods }) {
      for (const folderName of await directories(plugins)) {
        const folder = path.join(plugins, folderName);
        if (!(await exists(path.join(folder, 'ManimalLabsBoiler.dll')))) continue;
        const plugin = await pluginIdentity(folder, LABS_BOILER_GUID);
        if (!plugin) continue;
        const bundle = path.join(folder, 'manimal_labs_boiler.bundle');
        const stat = await fs.stat(bundle).catch(() => null);
        const loadable = !!stat?.isFile() && stat.size > 0;
        const server = await exists(path.join(mods, 'ManimalLabsBoiler', 'ManimalLabsBoilerServer.dll'));
        const scenes = [{ original: LABS_OFFICE, replacement: LABS_OFFICE_MX }];
        return [variant({
          id: LABS_BOILER_ID, mapId: 'laboratory', displayName: 'Standard (Manimal Labs Boiler)',
          sourceMod: folderName, modVersion: plugin.version, pluginGuid: plugin.guid, replacesOriginal: true,
          dependencies: ['plugin:' + plugin.guid, ...(server ? ['server:ManimalLabsBoiler'] : [])],
          sceneReferences: scenes, assetReferences: [{ kind: 'bundles', count: 1, bytes: stat?.size || 0 }],
          compatibility: loadable ? 'supported' : 'missing-dependency', loadable,
          replacement: loadable ? { bundles: [bundle], scenes, sourcePlugin: plugin.file } : undefined,
          discovery: folderName + '/ManimalLabsBoiler.dll',
          diagnostics: loadable
            ? ['Replaces the standard Labs office scene. Halloween stays a separate environment.',
              ...(!server ? ['The scene replacement is installed, but the server companion was not found.'] : [])]
            : ['Manimal Labs Boiler is installed without a usable office bundle. Standard Labs still uses the native scene.']
        })];
      }
      return [];
    }
  },
  {
    id: 'content-manifest',
    label: 'Scene replacement content manifest',
    async discover({ plugins, mods, gameVersion }) {
      const found = [];
      for (const folderName of await directories(plugins)) {
        const folder = path.join(plugins, folderName);
        for (const file of (await fs.readdir(folder).catch(() => [])).filter(name => /-content\.json$/i.test(name))) {
          let manifest;
          try { manifest = await readJson(path.join(folder, file)); } catch { continue; }
          if (!Array.isArray(manifest?.Scenes) || !Array.isArray(manifest?.Bundles)) continue;
          const serverBase = (manifest.ServerFiles || []).map(entry => /db\/locations\/([^/]+)\/base\.json$/i.exec(entry.Path || '')?.[1]).find(Boolean);
          const mapId = serverBase || file.replace(/-content\.json$/i, '').toLowerCase();
          const identity = (await pluginIdentity(folder, `com.manimal.${mapId}`)) || null;
          let bundleBytes = 0, missingBundles = 0;
          for (const bundle of manifest.Bundles) {
            const stat = await fs.stat(path.join(folder, bundle.Path || '')).catch(() => null);
            if (stat) bundleBytes += stat.size; else missingBundles++;
          }
          const serverFolder = path.join(mods, folderName);
          const serverInstalled = await exists(serverFolder);
          const diagnostics = [];
          if (manifest.Ready !== true) diagnostics.push('The mod manifest reports that its content is not ready.');
          if (missingBundles) diagnostics.push(`${missingBundles} of ${manifest.Bundles.length} declared bundles are missing.`);
          if (!serverInstalled) diagnostics.push(`The matching server mod folder (${folderName}) is not installed.`);
          if (manifest.TargetClientBuild && gameVersion && !String(gameVersion).startsWith(String(manifest.TargetClientBuild).split('.').slice(0, 3).join('.')))
            diagnostics.push(`Built for client ${manifest.TargetClientBuild}; installed client is ${gameVersion}.`);
          const buildMismatch = diagnostics.some(line => line.startsWith('Built for client'));
          const loadable = manifest.Ready === true && !missingBundles && serverInstalled && !buildMismatch && manifest.Scenes.length > 0;
          diagnostics.push(loadable
            ? `Replaces ${manifest.Scenes.length} native scenes with the mod's own scenes; they are extracted from its bundles into this environment's own cache.`
            : 'Scene replacement environments load only when the mod is complete and built for this game client.');
          const banners = (await fs.readdir(path.join(serverFolder, 'banners')).catch(() => [])).filter(name => /\.(png|jpe?g)$/i.test(name));
          found.push(variant({
            id: slug(identity?.name || folderName), mapId, displayName: pretty(identity?.name || folderName),
            kind: 'scene-replacement', sourceMod: folderName, modVersion: manifest.ModVersion || identity?.version || '',
            pluginGuid: identity?.guid || '', dependencies: serverInstalled ? [`server:${folderName}`] : [],
            sceneReferences: manifest.Scenes.map(scene => ({ original: scene.OriginalPath, replacement: scene.ReplacementPath })),
            assetReferences: [{ kind: 'bundles', count: manifest.Bundles.length, bytes: bundleBytes }],
            sourceBuild: manifest.SourceBuild || '', targetClientBuild: manifest.TargetClientBuild || '',
            compatibility: missingBundles || !serverInstalled || manifest.Ready !== true ? 'missing-dependency' : loadable ? 'supported' : 'detected-unsupported',
            loadable, replacement: loadable ? { bundles: manifest.Bundles.map(entry => path.join(folder, entry.Path)), manifestFile: path.join(folder, file),
              scenes: manifest.Scenes.map(scene => ({ original: scene.OriginalPath, replacement: scene.ReplacementPath })) } : undefined,
            discovery: `${folderName}/${file}`, diagnostics,
            preview: banners.length ? path.join(serverFolder, 'banners', banners.sort()[0]) : ''
          }));
        }
      }
      return found;
    }
  },
  {
    id: 'mapvariants-registry',
    label: 'LennoxP90 MapVariants registry',
    async discover({ plugins }) {
      const found = [];
      for (const folderName of await directories(plugins)) {
        const registryFile = path.join(plugins, folderName, 'maps.json');
        let registry;
        try { registry = await readJson(registryFile); } catch { continue; }
        if (!Array.isArray(registry?.maps)) continue;
        for (const entry of registry.maps) {
          if (typeof entry?.pluginGuid !== 'string' || !Array.isArray(entry.locationIds)) continue;
          const plugin = await findPlugin(plugins, entry.pluginGuid);
          for (const mapId of entry.locationIds.filter(id => /^[a-z0-9_]{2,40}$/.test(id))) {
            const tile = path.join(plugins, folderName, 'tiles', `${mapId}-backport.png`);
            const name = `${entry.backportName || 'Backport'} ${entry.displayName || mapId}`;
            found.push(variant({
              id: slug(plugin?.name || `${entry.backportName}-${mapId}`), mapId, displayName: plugin?.name ? pretty(plugin.name) : name,
              registryName: name, kind: 'scene-replacement', sourceMod: plugin?.folderName || entry.backportName || '', modVersion: plugin?.version || '',
              pluginGuid: entry.pluginGuid, dependencies: [`plugin:${entry.pluginGuid}`, `registry:${folderName}`],
              compatibility: plugin ? 'detected-unsupported' : 'missing-dependency', discovery: `${folderName}/maps.json`,
              installed: !!plugin,
              diagnostics: plugin ? [`Registered with MapVariants as the ${entry.backportName || 'backport'} variant of ${entry.displayName || mapId}. No scene manifest the editor can read was found for it, so it cannot be loaded yet.`]
                : [`Registered with MapVariants, but plugin ${entry.pluginGuid} is not installed.`],
              preview: await exists(tile) ? tile : ''
            }));
          }
        }
      }
      return found;
    }
  },
  {
    id: 'factory-classic',
    label: 'Factory Classic scene preset swap',
    async discover({ plugins, mods }) {
      const plugin = await findPlugin(plugins, 'com.lennoxp90.factoryclassic');
      if (!plugin) return [];
      let config = {};
      for (const name of await directories(mods)) {
        try { config = await readJson(path.join(mods, name, 'config', 'config.json')); if (config.variant) break; } catch { /* next */ }
      }
      const preview = path.join(plugin.folder, 'plugin-data', 'ui', 'factory_classic.png');
      return ['factory4_day', 'factory4_night'].map(mapId => variant({
        id: 'factory-classic', mapId, displayName: 'Factory Classic', kind: 'scene-preset-swap', sourceMod: plugin.folderName,
        modVersion: plugin.version, pluginGuid: plugin.guid, dependencies: [`plugin:${plugin.guid}`],
        compatibility: 'detected-unsupported', discovery: `${plugin.folderName} (BepInPlugin)`,
        diagnostics: [`Swaps the Factory scene preset at runtime${config.variant ? ` (configured variant: ${config.variant})` : ''}. Resolving the swapped scene list is not implemented yet.`],
        preview: preview
      }));
    }
  },
  {
    id: 'event-overlay',
    label: 'Event environment overlay',
    async discover({ plugins }) {
      const found = [];
      for (const folderName of await directories(plugins)) {
        const data = path.join(plugins, folderName, 'plugin-data');
        for (const [area, mapId] of [['labs', 'laboratory'], ['lighthouse', 'lighthouse'], ['factory', 'factory4_day']]) {
          const bundles = (await fs.readdir(path.join(data, area)).catch(() => [])).filter(name => name.endsWith('.bundle'));
          if (!bundles.length) continue;
          const layer = await exists(path.join(data, area, `${area}-layer.json`));
          let bytes = 0;
          for (const bundle of bundles) bytes += (await fs.stat(path.join(data, area, bundle))).size;
          const eventName = /halloween/i.test(folderName + bundles.join()) ? 'Halloween' : 'Event';
          const year = /20\d\d/.exec(folderName)?.[0] || '';
          const preview = path.join(data, 'ui', `${area}_halloween.png`);
          const plugin = await folderPlugin(path.join(plugins, folderName));
          // A layer rules file next to the bundle is the format verified against the mod's loader:
          // one additive scene plus hide rules, with optional moved-object rules in extracts.json.
          const hideFile = path.join(data, area, `${area}-layer.json`);
          const extracts = path.join(data, area, 'extracts.json');
          const recognized = layer && bundles.length === 1;
          let moveFile = '';
          try { if (Array.isArray((await readJson(extracts)).moved)) moveFile = extracts; } catch { /* optional */ }
          found.push(variant({
            id: slug(`${folderName}-${area}`), mapId,
            displayName: mapId === 'laboratory' ? `Infected Labs (${eventName}${year ? ` ${year}` : ''})` : `${eventName}${year ? ` ${year}` : ''} ${area[0].toUpperCase()}${area.slice(1)}`,
            kind: 'overlay', sourceMod: folderName, modVersion: plugin?.version || '', pluginGuid: plugin?.guid || '', dependencies: [`plugin-folder:${folderName}`],
            sceneReferences: [{ original: 'native scenes', replacement: `${bundles.length} additive event bundle${bundles.length === 1 ? '' : 's'}` }],
            assetReferences: [{ kind: 'bundles', count: bundles.length, bytes }, ...(layer ? [{ kind: 'layer-rules', file: `${area}-layer.json` }] : [])],
            compatibility: recognized ? 'supported' : 'detected-unsupported', loadable: recognized, discovery: `${folderName}/plugin-data/${area}`,
            overlay: recognized ? { bundles: bundles.map(name => path.join(data, area, name)), hideFile, moveFile } : undefined,
            diagnostics: recognized
              ? [`Event layer over the original scenes: the additive scene is extracted into this environment's own cache and the mod's ${moveFile ? 'hide and move' : 'hide'} rules are applied to the native props.`]
              : ['Adds an event layer on top of the native scenes, but without a recognized layer rules file the editor cannot reproduce it safely.'],
            preview: await exists(preview) ? preview : ''
          }));
        }
      }
      return found;
    }
  }
];

// Merge evidence for the same environment from several providers (e.g. a content manifest
// and the MapVariants registry both describing Manimal's Interchange).
function merge(variants) {
  const merged = [];
  for (const entry of variants) {
    const same = merged.find(existing => existing.mapId === entry.mapId &&
      ((entry.pluginGuid && existing.pluginGuid === entry.pluginGuid) || existing.id === entry.id));
    if (!same) { merged.push({ ...entry, providers: [entry.discovery] }); continue; }
    same.providers.push(entry.discovery);
    for (const key of ['modVersion', 'preview', 'pluginGuid', 'sourceMod']) if (!same[key] && entry[key]) same[key] = entry[key];
    if (!same.sceneReferences.length) same.sceneReferences = entry.sceneReferences;
    if (!same.assetReferences.length) same.assetReferences = entry.assetReferences;
    same.dependencies = [...new Set([...same.dependencies, ...entry.dependencies])];
    // A loadable environment keeps its own explanation; other providers only confirm the registration.
    if (same.loadable && !entry.loadable) same.diagnostics.push(`Also registered through ${String(entry.discovery).split('/')[0]}.`);
    else for (const line of entry.diagnostics) if (!same.diagnostics.includes(line)) same.diagnostics.push(line);
    if (entry.compatibility === 'missing-dependency' && entry.installed !== false) same.compatibility = 'missing-dependency';
  }
  return merged;
}

function cacheIdentity(mapId, variantId) {
  // Original environments keep their established cache folders.
  return !variantId || variantId === 'original' ? mapId : `${mapId}--${slug(variantId)}`;
}

// The SPT version names the server; mods target the game client's build, stored in the
// FileVersion string of EscapeFromTarkov.exe's version resource.
async function clientBuild(rootPath) {
  try {
    const text = (await fs.readFile(path.join(rootPath, 'EscapeFromTarkov.exe'))).toString('utf16le');
    return /FileVersion\u0000+(\d+(?:\.\d+){2,3})/.exec(text)?.[1] || '';
  } catch { return ''; }
}

async function discoverVariants(rootPath, sptVersion) {
  const gameVersion = await clientBuild(rootPath) || sptVersion;
  const context = { root: rootPath, plugins: path.join(rootPath, 'BepInEx', 'plugins'), mods: path.join(rootPath, 'SPT_Runtime', 'user', 'mods'), gameVersion };
  const results = [], failures = [];
  for (const provider of providers) {
    try { for (const entry of await provider.discover(context)) results.push({ ...entry, provider: provider.id }); }
    catch (error) { failures.push({ provider: provider.id, message: error.message }); }
  }
  return { variants: merge(results).map(entry => ({ ...entry, cacheId: cacheIdentity(entry.mapId, entry.id) })), failures, providers: providers.map(({ id, label }) => ({ id, label })) };
}

function originalVariant(map) {
  return variant({
    id: 'original', mapId: map.id, displayName: ORIGINAL_NAMES[map.id] || 'Original', kind: 'original', original: true,
    sourceMod: '', modVersion: '', compatibility: map.scenes?.length && !map.diagnostic ? 'supported' : 'unsupported',
    discovery: 'native scene preset', loadable: !!map.scenes?.length && !map.diagnostic,
    sceneReferences: (map.scenes || []).map(scene => ({ original: scene.scene })),
    diagnostics: [map.diagnostic, map.warning].filter(Boolean), cacheId: cacheIdentity(map.id, 'original'), cache: map.cache
  });
}

function defaultReplacement(map, modVariants) {
  return modVariants.find(entry => entry.mapId === map.id && entry.replacesOriginal && entry.loadable &&
    entry.replacement.scenes.every(pair => map.scenes?.some(scene => scene.scene?.toLowerCase() === pair.original.toLowerCase())));
}

function buildLocations(maps, modVariants) {
  const byLocation = new Map();
  for (const map of maps) {
    const location = locationFor(map.id);
    if (!byLocation.has(location.id)) byLocation.set(location.id, { ...location, maps: [], variants: [] });
    const entry = byLocation.get(location.id);
    entry.maps.push(map.id);
    entry.variants.push(defaultReplacement(map, modVariants) || originalVariant(map));
  }
  for (const modVariant of modVariants) {
    if (modVariant.replacesOriginal) continue;
    const location = locationFor(modVariant.mapId);
    const entry = byLocation.get(location.id);
    if (entry) entry.variants.push(modVariant);
  }
  const ordered = [...LOCATIONS.map(location => byLocation.get(location.id)).filter(Boolean),
    ...[...byLocation.values()].filter(location => location.discoveredOnly)];
  return ordered.map(location => ({ ...location, available: location.variants.some(entry => entry.loadable) }));
}

module.exports = { LOCATIONS, clientBuild, discoverVariants, buildLocations, cacheIdentity, pluginIdentity, locationFor, defaultReplacement };
