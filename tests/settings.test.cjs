const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createSettingsStore } = require('../electron/services/settings.cjs');
const { createInstallation, testDirectory } = require('./fixtures.cjs');

test('first run has no saved connection or warning', async () => {
  const store = createSettingsStore(await testDirectory('settings-new'));
  assert.deepEqual(await store.load(), { directory: null, savedAt: null, warning: null });
});

test('saved setup persists across store instances and changes are replaced atomically', async () => {
  const root = await testDirectory('settings-save');
  const directory = path.join(root, 'SPT one');
  const second = path.join(root, 'SPT two');
  await createInstallation(directory, '4.1.6');
  await createInstallation(second, '4.2.0', true);
  const userData = path.join(root, 'user-data');
  const store = createSettingsStore(userData);
  assert.equal((await store.save(directory)).ok, true);
  assert.equal((await createSettingsStore(userData).load()).directory, directory);
  const changed = await store.save(second);
  assert.equal(changed.ok, true);
  assert.equal((await createSettingsStore(userData).load()).directory, second);
  assert.deepEqual(await fs.readdir(userData), ['settings.json']);
});

test('invalid or stale installations cannot replace a saved setup', async () => {
  const root = await testDirectory('settings-invalid');
  const valid = path.join(root, 'valid');
  const stale = path.join(root, 'stale');
  await createInstallation(valid);
  await createInstallation(stale);
  const store = createSettingsStore(path.join(root, 'user-data'));
  await store.save(valid);
  await fs.unlink(path.join(stale, 'SPT.Server.exe'));
  assert.equal((await store.save(stale)).ok, false);
  assert.equal((await store.load()).directory, valid);
  assert.equal((await store.save(null)).ok, false);
  assert.equal((await store.load()).directory, valid);
});

test('corrupt and unsupported settings schemas recover with a readable warning', async () => {
  const root = await testDirectory('settings-corrupt');
  const store = createSettingsStore(root);
  for (const contents of ['bad json', '{}', '{"schemaVersion":2,"directory":"a"}']) {
    await fs.writeFile(store.settingsPath, contents);
    const settings = await store.load();
    assert.equal(settings.directory, null);
    assert.match(settings.warning, /choose your SPT directory again/i);
  }
});

test('failed disk writes surface an error instead of reporting success', async () => {
  const root = await testDirectory('settings-io');
  const directory = path.join(root, 'server');
  await createInstallation(directory);
  const blocked = path.join(root, 'not-a-directory');
  await fs.writeFile(blocked, 'test');
  const store = createSettingsStore(path.join(blocked, 'settings'));
  await assert.rejects(store.save(directory));
});
