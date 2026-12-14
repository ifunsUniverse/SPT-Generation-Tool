const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { randomUUID } = require('node:crypto');
const { createSettingsStore } = require('../electron/services/settings.cjs');
const { createModelPreview } = require('../electron/services/model-preview.cjs');
async function run() {
  const root = path.resolve('.test-output', `cache-speed-${randomUUID()}`);
  const settings = createSettingsStore(root); await settings.save('E:\\SPT 4.1.X');
  const helper = path.resolve('model-reader-dist/model-reader/model-reader.exe');
  const cacheRoot = path.join(root, 'cache'); let service = createModelPreview(settings, cacheRoot, helper);
  const timings = [];
  async function measure(label) {
    const begin = performance.now(), result = await service.load('bosskilla');
    timings.push({ label, source: result.cacheSource, milliseconds: Math.round((performance.now() - begin) * 10) / 10 });
    return result;
  }
  try {
    assert.equal((await measure('first decode')).cacheSource, 'generated');
    assert.equal((await measure('same session')).cacheSource, 'memory');
    service.dispose(); service = createModelPreview(settings, cacheRoot, helper);
    assert.equal((await measure('new session')).cacheSource, 'disk');
    await service.start();
    assert.equal(service.status().batchSize, 5);
    const wanted = process.argv.includes('--all') ? service.status().total : 5;
    const deadline = Date.now() + 240000; let lastBatch = 0;
    while (service.status().completed < wanted && service.status().preloading && Date.now() < deadline) {
      const current = service.status(); if (current.batchNumber !== lastBatch) { lastBatch = current.batchNumber; console.log(`Batch ${lastBatch}: ${current.batchRoles.length} previews, ${current.completed}/${current.total} saved`); }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(service.status().completed >= wanted, 'Requested background batches must complete');
    assert.equal(service.status().failed, 0); assert.ok(service.status().memoryModels <= 5);
    await fs.writeFile(path.join(root, 'timings.json'), JSON.stringify({ timings, background: service.status() }, null, 2));
    console.log(JSON.stringify({ timings, backgroundCompleted: service.status().completed, batchSize: 5, memoryModels: service.status().memoryModels }));
    console.log(`PASS: native decoding, RAM reuse, persistent disk reuse, and actual five-model background preparation. Results: ${root}`);
  } finally { service.dispose(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
