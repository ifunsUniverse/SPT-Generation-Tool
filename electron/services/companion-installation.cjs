const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { parseVersion } = require('./installation.cjs');

const MOD_FOLDER = 'SPT-Generation';
const SERVER_GUID = 'com.sptgeneration.server';
const CLIENT_GUID = 'com.sptgeneration.client';
const manifestName = 'loader-manifest.json';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const json = bytes => JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
const supportsCompanion = value => {
  const v = parseVersion(value);
  return !!v && v[0] === 4 && v[1] === 1 && v[2] >= 6;
};

function blocked(message) { return Object.assign(new Error(message), { code: 'COMPANION_BLOCKED' }); }
async function optionalStat(file) {
  try { return await fs.lstat(file); } catch (e) { if (e.code !== 'ENOENT') throw e; return null; }
}
async function fileBytes(file) {
  const s = await optionalStat(file);
  if (!s) return null;
  if (!s.isFile() || s.isSymbolicLink()) throw blocked('A companion file is not a regular file. Check the selected SPT folder.');
  return fs.readFile(file).catch(e => { if (e.code === 'ENOENT') return null; throw e; });
}
async function regularFolder(boundary, folder) {
  let current = boundary;
  for (const segment of path.relative(boundary, folder).split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    const s = await optionalStat(current);
    if (!s) return false;
    if (!s.isDirectory() || s.isSymbolicLink()) throw blocked('A companion folder is linked or is not a regular folder. Check the selected SPT folder.');
  }
  return true;
}
async function classify(boundary, folder, dll, guid, expected, configCheck, channelCheck) {
  try {
    if (!await regularFolder(boundary, folder)) return { state: 'missing' };
    const manifest = await fileBytes(path.join(folder, manifestName));
    if (!manifest) return (await fs.readdir(folder)).length
      ? { state: 'blocked', message: 'Files exist in ' + folder + ' without the companion ownership manifest. Nothing will be overwritten.' }
      : { state: 'missing' };
    let marker;
    try { marker = json(manifest); } catch { return { state: 'blocked', message: 'The companion ownership manifest is unreadable. Nothing will be overwritten.' }; }
    if (marker?.modGuid !== guid) return { state: 'blocked', message: 'The companion folder belongs to a different mod. Nothing will be overwritten.' };
    const version = marker.version ?? null;
    const bytes = await fileBytes(path.join(folder, dll));
    if (!bytes) return { state: 'repair', version };
    const actual = digest(bytes);
    if (actual !== marker.sha256) return { state: 'repair', version };
    if (actual !== expected || !channelCheck(marker)) return { state: 'update', version };
    if (configCheck && !await configCheck()) return { state: 'repair', version };
    return { state: 'ready', version };
  } catch (e) { return { state: 'blocked', message: e.message }; }
}

async function readBundledCompanion(folder) {
  const manifest = json(await fs.readFile(path.join(folder, manifestName)));
  const dll = await fs.readFile(path.join(folder, 'SPT.Generation.dll'));
  if (manifest.modGuid !== SERVER_GUID || digest(dll) !== manifest.sha256) throw Error('The bundled server companion is damaged.');
  if (manifest.client && digest(await fs.readFile(path.join(folder, 'SPT.Generation.Client.dll'))) !== manifest.client.sha256) {
    throw Error('The bundled client companion is damaged.');
  }
  return { manifest, dll };
}

async function scanCompanion(installation, bundlePath) {
  const { serverPath, modsPath, rootPath, displayVersion } = installation;
  const modPath = path.join(modsPath, MOD_FOLDER);
  const clientPath = path.join(rootPath, 'BepInEx', 'plugins', MOD_FOLDER);
  const base = { modPath, clientPath, serverPath, installed: false, clientInstalled: false, updateRequired: false, canInstall: false };
  if (!supportsCompanion(displayVersion)) return { ...base, companionState: 'unsupported', message: 'The bundled companion supports SPT 4.1.6 through 4.1.x only.' };
  let manifest;
  try { ({ manifest } = await readBundledCompanion(bundlePath)); }
  catch { return { ...base, companionState: 'bundle-unavailable', message: 'The companion files in this copy of the app are missing or damaged. Download a fresh copy of Generator.' }; }
  if (manifest.testedSptVersion && displayVersion !== manifest.testedSptVersion) {
    return { ...base, companionState: 'unsupported', message: 'This release contains companions for SPT ' + manifest.testedSptVersion + ' only.' };
  }
  const expectedStory = manifest.storyEncountersEnabled !== false;
  const server = await classify(serverPath, modPath, 'SPT.Generation.dll', SERVER_GUID, manifest.sha256, null, marker => (marker.storyEncountersEnabled !== false) === expectedStory);
  let clientAvailable = false, client = { state: 'not-needed' };
  if (manifest.client) {
    try {
      clientAvailable = !!(await optionalStat(path.join(rootPath, 'BepInEx', 'core', 'BepInEx.dll')))?.isFile();
      client = clientAvailable
        ? await classify(rootPath, clientPath, 'SPT.Generation.Client.dll', CLIENT_GUID, manifest.client.sha256, async () => {
            const configBytes = await fileBytes(path.join(clientPath, 'client-settings.json'));
            if (!configBytes) return false;
            let cfg;
            try { cfg = json(configBytes); } catch { return false; }
            return cfg?.runtimeFile === path.join(modPath, 'behavior-runtime.json') && (cfg.storyEncountersEnabled !== false) === expectedStory;
          }, () => true)
        : { state: 'unavailable' };
    } catch (e) { client = { state: 'blocked', message: e.message }; }
  }
  const states = [server.state, client.state];
  const companionState = ['blocked', 'update', 'repair', 'missing', 'unavailable'].find(s => states.includes(s)) ?? 'ready';
  return {
    ...base, installed: server.state === 'ready', updateRequired: server.state === 'update',
    clientRequired: !!manifest.client, clientAvailable, clientInstalled: client.state === 'ready',
    serverState: server.state, clientState: client.state, version: server.version ?? null,
    bundledVersion: manifest.version, companionState,
    canInstall: !states.includes('blocked') && states.some(s => ['missing','repair','update'].includes(s)),
    message: server.message || client.message || null
  };
}

module.exports = { MOD_FOLDER, supportsCompanion, readBundledCompanion, scanCompanion };
