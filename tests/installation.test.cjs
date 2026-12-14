const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { inspectInstallation, isSupportedVersion, parseVersion } = require('../electron/services/installation.cjs');
const { createInstallation, testDirectory } = require('./fixtures.cjs');

test('minimum version comparison handles releases, patches, and newer major versions', () => {
  for (const version of ['4.1.0', '4.1.6-RELEASE+731d7a2.20260918', '4.2.0', '4.10.0', '5.0.0']) {
    assert.equal(isSupportedVersion(version), true, version);
  }
  for (const version of ['3.11.0', '4.0.99', '0.0.0', '4.1', '4.1.x', 'SPT 4.1.6', '', null]) {
    assert.equal(isSupportedVersion(version), false, String(version));
  }
  assert.deepEqual(parseVersion('4.1.6-RELEASE+test'), [4, 1, 6]);
});

test('rejects missing, relative, non-string, and empty paths', async () => {
  for (const input of [null, {}, '', '  ', 'relative/folder']) {
    assert.equal((await inspectInstallation(input)).valid, false);
  }
  assert.equal((await inspectInstallation(path.join(await testDirectory('missing'), 'absent'))).code, 'missing');
});

test('accepts a flat server and returns the actual mod destination', async () => {
  const directory = await testDirectory('flat');
  await createInstallation(directory);
  const result = await inspectInstallation(directory);
  assert.equal(result.valid, true);
  assert.equal(result.displayVersion, '4.1.6');
  assert.equal(result.serverPath, directory);
  assert.equal(result.modsPath, path.join(directory, 'user', 'mods'));
});

test('accepts the install root and its nested SPT_Runtime directly', async () => {
  const root = await testDirectory('nested');
  const server = await createInstallation(root, '4.1.6-RELEASE', true);
  for (const selected of [root, server]) {
    const result = await inspectInstallation(selected);
    assert.equal(result.valid, true);
    assert.equal(result.rootPath, root);
    assert.equal(result.serverPath, server);
    assert.equal(result.selectedPath, selected);
  }
  assert.equal((await inspectInstallation(`"${root}"`)).valid, true);
});

test('reads versions from .NET targets when no libraries section exists, including BOM', async () => {
  const root = await testDirectory('targets');
  await createInstallation(root);
  await fs.writeFile(path.join(root, 'SPT.Server.deps.json'), '\uFEFF' + JSON.stringify({
    targets: { 'net10.0/win-x64': { 'SPT.Server/4.2.0-RELEASE': {} } }
  }));
  assert.equal((await inspectInstallation(root)).displayVersion, '4.2.0');
});

test('rejects a genuine older server even when its folder says 4.1', async () => {
  const root = path.join(await testDirectory('older'), 'SPT 4.1.X');
  await createInstallation(root, '4.0.12-RELEASE');
  const result = await inspectInstallation(root);
  assert.equal(result.code, 'unsupported');
  assert.equal(result.valid, false);
});

test('rejects an unverified version and unrelated dependencies', async () => {
  const root = await testDirectory('unknown');
  await createInstallation(root);
  for (const contents of ['not json', '{}', JSON.stringify({ libraries: { 'Some.Other.Server/4.1.6': {} } })]) {
    await fs.writeFile(path.join(root, 'SPT.Server.deps.json'), contents);
    assert.equal((await inspectInstallation(root)).code, 'unknown-version');
  }
  await fs.unlink(path.join(root, 'SPT.Server.deps.json'));
  assert.equal((await inspectInstallation(root)).code, 'unknown-version');
});

test('rejects an incomplete install and a folder without an SPT server', async () => {
  const root = await testDirectory('incomplete');
  assert.equal((await inspectInstallation(root)).code, 'not-spt');
  await createInstallation(root);
  await fs.unlink(path.join(root, 'SPT_Data', 'configs', 'core.json'));
  assert.equal((await inspectInstallation(root)).code, 'incomplete');
});

test('checks are read-only and do not create files in an installation', async () => {
  const root = await testDirectory('readonly');
  await createInstallation(root);
  const before = await fs.readdir(root, { recursive: true });
  await inspectInstallation(root);
  assert.deepEqual(await fs.readdir(root, { recursive: true }), before);
});
