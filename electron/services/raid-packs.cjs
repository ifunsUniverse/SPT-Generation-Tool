const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { referenceFor, containerIdFor } = require('./raid-native-references.cjs');
const { companySafeReplacements } = require('./raid-company-safes.cjs');
const { containerClonePlan, verifiedReplacementIndexSource } = require('./raid-customs-containers.cjs');
const { nativeContainerMutationFor } = require('./raid-native-container-mutations.cjs');
const { wttQuestZoneId } = require('./wtt-quest-zones.cjs');
const { weaponCatalog } = require('./weapons.cjs');
const weaponRules = require('../../app/weapon-rules.js');

function createRaidPacks(root, options = {}) {
  const validMap = value => typeof value === 'string' && /^[a-z0-9_]{2,40}$/.test(value);
  const resolveFolder = async mapId => {
    if (!validMap(mapId)) throw new Error('Invalid map identifier.');
    return path.join(typeof root === 'function' ? await root() : root, mapId);
  };
  const validId = value => typeof value === 'string' && (/^[a-f0-9-]{36}$/i.test(value) || /^[a-f0-9]{32}$/i.test(value));
  const finite = value => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) < 10000;
  const vector = (value, positive = false) => Array.isArray(value) && value.length === 3 && value.every(n => finite(n) && (!positive || n > 0));
  const weight = value => Number.isFinite(value) && value >= 0 && value <= 1000000;
  const shortText = (value, limit = 500) => typeof value === 'string' && value.length <= limit;
  const validContainer = value => value && /^\d+$/.test(value.componentPathId) &&
    ['', 'medical', 'technical', 'ration'].includes(value.crateType ?? '') &&
    ['vanilla', 'hybrid', 'custom'].includes(value.mode) &&
    ['original', 'unlocked', 'locked'].includes(value.lockState) &&
    shortText(value.requiredKeyId ?? '', 128) &&
    (value.lockState === 'locked' || !value.requiredKeyId) &&
    finite(value.activationChance) && value.activationChance >= 0 && value.activationChance <= 100 &&
    Number.isInteger(value.minSelections) && Number.isInteger(value.maxSelections) &&
    value.minSelections >= 0 && value.maxSelections >= value.minSelections && value.maxSelections <= 20 &&
    Array.isArray(value.items) && value.items.length <= 100 &&
    value.items.every(item => shortText(item?.sourceId, 128) && item.sourceId && weight(item.weight) &&
      Number.isInteger(item.minQuantity) && Number.isInteger(item.maxQuantity) &&
      item.minQuantity >= 1 && item.maxQuantity >= item.minQuantity && item.maxQuantity <= 10000 &&
      typeof item.enabled === 'boolean');
  function validate(pack) {
    if (!pack || pack.schemaVersion !== 1 || !validMap(pack.mapId) || !validId(pack.id) ||
        typeof pack.name !== 'string' || pack.name.trim().length < 1 || pack.name.length > 100 ||
        !Array.isArray(pack.points) || pack.points.length > 1000) throw new Error('Invalid raid placement pack.');
    // Optional environment binding and authoring metadata; absent on legacy packs.
    const environment = pack.environment;
    if (!shortText(pack.description ?? '', 1000) || !shortText(pack.author ?? '', 100) ||
        !shortText(pack.gameVersion ?? '', 40) || !shortText(pack.createdAt ?? '', 40) || !shortText(pack.updatedAt ?? '', 40) ||
        (environment !== undefined && (!environment || typeof environment !== 'object' ||
          !/^[a-z0-9-]{1,64}$/.test(environment.variantId) || !shortText(environment.displayName ?? '', 120) ||
          !shortText(environment.kind ?? '', 40) || !shortText(environment.sourceMod ?? '', 120) ||
          !shortText(environment.sourceVersion ?? '', 40) || !shortText(environment.locationId ?? '', 40) ||
          !shortText(environment.pluginGuid ?? '', 120))))
      throw new Error('Invalid raid pack metadata.');
    const ids = new Set();
    const zones = new Set();
    const bots = [];
    const loot = new Set();
    for (const point of pack.points) {
      if (!validId(point?.id) || ids.has(point.id) || !['loot', 'bot', 'zone', 'quest-zone'].includes(point.kind) ||
          typeof point.name !== 'string' || point.name.length > 100 ||
          typeof point.sourceId !== 'string' || point.sourceId.length > 128 ||
          !vector(point.position) || !vector(point.rotation) || !vector(point.scale, true) ||
          !finite(point.probability) || point.probability < 0 || point.probability > 100 ||
          typeof point.enabled !== 'boolean') throw new Error('A raid point has invalid properties.');
      if (point.kind === 'loot' && (!Number.isInteger(point.minQuantity) || !Number.isInteger(point.maxQuantity) ||
          point.minQuantity < 1 || point.maxQuantity < point.minQuantity || point.maxQuantity > 10000)) throw new Error('Invalid loot quantity.');
      if (point.kind === 'zone') {
        if (!vector(point.dimensions, true) || point.dimensions.some(n => n > 1000) ||
            !['hold', 'roam', 'patrol', 'guard'].includes(point.behavior?.preset) ||
            !['walk', 'run'].includes(point.behavior?.speed) ||
            !finite(point.behavior?.idleMin) || !finite(point.behavior?.idleMax) ||
            point.behavior.idleMin < 0 || point.behavior.idleMax < point.behavior.idleMin ||
            !finite(point.behavior?.maxExcursion) || point.behavior.maxExcursion < 0 ||
            typeof point.behavior.returnToZone !== 'boolean' ||
            typeof point.behavior.leaveForCombat !== 'boolean' ||
            typeof point.behavior.resumeAfterCombat !== 'boolean' ||
            !shortText(point.notes ?? '') || !Array.isArray(point.patrolPoints) || point.patrolPoints.length > 100 ||
            !['loop', 'reverse'].includes(point.patrolMode ?? 'loop')) throw new Error('Invalid activity zone.');
        const patrolIds = new Set();
        for (const patrol of point.patrolPoints) {
          if (!validId(patrol?.id) || patrolIds.has(patrol.id) || !vector(patrol.position) ||
              !vector(patrol.rotation) || !finite(patrol.waitSeconds) || patrol.waitSeconds < 0 || patrol.waitSeconds > 3600)
            throw new Error('Invalid patrol point.');
          patrolIds.add(patrol.id);
        }
        zones.add(point.id);
      }
      if (point.weaponBuild !== undefined) {
        const build = point.weaponBuild;
        if (point.kind !== 'loot' || point.minQuantity !== 1 || point.maxQuantity !== 1 || point.itemPool !== undefined ||
            !build || build.baseId !== point.sourceId || !/^[a-f0-9]{24}$/.test(build.baseId) || !/^[a-f0-9]{24}$/.test(build.ammoId ?? '') ||
            !Array.isArray(build.parts) || build.parts.length > 100 || build.parts.some(part =>
              !part || !/^[a-f0-9]{24}$/.test(part.tpl ?? '') || typeof part.parent !== 'string' ||
              part.parent.length > 700 || !/^root(?:\/[A-Za-z0-9_]+){0,12}$/.test(part.parent) ||
              typeof part.slot !== 'string' || part.slot.length > 100 || !/^[A-Za-z0-9_]+$/.test(part.slot)))
          throw new Error('An authored weapon spawn needs one build, one weapon, and no loot pool.');
      }
      if (point.kind === 'quest-zone') {
        wttQuestZoneId(point.id);
        if (!point.name.trim() || !vector(point.dimensions, true) ||
            point.dimensions.some(size => size > 1000) || (point.questZoneType ?? 'exploration') !== 'exploration')
          throw new Error('A quest zone needs a name and three positive dimensions up to 1,000 metres.');
      }
      if (point.kind === 'bot') bots.push(point);
      if (point.kind === 'loot') {
        loot.add(point.id);
        if (point.gravity !== undefined && typeof point.gravity !== 'boolean') throw new Error('Invalid loot gravity setting.');
        if (point.snapDistance !== undefined && (!finite(point.snapDistance) || point.snapDistance <= 0 || point.snapDistance > 20)) throw new Error('Invalid snap distance.');
        if (point.itemPool !== undefined) {
          if (!Array.isArray(point.itemPool) || point.itemPool.length < 1 || point.itemPool.length > 100 ||
              point.itemPool.some(entry => !shortText(entry?.sourceId, 128) || !entry.sourceId || !weight(entry.weight) || typeof entry.enabled !== 'boolean') ||
              !point.itemPool.some(entry => entry.enabled && entry.weight > 0)) throw new Error('Invalid weighted item pool.');
        }
        if (point.placementGroupId !== undefined && point.placementGroupId !== '' && !validId(point.placementGroupId)) throw new Error('Invalid placement group assignment.');
        if (point.placementWeight !== undefined && !weight(point.placementWeight)) throw new Error('Invalid placement weight.');
      }
      ids.add(point.id);
    }
    for (const bot of bots) if (bot.zoneId && !zones.has(bot.zoneId)) throw new Error('Bot references a missing activity zone.');
    const groups = pack.groups ?? [];
    if (!Array.isArray(groups) || groups.length > 200) throw new Error('Invalid loot groups.');
    const groupIds = new Set();
    for (const group of groups) {
      if (!validId(group?.id) || groupIds.has(group.id) || !shortText(group.name, 100) || !group.name.trim() ||
          group.mapId !== pack.mapId || group.type !== 'placement' || typeof group.enabled !== 'boolean' ||
          !finite(group.probability) || group.probability < 0 || group.probability > 100 || !shortText(group.notes ?? ''))
        throw new Error('Invalid loot group.');
      groupIds.add(group.id);
    }
    for (const point of pack.points) if (point.kind === 'loot' && point.placementGroupId && !groupIds.has(point.placementGroupId))
      throw new Error('Loot point references a missing placement group.');
    const world = pack.worldModifications ?? [];
    if (!Array.isArray(world) || world.length > 1000) throw new Error('Invalid world modifications.');
    const worldSources = new Set();
    const worldIds = new Set();
    for (const change of world) {
      const source = `${change?.sourceHash}:${change?.sceneIndex}:${change?.transform}`;
      if (!validId(change?.id) || worldIds.has(change.id) || worldSources.has(source) ||
          !/^[a-f0-9]{16}$/i.test(change.sourceHash) || !Number.isInteger(change.sceneIndex) || change.sceneIndex < 0 || change.sceneIndex > 10000 ||
          !/^\d+$/.test(change.transform) || !/^(?:level\d+|[A-Za-z0-9_.-]{1,120}\.bundle)$/.test(change.sourceFile) ||
          !shortText(change.interactiveId ?? '', 160) || !shortText(change.alias ?? '', 100) ||
          !['', 'open', 'closed'].includes(change.opening) || !['', 'locked', 'unlocked'].includes(change.lockState) ||
          !shortText(change.requiredKeyId ?? '', 128) || (change.requiredKeyId && change.lockState !== 'locked') ||
          (change.lockState === 'locked' && change.opening === 'open') ||
          typeof change.enabled !== 'boolean' ||
          !['', 'original', 'enabled', 'disabled', 'removed'].includes(change.objectState ?? '') ||
          !['', 'selected', 'children'].includes(change.scope ?? '') ||
          (change.position !== undefined && !vector(change.position)) ||
          (change.rotation !== undefined && !vector(change.rotation)) ||
          (change.scale !== undefined && (!vector(change.scale) || change.scale.some(n => n === 0))) ||
          (change.colliderOverrides !== undefined && (!Array.isArray(change.colliderOverrides) ||
            change.colliderOverrides.length > 64 || change.colliderOverrides.some(part => !/^\d+$/.test(part?.pathId) || typeof part.enabled !== 'boolean'))) ||
          (change.container !== undefined && (!validContainer(change.container) || change.container.crateType)) ||
          (!change.opening && !change.lockState && !change.objectState && !change.position && !change.rotation && !change.scale && !change.colliderOverrides?.length && !change.container))
        throw new Error('Invalid native world modification.');
      worldIds.add(change.id); worldSources.add(source);
    }
    const lights = pack.authoredLights ?? [];
    if (!Array.isArray(lights) || lights.length > 128) throw new Error('A raid pack can contain at most 128 lights.');
    const boundedLightNumber = (value, min, max) => finite(value) && value >= min && value <= max;
    for (const light of lights) {
      const parent = light?.parent;
      if (!validId(light?.id) || ids.has(light.id) || worldIds.has(light.id) || !shortText(light.name, 100) || !light.name.trim() ||
          !['point', 'spot'].includes(light.type) || !/^#[a-f0-9]{6}$/i.test(light.color) || typeof light.enabled !== 'boolean' ||
          !vector(light.position) || !vector(light.rotation) || !boundedLightNumber(light.intensity, 0, 20) ||
          !boundedLightNumber(light.range, .25, 100) || !boundedLightNumber(light.spotAngle, 1, 179) ||
          (parent != null && (!/^[a-f0-9]{16}$/i.test(parent.sourceHash) || !/^\d+$/.test(parent.transform) ||
            !/^(?:level\d+|[A-Za-z0-9_.-]{1,120}\.bundle)$/.test(parent.sourceFile) ||
            !Number.isInteger(parent.sceneIndex) || parent.sceneIndex < 0 || parent.sceneIndex > 10000)))
        throw new Error('Invalid authored light source.');
      ids.add(light.id);
    }
    const added = pack.addedEnvironment ?? [];
    if (!Array.isArray(added) || added.length > 500) throw new Error('Invalid added environment objects.');
    for (const entry of added) {
      if (!validId(entry?.id) || ids.has(entry.id) || worldIds.has(entry.id) ||
          !/^[a-f0-9]{16}$/i.test(entry.sourceHash) || !/^(?:level\d+|[A-Za-z0-9_.-]{1,120}\.bundle)$/.test(entry.sourceFile) ||
          !Number.isInteger(entry.sceneIndex) || entry.sceneIndex < 0 || entry.sceneIndex > 10000 ||
          !/^\d+$/.test(entry.transform) || !shortText(entry.name, 100) || !entry.name.trim() ||
          !vector(entry.position) || !vector(entry.rotation) || !vector(entry.scale, true) ||
          (entry.container !== undefined && (!validContainer(entry.container) || !/^\d+$/.test(entry.visualTransform))) ||
          (entry.spawnChance !== undefined && (!Number.isInteger(entry.spawnChance) || entry.spawnChance < 0 || entry.spawnChance > 100)) ||
          typeof entry.enabled !== 'boolean') throw new Error('Invalid added environment object.');
      ids.add(entry.id);
    }
    return pack;
  }
  const publishRoot = async () => options.publishedRoot
    ? (typeof options.publishedRoot === 'function' ? options.publishedRoot() : options.publishedRoot)
    : path.join(path.dirname(typeof root === 'function' ? await root() : root), 'raid-published');
  const digest = data => createHash('sha256').update(data).digest('hex');
  async function publication(id, mapId) {
    const file = path.join(await publishRoot(), mapId, `${id}.json`);
    try {
      const data = JSON.parse(await fs.readFile(file, 'utf8'));
      if (data?.schemaVersion !== 1 || data?.pack?.id !== id || data?.pack?.mapId !== mapId ||
          digest(JSON.stringify(data.pack)) !== data.revision) return null;
      validate(data.pack);
      return { revision: data.revision, publishedAt: data.publishedAt, path: file };
    } catch { return null; }
  }
  async function list(mapId = 'factory4_day') {
    const folder = await resolveFolder(mapId);
    let names;
    try { names = await fs.readdir(folder); }
    catch (error) { if (error.code !== 'ENOENT') throw error; names = []; }
    const files = names.filter(name => /^(?:[a-f0-9-]{36}|[a-f0-9]{32})\.json$/i.test(name));
    const packs = [];
    for (const file of files) {
      try { const pack = validate(JSON.parse(await fs.readFile(path.join(folder, file), 'utf8'))); if (pack.mapId === mapId && file.toLowerCase() === `${pack.id}.json`.toLowerCase()) packs.push({ id: pack.id, name: pack.name, points: pack.points.length, published: await publication(pack.id, mapId) }); }
      catch { /* keep malformed files untouched */ }
    }
    return { ok: true, packs, active: null };
  }
  async function load(id, mapId = 'factory4_day') {
    if (!validId(id)) throw new Error('Choose a saved pack.');
    const folder = await resolveFolder(mapId);
    const pack = validate(JSON.parse(await fs.readFile(path.join(folder, `${id}.json`), 'utf8')));
    if (pack.mapId !== mapId || pack.id.toLowerCase() !== id.toLowerCase()) throw new Error('This placement pack has a mismatched map or identifier.');
    return { ok: true, pack };
  }
  async function save(input) {
    const pack = validate(input);
    const existing = (await catalogPacks()).find(entry => entry.id.toLowerCase() === pack.id.toLowerCase() && entry.mapId !== pack.mapId);
    if (existing) throw new Error(`Pack ${pack.id} already belongs to ${existing.mapId}; its map cannot change while saving.`);
    const containerSettings = [...(pack.worldModifications || []), ...(pack.addedEnvironment || [])]
      .map(entry => entry.container).filter(Boolean);
    const doorKeys = (pack.worldModifications || []).filter(change => change.requiredKeyId).map(change => change.requiredKeyId);
    if ((containerSettings.length || doorKeys.length) && options.catalog) {
      const { catalog, generations } = await options.catalog();
      const custom = new Map((generations.items || []).map(item => [item.id, item]));
      const validItem = id => catalog.items.has(id) || custom.has(id);
      const keyType = id => require('./keys.cjs').keyType(custom.get(id)?.cloneFrom || id, catalog.templates);
      // Native Door components open with mechanical keys; keycard readers are a separate native type.
      for (const id of doorKeys) if (!validItem(id) || keyType(id) !== 'mechanical')
        throw new Error(`Door key ${id} must be a registered mechanical key.`);
      for (const settings of containerSettings) {
        // The game's container unlock matches key items only (KeycardComponent is a separate type).
        if (settings.requiredKeyId && (!validItem(settings.requiredKeyId) || keyType(settings.requiredKeyId) !== 'mechanical'))
          throw new Error('A container requires a registered mechanical key.');
        for (const item of settings.items) if (!validItem(item.sourceId))
          throw new Error(`Container loot item ${item.sourceId} is not registered.`);
      }
    }
    const folder = await resolveFolder(pack.mapId);
    await fs.mkdir(folder, { recursive: true });
    const target = path.join(folder, `${pack.id}.json`);
    const temporary = path.join(folder, `${randomUUID()}.tmp`);
    try {
      await fs.writeFile(temporary, JSON.stringify(pack, null, 2) + '\n', { flag: 'wx' });
      await fs.rename(temporary, target);
      const written = validate(JSON.parse(await fs.readFile(target, 'utf8')));
      if (written.id !== pack.id || written.mapId !== pack.mapId || digest(JSON.stringify(written)) !== digest(JSON.stringify(pack)))
        throw new Error(`The saved editor pack at ${target} did not match the requested pack.`);
      console.info(`[Raid Pack] editor saved name=${JSON.stringify(pack.name)} id=${pack.id} map=${pack.mapId} points=${pack.points.length} path=${target}`);
      return { ok: true, path: target, runtimeReady: false };
    } finally { await fs.rm(temporary, { force: true }).catch(() => {}); }
  }
  // The editor's Save Pack command has one authoritative entry point. Keep the
  // editable copy even when validation rejects the runtime copy, and retain the
  // last valid published revision until a new one passes read-back verification.
  async function saveAndPublish(input) {
    const pack = validate(input);
    const previousPublished = await publication(pack.id, pack.mapId);
    const saved = await save(pack);
    let published;
    try { published = await publish(pack.id, pack.mapId); }
    catch (error) { published = { ok: false, code: 'PUBLISH_WRITE_FAILED', message: error.message, errors: [error.message] }; }
    return { ...saved, publication: published, previousPublished };
  }
  async function publish(id, mapId = 'factory4_day') {
    const { pack } = await load(id, mapId);
    const questZoneSync = await commitQuestZones(pack).catch(error => ({ available: false, warning: error.message }));
    if (!options.catalog) throw new Error('Pack publishing needs a connected SPT catalog.');
    const { catalog, generations } = await options.catalog();
    const errors = [];
    const issues = [];
    const map = [...catalog.locations.values()].find(entry => entry.id === mapId || entry.gameId?.toLowerCase() === mapId);
    if (!map) errors.push(`Map ${mapId} is not registered in SPT.`);
    const customItems = new Set((generations.items || []).map(item => item.id));
    const customBots = new Set((generations.bots || []).filter(bot => !bot.leaderId).map(bot => bot.id));
    const itemIds = new Set([...catalog.items.keys(), ...customItems]);
    const botIds = new Set([...catalog.bots.keys(), ...customBots]);
    // Keep reusable groups in the editor. The existing SPT companion expects
    // every published group to have an eligible placement, so omit dormant
    // groups and their non-spawning points from the runtime copy only.
    const eligibleGroupIds = new Set(pack.points
      .filter(point => point.kind === 'loot' && point.enabled && point.placementGroupId && (point.placementWeight ?? 1) > 0)
      .map(point => point.placementGroupId));
    const publishPoints = pack.points.filter(point => point.kind !== 'quest-zone' && (point.kind !== 'loot' || !point.placementGroupId || eligibleGroupIds.has(point.placementGroupId)));
    let weaponData;
    for (const point of publishPoints) {
      if (point.weaponBuild) {
        try {
          weaponData ??= weaponCatalog(catalog);
          const problem = weaponRules.errors(weaponData, point.weaponBuild)[0];
          if (problem) errors.push((point.name || point.id) + ': ' + problem);
        } catch (error) { errors.push((point.name || point.id) + ': Weapon build could not be validated: ' + error.message); }
      }
      if (!point.enabled) continue;
      if (point.kind === 'loot') {
        for (const sourceId of (point.itemPool || []).length
          ? point.itemPool.filter(item => item.enabled && item.weight > 0).map(item => item.sourceId) : [point.sourceId])
          if (!itemIds.has(sourceId)) errors.push(`${point.name || point.id}: item ${sourceId} is not registered.`);
      }
      if (point.kind === 'bot' && !botIds.has(point.sourceId)) errors.push(`${point.name || point.id}: NPC ${point.sourceId} is not registered.`);
    }
    if (pack.points.some(point => point.enabled && point.kind === 'bot'))
      errors.push('Custom bot placement is not yet verified for this SPT runtime. Save this as a draft until NPC deployment is supported.');
    if (pack.points.some(point => point.enabled && point.kind === 'zone'))
      errors.push('Activity zones and patrol movement are not yet deployed. Save this as a draft until client AI integration is supported.');
    // Untouched loot settings (vanilla loot, original lock) change nothing in a raid.
    const neutralContainer = container => !container || (container.mode === 'vanilla' && ['original', ''].includes(container.lockState || '') && !container.requiredKeyId);
    const isLockOverride = change => !!change.interactiveId && !!(change.opening || change.lockState) &&
      (!change.objectState || change.objectState === 'original') && !change.position && !change.rotation && !change.scale && !change.colliderOverrides?.length && neutralContainer(change.container);
    const isStaticTransform = change => !change.interactiveId && !change.opening && !change.lockState &&
      (!change.objectState || change.objectState === 'original') && (change.position || change.rotation || change.scale) &&
      !change.colliderOverrides?.length && neutralContainer(change.container);
    const isNativeContainer = change => !!change.container && !!change.container.componentPathId &&
      !change.opening && !change.position && !change.rotation && !change.scale &&
      (!change.objectState || change.objectState === 'original') && !change.colliderOverrides?.length &&
      (!change.lockState || ['locked', 'unlocked'].includes(change.lockState));
    const isNoOp = change => !change.opening && !change.lockState &&
      (!change.objectState || change.objectState === 'original') && !change.position &&
      !change.rotation && !change.scale && !change.colliderOverrides?.length &&
      (change.container || change.objectState === 'original') && neutralContainer(change.container);
    const safeReplacements = companySafeReplacements(pack);
    const replacedNative = new Set(safeReplacements.map(entry => entry.originalEditId));
    const safeCloneIds = new Set(safeReplacements.map(entry => entry.entryId));
    const variantId = pack.environment?.variantId || 'original';
    const verifiedVariant = variantId === 'original' ? null : await options.raidVariant?.(mapId, variantId);
    const nativeClones = await containerClonePlan({ ...pack, addedEnvironment: (pack.addedEnvironment || []).filter(entry => !safeCloneIds.has(entry.id)) },
      options.cacheRoot, { variant: verifiedVariant });
    const replacementClones = new Set([...safeReplacements,...nativeClones].map(entry => entry.entryId));
    const mutationProofs = new Map(), rejectedMutations = new Set(), proofCache = new Map();
    const replacementIndex = await verifiedReplacementIndexSource(pack,options.cacheRoot,verifiedVariant);
    const publishedLights = [];
    const lightReferences = new Map();
    for (const light of (pack.authoredLights || []).filter(light => light.enabled)) {
      try {
        if (variantId !== 'original' && !replacementIndex)
          throw new Error('This variant does not have a verified in-raid scene mapping.');
        const { parent, ...entry } = light;
        let reference;
        if (parent) {
          if (!options.cacheRoot) throw new Error('Native object cache is unavailable.');
          const key = [parent.sourceHash,parent.sceneIndex,parent.transform].join(':');
          if (!lightReferences.has(key)) lightReferences.set(key,
            await referenceFor(options.cacheRoot, verifiedVariant?.cacheId || mapId, { ...parent, alias:light.name },
              { attach: true, replacementIndex }));
          reference = lightReferences.get(key);
        }
        publishedLights.push({ id:entry.id, name:entry.name, type:entry.type, enabled:true, position:entry.position,
          rotation:entry.rotation, color:entry.color, intensity:entry.intensity, range:entry.range, spotAngle:entry.spotAngle,
          ...(reference ? { reference } : {}) });
      } catch (error) {
        issues.push({ code:'LIGHT_SOURCE_UNRESOLVED',objectId:light.id,name:light.name,type:'Light source',operation:'Add light',reason:error.message });
        errors.push(light.name + ': ' + error.message);
      }
    }
    if (options.cacheRoot) for (const change of (pack.worldModifications || []).filter(item => item.enabled && !replacedNative.has(item.id))) {
      try {
        const proof = await nativeContainerMutationFor(options.cacheRoot,mapId,variantId,change,proofCache,replacementIndex);
        if (proof) mutationProofs.set(change.id,proof);
      } catch (error) {
        rejectedMutations.add(change.id);
        const issue = { code:'NATIVE_CONTAINER_ASSEMBLY_UNRESOLVED', objectId:change.id, name:change.alias || change.transform,
          type:'Native container assembly', sourceHash:change.sourceHash, sceneIndex:change.sceneIndex, transform:change.transform,
          sourceFile:change.sourceFile, operation:'Move or disable container', reason:error.message };
        issues.push(issue); errors.push(issue.name + ': ' + issue.reason);
      }
    }
    const runtimeReferences = new Map();
    for (const change of (pack.worldModifications || []).filter(change => change.enabled && !mutationProofs.has(change.id) && !rejectedMutations.has(change.id) && isStaticTransform(change))) {
      try {
        if (!options.cacheRoot) throw new Error('Native object cache is unavailable.');
        runtimeReferences.set(change.id, await referenceFor(options.cacheRoot, mapId, change));
      } catch (error) {
        const issue = { code: 'NATIVE_OBJECT_UNRESOLVED', objectId: change.id, name: change.alias || change.transform,
          type: 'Native static object', sourceHash: change.sourceHash, sceneIndex: change.sceneIndex,
          transform: change.transform, sourceFile: change.sourceFile, operation: 'Static transform',
          reason: error.message, support: 'Requires exact native reference' };
        issues.push(issue); errors.push(`${issue.name}: ${issue.reason}`);
      }
    }
    const nativeContainers = new Map();
    for (const change of (pack.worldModifications || []).filter(change => change.enabled && isNativeContainer(change) && !neutralContainer(change.container))) {
      try {
        if (!options.cacheRoot) throw new Error('Native object cache is unavailable.');
        const native = await containerIdFor(options.cacheRoot, mapId, change);
        if (!native.operatable) throw new Error('The native container is not player-operable.');
        if (change.interactiveId && change.interactiveId !== native.id) throw new Error('Authored interactive ID does not match the native container.');
        if ((change.lockState === 'locked' || change.container.lockState === 'locked') &&
            !(change.requiredKeyId || change.container.requiredKeyId || native.nativeKeyId))
          throw new Error('Force Locked needs an assigned or original key; otherwise the container cannot be opened.');
        for (const item of change.container.items || []) if (item.enabled && !itemIds.has(item.sourceId))
          throw new Error(`Loot item ${item.sourceId} is not registered.`);
        nativeContainers.set(change.id, native);
      } catch (error) {
        const issue = { code: 'NATIVE_CONTAINER_UNRESOLVED', objectId: change.id, name: change.alias || change.transform,
          type: 'Native searchable container', sourceHash: change.sourceHash, sceneIndex: change.sceneIndex,
          transform: change.transform, sourceFile: change.sourceFile, operation: 'Container security and loot',
          reason: error.message, support: 'Requires exact native identity' };
        issues.push(issue); errors.push(`${issue.name}: ${issue.reason}`);
      }
    }
    for (const change of (pack.worldModifications || []).filter(change => change.enabled && !replacedNative.has(change.id) && !mutationProofs.has(change.id) && !rejectedMutations.has(change.id) && !isLockOverride(change) && !isNoOp(change) && !isStaticTransform(change) && !(isNativeContainer(change) && !neutralContainer(change.container)))) {
      const operation = [change.opening && `Force ${change.opening}`, change.lockState && `Force ${change.lockState}`,
        change.objectState && change.objectState !== 'original' && `Object ${change.objectState}`,
        ...['position', 'rotation', 'scale'].filter(key => change[key]).map(key => `Change ${key}`),
        change.colliderOverrides?.length && 'Collider edit', !neutralContainer(change.container) && 'Custom container loot'].filter(Boolean).join(', ') || 'Unrecognized world edit';
      const reason = change.interactiveId && (change.position || change.rotation || change.scale || change.objectState && change.objectState !== 'original')
        ? 'This native interactive state is combined with a static object edit. Restore the static edit; keep the door opening and lock controls.'
        : !change.interactiveId && (change.opening || change.lockState)
          ? 'The native interactive ID is missing. Select the actual door root and set its initial state again.'
          : 'This operation is available in the editor preview but has no verified in-raid deployment.';
      const issue = { code: 'WORLD_OPERATION_UNSUPPORTED', objectId: change.id, name: change.alias || change.interactiveId || change.transform,
        type: change.interactiveId ? 'Native interactive object' : 'Native scene object', interactiveId: change.interactiveId || '',
        sourceHash: change.sourceHash, sceneIndex: change.sceneIndex, transform: change.transform, sourceFile: change.sourceFile,
        operation, reason, support: 'Editor only' };
      issues.push(issue);
      errors.push(`${issue.name} (${issue.sourceFile}/${issue.transform}): ${operation}. ${reason}`);
    }
    for (const entry of (pack.addedEnvironment || []).filter(entry => entry.enabled && !replacementClones.has(entry.id))) {
      const issue = { code: 'ADDED_ENVIRONMENT_UNSUPPORTED', objectId: entry.id, name: entry.name || entry.id,
        type: entry.container ? 'Cloned loot container' : 'Added scene object', interactiveId: '', sourceHash: entry.sourceHash,
        sceneIndex: entry.sceneIndex, transform: entry.transform, sourceFile: entry.sourceFile,
        operation: 'Add object', reason: 'Added scene objects are editor previews; in-raid spawning is not implemented.', support: 'Editor only' };
      issues.push(issue); errors.push(`${issue.name}: ${issue.reason}`);
    }
    for (const change of (pack.worldModifications || []).filter(change => change.enabled && change.requiredKeyId)) {
      const custom = new Map((generations.items || []).map(item => [item.id, item]));
      const keyType = require('./keys.cjs').keyType(custom.get(change.requiredKeyId)?.cloneFrom || change.requiredKeyId, catalog.templates);
      if (!(catalog.items.has(change.requiredKeyId) || custom.has(change.requiredKeyId)) || keyType !== 'mechanical')
        errors.push(`${change.alias || change.interactiveId}: key ${change.requiredKeyId} is not a registered mechanical key.`);
    }
    if (errors.length) { console.warn(`[Raid Pack] publication rejected name=${JSON.stringify(pack.name)} id=${id} map=${mapId}: ${errors.join(' ')}`); return { ok: false, errors, issues, code: 'RUNTIME_VALIDATION_FAILED', questZoneSync }; }
    const publishedPack = { ...pack, points: publishPoints,
      ...(pack.groups ? { groups: pack.groups.filter(group => eligibleGroupIds.has(group.id)) } : {}),
      companySafeReplacements: undefined, customsContainerClones: undefined, containerClonePlan: undefined, containerRuntimeVariantId: undefined, ...(safeReplacements.length ? { companySafeReplacements: safeReplacements } : {}), ...(nativeClones.length ? { containerClonePlan: nativeClones } : {}),
      ...(verifiedVariant && (nativeClones.length || mutationProofs.size || publishedLights.length) ? { containerRuntimeVariantId: 'backport' } : {}),
      authoredLights: undefined, runtimeLights: publishedLights.length ? publishedLights : undefined,
      worldModifications: (pack.worldModifications || []).map(({nativeContainerMutation: _old, ...change}) =>
        mutationProofs.has(change.id) ? { ...change, nativeContainerMutation: mutationProofs.get(change.id) } :
          runtimeReferences.has(change.id) ? { ...change, nativeReference: runtimeReferences.get(change.id) } :
            nativeContainers.has(change.id) ? { ...change, nativeContainer: nativeContainers.get(change.id) } : change) };
    const revision = digest(JSON.stringify(publishedPack));
    const targetFolder = path.join(await publishRoot(), mapId);
    await fs.mkdir(targetFolder, { recursive: true });
    const target = path.join(targetFolder, `${id}.json`);
    const temporary = path.join(targetFolder, `${randomUUID()}.tmp`);
    const record = { schemaVersion: 1, revision, publishedAt: new Date().toISOString(), pack: publishedPack };
    const prior = await publication(id, mapId);
    const priorBytes = prior ? await fs.readFile(target, 'utf8') : null;
    try {
      await fs.writeFile(temporary, JSON.stringify(record, null, 2) + '\n', { flag: 'wx' });
      await fs.rename(temporary, target);
    } finally { await fs.rm(temporary, { force: true }).catch(() => {}); }
    // Only report success once the written file reads back as this exact, valid revision.
    const check = await publication(id, mapId);
    if (check?.revision !== revision) {
      if (priorBytes === null) await fs.rm(target, { force: true });
      else {
        const rollback = path.join(targetFolder, `${randomUUID()}.tmp`);
        try { await fs.writeFile(rollback, priorBytes, { flag: 'wx' }); await fs.rename(rollback, target); }
        finally { await fs.rm(rollback, { force: true }).catch(() => {}); }
      }
      throw new Error(`The published pack at ${target} could not be read back as revision ${revision.slice(0, 12)}; ${priorBytes === null ? 'the invalid file was removed' : 'the previous valid revision was restored'}.`);
    }
    console.info(`[Raid Pack] server copy saved name=${JSON.stringify(pack.name)} id=${id} map=${mapId} revision=${revision} path=${target}`);
    // The server cannot tell which environment a raid loads; MapVariants and the map mod decide that.
    const warnings = pack.environment && pack.environment.variantId !== 'original'
      ? [`This pack was built on ${pack.environment.displayName || pack.environment.variantId}. Its overrides apply to ${mapId} raids and only affect objects that exist in the environment loaded for that raid.`] : [];
    if (questZoneSync?.warning || questZoneSync?.restartRequired)
      warnings.push(questZoneSync.warning || questZoneSync.message || 'Quest zones are global to the map. Restart the SPT server and game for this change.');
    return { ok: true, revision, path: target, publishedAt: record.publishedAt, warnings, questZoneSync };
  }
  const packRoot = async () => typeof root === 'function' ? await root() : root;
  // Only an explicit Save Pack/publish or a switch promotes a zone to WTT.
  // Autosaves and duplicated packs remain drafts and cannot alter raid triggers.
  let zoneQueue = Promise.resolve();
  function serializeZones(operation) {
    const result = zoneQueue.then(operation);
    zoneQueue = result.catch(() => {});
    return result;
  }
  const zoneIndexPath = async () => path.join(path.dirname(await packRoot()), 'raid-quest-zones.json');
  const mapLabels = { bigmap: 'Customs', factory4_day: 'Factory (Day)', factory4_night: 'Factory (Night)',
    laboratory: 'The Lab', lighthouse: 'Lighthouse', rezervbase: 'Reserve', tarkovstreets: 'Streets of Tarkov',
    sandbox: 'Ground Zero', sandbox_high: 'Ground Zero', interchange: 'Interchange', shoreline: 'Shoreline', woods: 'Woods' };
  function zoneRows(pack) {
    return pack.points.filter(p => p.kind === 'quest-zone').map(p => ({
      id: p.id, triggerId: wttQuestZoneId(p.id), name: p.name, mapId: pack.mapId, mapName: mapLabels[pack.mapId] || pack.mapId,
      packId: pack.id, packName: pack.name, enabled: p.enabled, position: p.position, rotation: p.rotation,
      dimensions: p.dimensions, type: p.questZoneType || 'exploration',
      variantId: pack.environment?.variantId || 'original'
    }));
  }
  async function readZoneIndex() {
    try {
      const value = JSON.parse(await fs.readFile(await zoneIndexPath(), 'utf8'));
      if (value.schemaVersion !== 1 || !Array.isArray(value.zones)) throw new Error('The saved WTT Zone System index could not be read.');
      return value;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return { schemaVersion: 1, zones: [], runtime: null };
    }
  }
  async function writeZoneIndex(state) {
    const target = await zoneIndexPath();
    await fs.mkdir(path.dirname(target), { recursive: true });
    const temp = target + '.' + randomUUID() + '.tmp';
    try {
      await fs.writeFile(temp, JSON.stringify(state, null, 2) + '\n', { flag: 'wx' });
      await fs.rename(temp, target);
    } finally { await fs.rm(temp, { force: true }).catch(() => {}); }
  }
  async function updateZoneIndex(state, next) {
    if (new Set(next.map(z => z.triggerId)).size !== next.length)
      throw new Error('Two quest zones have the same trigger ID. Duplicate the pack from the workspace to regenerate copied zone IDs.');
    let runtime;
    try {
      runtime = options.syncQuestZones ? await options.syncQuestZones(next) : { available: false, warning: 'WTT zone deployment is not connected.' };
    } catch (error) { runtime = { available: false, warning: error.message }; }
    if (runtime?.message && runtime.available === false && !runtime.warning) runtime.warning = runtime.message;
    if (next.some(zone => zone.enabled && zone.variantId && zone.variantId !== 'original'))
      runtime.warning ||= 'WTT activates quest zones for the entire map. Use the same map version the zone was built on, then restart SPT and the game.';
    await writeZoneIndex({ schemaVersion: 1, zones: next, runtime });
    return runtime;
  }
  async function commitQuestZones(pack) {
    return serializeZones(async () => {
      const rows = zoneRows(pack), state = await readZoneIndex();
      const others = state.zones.filter(z => z.packId !== pack.id || z.mapId !== pack.mapId);
      if (!rows.length && others.length === state.zones.length) return null;
      return updateZoneIndex(state, [...others, ...rows]);
    });
  }
  async function refreshQuestZoneExports() {
    return serializeZones(async () => {
      const state = await readZoneIndex();
      if (!state.runtime && !state.zones.length) return null;
      return updateZoneIndex(state, state.zones);
    });
  }
  async function listQuestZones() {
    const state = await readZoneIndex();
    const runtime = state.runtime?.available && options.readQuestZoneStatus
      ? await options.readQuestZoneStatus().then(status => ({
          ...status, ...(state.zones.some(zone => zone.enabled && zone.variantId && zone.variantId !== 'original') && !status.warning
            ? { warning: 'WTT zones are global to the map. Use the same map version the zone was built on.' } : {})
        })).catch(error => ({available: false, warning: error.message}))
      : state.runtime;
    const packs = await catalogPacks();
    const zones = [];
    for (const entry of packs) {
      const loaded = await load(entry.id, entry.mapId).catch(() => null);
      if (!loaded) continue;
      for (const row of zoneRows(loaded.pack)) {
        const deployed = state.zones.find(z => z.triggerId === row.triggerId && z.mapId === row.mapId && z.packId === row.packId);
        const sameGeometry = deployed && JSON.stringify([row.position, row.rotation, row.dimensions, row.type]) ===
          JSON.stringify([deployed.position, deployed.rotation, deployed.dimensions, deployed.type]);
        zones.push({ ...row, active: !!(runtime?.available && row.enabled && deployed?.enabled && sameGeometry) });
      }
    }
    return { ok: true, zones, runtime };
  }
  async function setQuestZoneEnabled(input) {
    const { mapId, packId, id, enabled } = input || {};
    if (!validMap(mapId) || !validId(packId) || !validId(id) || typeof enabled !== 'boolean')
      throw new Error('Choose a saved quest zone and a valid enabled state.');
    return serializeZones(async () => {
      const { pack } = await load(packId, mapId);
      const point = pack.points.find(p => p.kind === 'quest-zone' && p.id === id);
      if (!point) throw new Error('This quest zone is no longer in the saved pack.');
      point.enabled = enabled;
      pack.updatedAt = new Date().toISOString();
      await save(pack);
      const row = zoneRows(pack).find(z => z.id === id);
      const state = await readZoneIndex();
      await updateZoneIndex(state, [...state.zones.filter(z => z.packId !== packId || z.mapId !== mapId || z.id !== id), row]);
      return listQuestZones();
    });
  }
  function checkName(value) {
    const name = typeof value === 'string' ? value.trim() : '';
    if (!name) throw new Error('Enter a pack name.');
    if (name.length > 100) throw new Error('Pack names can be at most 100 characters.');
    if (/[\u0000-\u001f<>:"/\\|?*]/.test(name)) throw new Error('Pack names cannot contain < > : " / \\ | ? * or control characters.');
    if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name) || /\.$/.test(name)) throw new Error('That name is reserved by Windows. Choose another name.');
    return name;
  }
  async function catalogPacks() {
    const base = await packRoot();
    const entries = [];
    for (const mapId of (await fs.readdir(base).catch(() => [])).filter(validMap)) {
      const folder = path.join(base, mapId);
      for (const file of (await fs.readdir(folder).catch(() => [])).filter(name => /^(?:[a-f0-9-]{36}|[a-f0-9]{32})\.json$/i.test(name))) {
        try {
          const full = path.join(folder, file);
          const pack = validate(JSON.parse(await fs.readFile(full, 'utf8')));
          if (pack.mapId !== mapId || file.toLowerCase() !== `${pack.id}.json`.toLowerCase()) continue;
          const stat = await fs.stat(full);
          entries.push({ id: pack.id, mapId, name: pack.name, description: pack.description || '', author: pack.author || '',
            environment: pack.environment || null, legacy: !pack.environment, gameVersion: pack.gameVersion || '',
            createdAt: pack.createdAt || '', updatedAt: pack.updatedAt || stat.mtime.toISOString(), schemaVersion: pack.schemaVersion,
            points: pack.points.length, worldModifications: (pack.worldModifications || []).length, addedEnvironment: (pack.addedEnvironment || []).length,
            published: await publication(pack.id, mapId), file: full });
        } catch { /* keep malformed files untouched */ }
      }
    }
    return entries.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  }
  // Names identify packs to people; the stable UUID identifies them to files and references.
  async function assertNameFree(name, exceptId = '') {
    const lower = name.toLowerCase();
    if ((await catalogPacks()).some(entry => entry.id !== exceptId && entry.name.trim().toLowerCase() === lower))
      throw new Error(`A pack named "${name}" already exists. Choose a different name.`);
  }
  async function create(input) {
    const name = checkName(input?.name);
    await assertNameFree(name);
    const now = new Date().toISOString();
    const pack = validate({ schemaVersion: 1, id: randomUUID(), name, mapId: input?.mapId,
      description: String(input?.description ?? '').trim(), author: String(input?.author ?? '').trim(),
      environment: input?.environment, gameVersion: String(input?.gameVersion ?? ''), createdAt: now, updatedAt: now,
      points: [], groups: [], worldModifications: [], addedEnvironment: [] });
    return { ok: true, pack };
  }
  async function rename(id, mapId, nextName) {
    const name = checkName(nextName);
    await assertNameFree(name, id);
    const { pack } = await load(id, mapId);
    await save({ ...pack, name, updatedAt: new Date().toISOString() });
    return { ok: true, name };
  }
  async function duplicate(id, mapId, requested) {
    const { pack } = await load(id, mapId);
    const taken = new Set((await catalogPacks()).map(entry => entry.name.trim().toLowerCase()));
    let name = requested ? checkName(requested) : '';
    if (name) await assertNameFree(name);
    else for (let index = 1; !name || taken.has(name.toLowerCase()); index++) name = checkName(`${pack.name.slice(0, 90)} copy${index > 1 ? ` ${index}` : ''}`);
    const now = new Date().toISOString();
    const copy = { ...structuredClone(pack), id: randomUUID(), name, createdAt: now, updatedAt: now };
    for (const point of copy.points) if (point.kind === 'quest-zone') point.id = randomUUID();
    await save(copy);
    return { ok: true, pack: copy };
  }
  async function remove(id, mapId) {
    if (!validId(id)) throw new Error('Choose a saved pack.');
    const draft = path.join(await resolveFolder(mapId), `${id}.json`);
    await fs.access(draft);
    const published = await publication(id, mapId);
    if (published) await fs.rm(published.path, { force: true });
    await fs.rm(draft);
    await forgetRecent(id);
    const questZoneSync = await serializeZones(async () => {
      const state = await readZoneIndex();
      const next = state.zones.filter(z => z.packId !== id || z.mapId !== mapId);
      return next.length === state.zones.length ? null : updateZoneIndex(state, next);
    }).catch(error => ({ available: false, warning: error.message }));
    return { ok: true, unpublished: !!published, questZoneSync };
  }
  async function readRecent() {
    if (!options.recentFile) return { packs: [], locations: [] };
    try {
      const value = JSON.parse(await fs.readFile(options.recentFile, 'utf8'));
      return { packs: Array.isArray(value.packs) ? value.packs : [], locations: Array.isArray(value.locations) ? value.locations : [] };
    } catch { return { packs: [], locations: [] }; }
  }
  async function writeRecent(value) {
    if (!options.recentFile) return;
    await fs.mkdir(path.dirname(options.recentFile), { recursive: true });
    const temporary = `${options.recentFile}.${randomUUID()}.tmp`;
    await fs.writeFile(temporary, JSON.stringify(value));
    await fs.rename(temporary, options.recentFile);
  }
  async function touchRecent(entry) {
    const value = await readRecent();
    const at = new Date().toISOString();
    if (entry?.packId && validId(entry.packId) && validMap(entry.mapId))
      value.packs = [{ packId: entry.packId, mapId: entry.mapId, at }, ...value.packs.filter(item => item.packId !== entry.packId)].slice(0, 8);
    if (validMap(entry?.mapId))
      value.locations = [{ mapId: entry.mapId, variantId: /^[a-z0-9-]{1,64}$/.test(entry.variantId || '') ? entry.variantId : 'original', at },
        ...value.locations.filter(item => !(item.mapId === entry.mapId && item.variantId === (entry.variantId || 'original')))].slice(0, 6);
    await writeRecent(value);
    return { ok: true };
  }
  async function forgetRecent(packId) {
    const value = await readRecent();
    if (!value.packs.some(item => item.packId === packId)) return;
    value.packs = value.packs.filter(item => item.packId !== packId);
    await writeRecent(value);
  }
  async function recent() {
    const value = await readRecent();
    const all = await catalogPacks().catch(() => []);
    return { ok: true,
      packs: value.packs.map(item => { const pack = all.find(entry => entry.id === item.packId && entry.mapId === item.mapId); return pack && { ...pack, openedAt: item.at }; }).filter(Boolean),
      locations: value.locations };
  }
  // The running server rebuilds raid-registry.json when a published pack changes; wait briefly for it.
  async function registryStatus(id, revision, waitMs = 4000) {
    const file = path.join(path.dirname(path.dirname(await publishRoot())), 'raid-registry.json');
    const deadline = Date.now() + waitMs;
    let last = null;
    for (;;) {
      try {
        const registry = JSON.parse(await fs.readFile(file, 'utf8'));
        last = registry;
        if ((registry.packs || []).some(entry => entry.id === id && entry.revision === revision)) return { state: 'refreshed', file, loadedAt: registry.loadedAt };
        const rejected = (registry.errors || []).find(entry => String(entry.file || '').replace(/\\/g, '/').endsWith(`${id}.json`) && Date.parse(registry.loadedAt) > Date.now() - waitMs - 2000);
        if (rejected) return { state: 'rejected', file, error: rejected.error, loadedAt: registry.loadedAt };
      } catch { /* not written yet */ }
      if (Date.now() >= deadline) return { state: 'stale', file, loadedAt: last?.loadedAt || '' };
      await new Promise(resolve => setTimeout(resolve, 400));
    }
  }
  return { list, load, save, saveAndPublish, publish, validate, publication, registryStatus, catalogPacks, create, rename, duplicate, remove, checkName, listQuestZones, setQuestZoneEnabled, refreshQuestZoneExports,
    folder: resolveFolder, touchRecent, recent };
}

module.exports = { createRaidPacks };
