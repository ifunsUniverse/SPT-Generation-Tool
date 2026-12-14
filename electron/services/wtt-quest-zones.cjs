const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const COMPANION = 'SPT-Generation';
const RELATIVE_FOLDER = ['db', 'CustomQuestZones', COMPANION];
const FILENAME = 'zones.json';
const STATUS_FILE = 'wtt-quest-zones-status.json';
const UUID = /^(?:[a-f0-9]{32}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/i;

function wttQuestZoneId(id) {
  if (typeof id !== 'string' || !UUID.test(id)) throw new Error('Invalid quest zone identifier.');
  return 'sptgen_' + id.toLowerCase().replaceAll('-', '');
}

function vector(data, positive = false) {
  if (!Array.isArray(data) || data.length !== 3 || data.some(value =>
    !Number.isFinite(value) || Math.abs(value) >= 10000 || (positive && (value <= 0 || value > 1000))))
    throw new Error('Invalid quest zone position, rotation, or size.');
  return data;
}

function quaternion(euler) {
  const [x, y, z] = vector(euler).map(deg => (deg % 360) * Math.PI / 360);
  const sx = Math.sin(x), sy = Math.sin(y), sz = Math.sin(z);
  const cx = Math.cos(x), cy = Math.cos(y), cz = Math.cos(z);
  // Unity Quaternion.Euler applies Z, then X, then Y. q = qy * qx * qz.
  return [
    cy * sx * cz + sy * cx * sz,
    sy * cx * cz - cy * sx * sz,
    cy * cx * sz - sy * sx * cz,
    cy * cx * cz + sy * sx * sz
  ];
}

function transform([x, y, z, w = 0]) {
  const format = number => String(Number(number.toFixed(8)));
  return { X: format(x), Y: format(y), Z: format(z), W: format(w) };
}

function wttQuestZoneRecords(zones) {
  if (!Array.isArray(zones)) throw new Error('Quest zone list must be an array.');
  const identifiers = new Set();
  return zones.filter(zone => zone?.enabled === true).map(zone => {
    const ZoneId = wttQuestZoneId(zone.id);
    if (identifiers.has(ZoneId)) throw new Error('Quest zones must use unique identifiers.');
    identifiers.add(ZoneId);
    if (typeof zone.mapId !== 'string' || !/^[a-z0-9_]{2,40}$/.test(zone.mapId) || typeof zone.name !== 'string' ||
        !zone.name.trim() || zone.name.length > 100 || (zone.type ?? 'exploration') !== 'exploration')
      throw new Error('A quest zone has an invalid name, map, or trigger type.');
    return {
      ZoneId, ZoneName: zone.name.trim(), ZoneLocation: zone.mapId, ZoneType: 'visit', FlareType: '',
      Position: transform(vector(zone.position)), Rotation: transform(quaternion(zone.rotation)),
      Scale: transform(vector(zone.dimensions, true))
    };
  }).sort((a, b) => a.ZoneId.localeCompare(b.ZoneId));
}

async function isRegular(file) {
  try { return (await fs.lstat(file)).isFile(); }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

async function safeChildDirectory(parent, segments, create) {
  let current = parent;
  for (const segment of segments) {
    current = path.join(current, segment);
    let state;
    try { state = await fs.lstat(current); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      if (!create) return null;
      try { await fs.mkdir(current); }
      catch (mkdirError) { if (mkdirError.code !== 'EEXIST') throw mkdirError; }
      state = await fs.lstat(current);
    }
    if (!state.isDirectory() || state.isSymbolicLink()) throw new Error('Quest zones require regular folders inside the SPT companion install.');
  }
  return current;
}

function validInstall(installation) {
  return installation?.valid && path.isAbsolute(installation.serverPath ?? '') &&
    path.relative(installation.serverPath, installation.modsPath ?? '') === path.join('user', 'mods');
}

async function deploymentStatus(root, available, bytes, count) {
  const result = { ok: true, available, restartRequired: false, count };
  if (!available) {
    return { ...result, ...(count ? { warning: 'WTT ServerCommonLib and ClientCommonLib are required for in-raid quest zones. Your zones are saved.' } : {}) };
  }
  const hash = createHash('sha256').update(bytes).digest('hex');
  let status;
  try {
    const statusFile = path.join(root, STATUS_FILE);
    if (await isRegular(statusFile)) status = JSON.parse(await fs.readFile(statusFile, 'utf8'));
  } catch { /* A server which has not restarted will have no acknowledgement yet. */ }
  result.restartRequired = status?.sha256 !== hash || status?.registered !== true;
  if (status?.sha256 === hash && status?.registered !== true) {
    result.warning = 'The SPT server did not register the WTT zone list. Update the SPT Generation companions and check the server log.';
  }
  return result;
}

async function commonLibAvailable(installation) {
  const [server, client] = await Promise.all([
    isRegular(path.join(installation.modsPath, 'WTT-ServerCommonLib', 'WTT-ServerCommonLib.dll')),
    isRegular(path.join(installation.rootPath || installation.serverPath, 'BepInEx', 'plugins', 'WTT-ClientCommonLib', 'WTT-ClientCommonLib.dll'))
  ]);
  return server && client;
}

async function wttQuestZoneStatus(installation) {
  const empty = { ok: true, available: false, restartRequired: false, count: 0 };
  if (!validInstall(installation)) return empty;
  const root = await safeChildDirectory(installation.serverPath, ['user', 'mods', COMPANION], false);
  if (!root) return empty;
  const dir = await safeChildDirectory(root, RELATIVE_FOLDER, false);
  if (!dir || !(await isRegular(path.join(dir, FILENAME)))) return empty;
  const bytes = await fs.readFile(path.join(dir, FILENAME));
  const records = JSON.parse(bytes);
  if (!Array.isArray(records)) throw new Error('The generated WTT quest zone list is invalid.');
  const count = records.length;
  return deploymentStatus(root, await commonLibAvailable(installation), bytes, count);
}

async function syncWttQuestZones(installation, zones) {
  const records = wttQuestZoneRecords(zones);
  const count = records.length;
  if (!validInstall(installation)) {
    return { ok: true, available: false, restartRequired: false, count, ...(count ? { warning: 'Connect an SPT installation to deploy quest zones.' } : {}) };
  }
  const root = await safeChildDirectory(installation.serverPath, ['user', 'mods', COMPANION], false);
  const result = { ok: true, available: false, restartRequired: false, count };
  if (!root || !(await isRegular(path.join(root, 'loader-manifest.json')))) {
    return { ...result, ...(count ? { warning: 'Install the SPT Generation companions to deploy quest zones.' } : {}) };
  }
  const marker = JSON.parse((await fs.readFile(path.join(root, 'loader-manifest.json'), 'utf8')).replace(/^\uFEFF/, ''));
  if (marker.modGuid !== 'com.sptgeneration.server') throw new Error('This SPT-Generation folder belongs to another mod.');
  const dir = await safeChildDirectory(root, RELATIVE_FOLDER, count > 0);
  if (!dir) return result;
  const file = path.join(dir, FILENAME);
  let previous = null;
  try {
    if (!(await fs.lstat(file)).isFile()) throw new Error('The generated WTT zone file must be a regular file.');
    previous = await fs.readFile(file, 'utf8');
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (!count && previous === null) return result;
  // Keep an empty owned file on deactivation so the next server boot can acknowledge removal.
  const bytes = JSON.stringify(records, null, 2) + '\n';
  if (previous !== bytes) {
    const temporary = path.join(dir, 'zones.' + randomUUID() + '.tmp');
    try { await fs.writeFile(temporary, bytes, { flag: 'wx' }); await fs.rename(temporary, file); }
    finally { await fs.rm(temporary, { force: true }).catch(() => {}); }
  }
  return deploymentStatus(root, await commonLibAvailable(installation), bytes, count);
}

module.exports = { wttQuestZoneId, wttQuestZoneRecords, syncWttQuestZones, wttQuestZoneStatus, RELATIVE_FOLDER, FILENAME, STATUS_FILE };
