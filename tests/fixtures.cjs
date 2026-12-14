const fs = require('node:fs/promises');
const path = require('node:path');

async function testDirectory(prefix) {
  const root = path.resolve(__dirname, '..', '.test-output');
  await fs.mkdir(root, { recursive: true });
  return fs.mkdtemp(path.join(root, `${prefix}-`));
}

async function createInstallation(directory, version = '4.1.6-RELEASE+test', nested = false) {
  const serverPath = nested ? path.join(directory, 'SPT_Runtime') : directory;
  await fs.mkdir(path.join(serverPath, 'SPT_Data', 'database'), { recursive: true });
  await fs.mkdir(path.join(serverPath, 'SPT_Data', 'configs'), { recursive: true });
  await fs.mkdir(path.join(serverPath, 'user', 'mods'), { recursive: true });
  await fs.writeFile(path.join(serverPath, 'SPT.Server.exe'), 'test fixture, not executable');
  await fs.writeFile(path.join(serverPath, 'SPT_Data', 'configs', 'core.json'), '{}');
  await fs.writeFile(path.join(serverPath, 'SPT.Server.deps.json'), JSON.stringify({
    libraries: { [`SPT.Server/${version}`]: { type: 'project' } }
  }));
  return serverPath;
}

module.exports = { testDirectory, createInstallation };
