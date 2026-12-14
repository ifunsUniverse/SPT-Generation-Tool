const fs = require('node:fs/promises');
const path = require('node:path');

const MINIMUM_VERSION = '4.1.0';

function parseVersion(value) {
  if (typeof value !== 'string') return null;
  const match = /^(\d+)\.(\d+)\.(\d+)(?:[-+][0-9A-Za-z.+-]+)?$/.exec(value.trim());
  return match ? match.slice(1, 4).map(Number) : null;
}

function isSupportedVersion(version) {
  const parts = parseVersion(version);
  if (!parts) return false;
  const minimum = parseVersion(MINIMUM_VERSION);
  for (let i = 0; i < 3; i++) {
    if (parts[i] !== minimum[i]) return parts[i] > minimum[i];
  }
  return true;
}

async function isDirectory(directory) {
  try { return (await fs.stat(directory)).isDirectory(); }
  catch { return false; }
}

async function isFile(file) {
  try { return (await fs.stat(file)).isFile(); }
  catch { return false; }
}

async function readServerVersion(serverPath) {
  // Read the server's actual .NET identity. The directory name is not evidence of a version.
  const deps = JSON.parse((await fs.readFile(path.join(serverPath, 'SPT.Server.deps.json'), 'utf8')).replace(/^\uFEFF/, ''));
  const identities = [
    ...Object.keys(deps.libraries ?? {}),
    ...Object.values(deps.targets ?? {}).flatMap(target => Object.keys(target))
  ];
  const identity = identities.find(key => key.startsWith('SPT.Server/'));
  const version = identity?.slice('SPT.Server/'.length);
  return parseVersion(version) ? version : null;
}

async function inspectInstallation(input) {
  if (typeof input !== 'string' || !input.trim()) {
    return { valid: false, code: 'empty', message: 'Choose your SPT installation folder to get started.' };
  }
  const directory = input.trim().replace(/^"(.*)"$/, '$1');
  if (!path.isAbsolute(directory) || directory.includes('\0')) {
    return { valid: false, code: 'path', message: 'Enter a full folder path, or use Browse to choose your SPT folder.' };
  }
  const selectedPath = path.resolve(directory);
  if (!await isDirectory(selectedPath)) {
    return { valid: false, code: 'missing', message: 'This folder could not be opened. Check the path and drive, then try again.' };
  }

  const candidates = [selectedPath, path.join(selectedPath, 'SPT_Runtime')];
  let failure = null;
  for (const serverPath of candidates) {
    if (!await isFile(path.join(serverPath, 'SPT.Server.exe'))) continue;
    const [database, config, user] = await Promise.all([
      isDirectory(path.join(serverPath, 'SPT_Data', 'database')),
      isFile(path.join(serverPath, 'SPT_Data', 'configs', 'core.json')),
      isDirectory(path.join(serverPath, 'user'))
    ]);
    if (!database || !config || !user) {
      failure = { valid: false, code: 'incomplete', message: 'The server was found, but SPT_Data or the user folder is missing. Select a complete SPT installation.' };
      continue;
    }
    let version;
    try { version = await readServerVersion(serverPath); } catch { version = null; }
    if (!version) {
      failure = { valid: false, code: 'unknown-version', message: 'The SPT version could not be verified. Check that SPT.Server.deps.json is present and valid. SPT 4.1.x or newer is required.' };
      continue;
    }
    if (!isSupportedVersion(version)) {
      failure = { valid: false, code: 'unsupported', version, message: `SPT ${version} is not supported. Choose an SPT 4.1.x or newer installation.` };
      continue;
    }
    const rootPath = path.basename(serverPath).toLowerCase() === 'spt_runtime' ? path.dirname(serverPath) : serverPath;
    return {
      valid: true,
      selectedPath,
      rootPath,
      serverPath,
      modsPath: path.join(serverPath, 'user', 'mods'),
      version,
      displayVersion: parseVersion(version).join('.'),
      message: 'Your SPT installation is ready to connect.'
    };
  }
  return failure ?? { valid: false, code: 'not-spt', message: 'No SPT server was found here. Select your main SPT folder or the SPT_Runtime folder inside it.' };
}

module.exports = { inspectInstallation, isSupportedVersion, parseVersion, MINIMUM_VERSION };
