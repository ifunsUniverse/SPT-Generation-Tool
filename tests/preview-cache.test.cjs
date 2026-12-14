const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createPreviewCache } = require('../electron/services/preview-cache.cjs');
const { createModelPreview } = require('../electron/services/model-preview.cjs');
const { contentFixture, write } = require('./content-fixtures.cjs');
const { testDirectory } = require('./fixtures.cjs');
const model = { version: 6, meshes: [], textures: {}, warnings: [], source: 'test' };
const entry = name => ({ key: createHash('sha256').update(name).digest('hex'), request: { name } });
async function until(condition) { const deadline = Date.now() + 5000; while (!condition()) { if (Date.now() > deadline) throw new Error('Preview queue did not settle'); await new Promise(r => setTimeout(r, 5)); } }

test('preview data survives a new process cache and recent models are served from RAM', async () => {
  const root = await testDirectory('preview-cache'); let decodes = 0;
  const decode = async (_request, file) => { decodes++; await write(file, model); };
  const first = createPreviewCache(root, decode);
  assert.equal((await first.get(entry('scav'))).cacheSource, 'generated');
  assert.equal((await first.get(entry('scav'))).cacheSource, 'memory');
  first.dispose();
  const second = createPreviewCache(root, decode);
  assert.equal((await second.get(entry('scav'))).cacheSource, 'disk');
  assert.equal(decodes, 1, 'A relaunch must not decode unchanged game assets');
  assert.equal((await second.get(entry('changed-source'))).cacheSource, 'generated');
  assert.equal(decodes, 2); second.dispose();
});

test('foreground selection shares an existing decode and has a reserved worker', async () => {
  const root = await testDirectory('preview-priority'), started = [], gates = new Map();
  const cache = createPreviewCache(root, async (request, file) => {
    started.push(request.name); await new Promise(resolve => gates.set(request.name, resolve)); await write(file, model);
  });
  const jobs = Array.from({ length: 7 }, (_, i) => cache.get(entry(`background-${i}`), true));
  await until(() => started.length === 5);
  assert.equal(cache.status().activeBackground, 5);
  const shared = cache.get(entry('background-0'));
  const foreground = cache.get(entry('selected'));
  await until(() => started.includes('selected'));
  assert.equal(cache.status().active, 6);
  assert.equal(started.filter(n => n === 'background-0').length, 1, 'Selecting a preloading model cannot start a duplicate decode');
  gates.get('selected')(); await foreground;
  while (cache.status().active || cache.status().queued) { for (const resolve of gates.values()) resolve(); await new Promise(r => setTimeout(r, 5)); }
  await Promise.all([...jobs, shared]); cache.dispose();
});

test('invalid cache files regenerate, and the RAM limit evicts to disk without redecoding', async () => {
  const root = await testDirectory('preview-repair'); let decodes = 0;
  await fs.writeFile(path.join(root, `${entry('corrupt').key}.json`), '{broken');
  const cache = createPreviewCache(root, async (_request, file) => { decodes++; await write(file, model); }, { memoryLimit: 2 });
  await cache.get(entry('corrupt')); await cache.get(entry('second')); await cache.get(entry('third'));
  assert.equal(cache.status().memoryModels, 2);
  assert.equal((await cache.get(entry('corrupt'))).cacheSource, 'disk');
  assert.equal(decodes, 3); cache.dispose();
});

test('closing the preview service aborts readers and clears queued work', async () => {
  const root = await testDirectory('preview-close'); let aborted = false;
  const cache = createPreviewCache(root, async (_request, _file, signal) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => { aborted = true; reject(new Error('stopped')); }, { once: true });
  }));
  const job = cache.get(entry('selected')); const result = assert.rejects(job, /stopped/);
  await until(() => cache.status().active === 1); await new Promise(r => setTimeout(r, 15)); cache.dispose(); await result;
  assert.equal(aborted, true);
});

test('background preparation advances through batches of five roles', async () => {
  const fixture = await contentFixture(), appearance = {};
  const windows = path.join(fixture.installation, 'EscapeFromTarkov_Data', 'StreamingAssets', 'Windows');
  await write(path.join(windows, 'Windows.json'), {});
  for (const role of ['assault', ...Array.from({ length: 11 }, (_, i) => `bot${i}`)]) {
    const pool = {};
    for (const part of ['body', 'feet', 'head']) {
      const id = `${role}-${part}`, bundle = `assets/${id}.bundle`; pool[part] = { [id]: 1 };
      appearance[id] = { _props: { Prefab: { path: bundle } } }; await write(path.join(windows, bundle), {});
    }
    await write(path.join(fixture.db, 'bots', 'types', `${role}.json`), { appearance: pool });
  }
  await write(path.join(fixture.db, 'templates', 'customization.json'), appearance);
  const batches = new Set();
  const service = createModelPreview(fixture.settings, path.join(fixture.root, 'previews'), 'not-used', {
    decode: async (_request, file) => { await write(file, model); },
    onProgress: status => { assert.ok(status.batchRoles.length <= 5); if (status.batchRoles.length) batches.add(status.batchRoles.join(',')); }
  });
  await service.start(); await until(() => !service.status().preloading);
  assert.equal(service.status().total, 12); assert.equal(service.status().completed, 12);
  assert.equal(service.status().failed, 0); assert.equal(batches.size, 3);
  assert.equal(service.status().memoryModels, 5);
  await assert.rejects(service.prioritize(Array(6).fill('assault')), /up to five/); service.dispose();
});

test('preview cache accepts the holster-aware asset format after decode and relaunch',async()=>{
 const root=await testDirectory('preview-holster-cache');let decoded=0;const decode=async(_request,file)=>{decoded++;await write(file,{...model,version:7,holster:{anchor:'pistol',position:[0,0,0],rotation:[0,0,0,1]}});};
 const first=createPreviewCache(root,decode);assert.equal((await first.get(entry('holster-format'))).model.version,7);first.dispose();const second=createPreviewCache(root,decode);assert.equal((await second.get(entry('holster-format'))).cacheSource,'disk');assert.equal(decoded,1);second.dispose();
});
