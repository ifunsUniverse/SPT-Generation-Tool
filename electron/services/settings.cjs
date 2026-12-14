const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { inspectInstallation } = require('./installation.cjs');

function createSettingsStore(directory) {
  const settingsPath = path.join(directory, 'settings.json');

  async function load() {
    try {
      const settings = JSON.parse(await fs.readFile(settingsPath, 'utf8'));
      if (settings.schemaVersion !== 1 || typeof settings.directory !== 'string') {
        throw new Error('Invalid settings');
      }
      return { directory: settings.directory, savedAt: settings.savedAt ?? null, warning: null };
    } catch (error) {
      return {
        directory: null,
        savedAt: null,
        warning: error.code === 'ENOENT' ? null : 'Your saved setup could not be read. Please choose your SPT directory again.'
      };
    }
  }

  async function save(directory) {
    // Revalidate on save: an earlier successful check may now be stale.
    const installation = await inspectInstallation(directory);
    if (!installation.valid) return { ok: false, ...installation };
    const savedAt = new Date().toISOString();
    const settings = { schemaVersion: 1, directory: installation.selectedPath, savedAt };
    const temporaryPath = `${settingsPath}.${randomUUID()}.tmp`;
    try {
      await fs.mkdir(path.dirname(settingsPath), { recursive: true });
      await fs.writeFile(temporaryPath, `${JSON.stringify(settings, null, 2)}\n`, { flag: 'wx' });
      await fs.rename(temporaryPath, settingsPath);
      return { ok: true, installation, savedAt };
    } finally {
      await fs.rm(temporaryPath, { force: true }).catch(() => {});
    }
  }

  return { load, save, settingsPath };
}

module.exports = { createSettingsStore };
