const fs = require('node:fs/promises');
const path = require('node:path');

// Five background models per batch, with a separate slot for the selected NPC.
function createPreviewCache(cacheRoot, decode, options = {}) {
  const memoryLimit = options.memoryLimit ?? 5, memoryBytes = options.memoryBytes ?? 256 * 1024 ** 2;
  const diskLimit = options.diskLimit ?? 2 * 1024 ** 3;
  const memory = new Map(), jobs = new Map();
  const counters = { memoryHits: 0, diskHits: 0, decoded: 0 };
  let pinned, active = 0, activeBackground = 0, disposed = false, trimming = Promise.resolve();
  const changed = () => options.onChange?.();
  function remember(key, model, bytes) {
    memory.delete(key); memory.set(key, { model, bytes });
    let total = [...memory.values()].reduce((sum, value) => sum + value.bytes, 0);
    for (const [candidate, value] of memory) {
      if (memory.size <= memoryLimit && total <= memoryBytes) break;
      if (candidate === pinned) continue;
      memory.delete(candidate); total -= value.bytes;
    }
  }
  async function read(file) {
    const bytes = await fs.readFile(file), model = JSON.parse(bytes.toString('utf8'));
    if (![6,7].includes(model.version) || !Array.isArray(model.meshes) || !model.textures) throw new SyntaxError('Invalid preview cache');
    return { model, bytes: bytes.length };
  }
  async function trim(keep) {
    const entries = await Promise.all((await fs.readdir(cacheRoot)).filter(name => /^[a-f0-9]{64}\.json$/.test(name)).map(async name => ({ name, stat: await fs.stat(path.join(cacheRoot, name)).catch(() => null) })));
    const files = entries.filter(e => e.stat); let total = files.reduce((sum, e) => sum + e.stat.size, 0), count = files.length;
    for (const file of files.sort((a, b) => a.stat.mtimeMs - b.stat.mtimeMs)) {
      if (count <= 128 && total <= diskLimit) break;
      const key = file.name.slice(0, -5);
      if (file.name === keep || key === pinned || jobs.has(key)) continue;
      await fs.rm(path.join(cacheRoot, file.name), { force: true }); total -= file.stat.size; count--;
    }
  }
  async function run(job) {
    await fs.mkdir(cacheRoot, { recursive: true });
    if (disposed || job.controller.signal.aborted) throw new Error('Preview cache closed.');
    const target = path.join(cacheRoot, `${job.key}.json`);
    let value, cacheSource = 'disk';
    try { value = await read(target); counters.diskHits++; await fs.utimes(target, new Date(), new Date()); }
    catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
      if (disposed || job.controller.signal.aborted) throw new Error('Preview cache closed.');
      await decode(job.request, target, job.controller.signal, job.background);
      if (disposed) throw new Error('Preview cache closed.');
      value = await read(target); counters.decoded++; cacheSource = 'generated';
      trimming = trimming.catch(() => {}).then(() => trim(path.basename(target)));
      await trimming;
    }
    if (disposed) throw new Error('Preview cache closed.');
    remember(job.key, value.model, value.bytes);
    return { model: value.model, cacheSource, cacheKey: job.key };
  }
  function pump() {
    if (disposed) return;
    while (active < 6) {
      const job = [...jobs.values()].filter(j => !j.running && (!j.background || activeBackground < 5)).sort((a, b) => Number(a.background) - Number(b.background))[0];
      if (!job) break;
      job.running = true; active++; const background = job.background; if (background) activeBackground++;
      run(job).then(job.resolve, job.reject).finally(() => { active--; if (background) activeBackground--; jobs.delete(job.key); changed(); pump(); });
    }
    changed();
  }
  function get(entry, background = false) {
    if (disposed) return Promise.reject(new Error('Preview cache closed.'));
    const hot = memory.get(entry.key);
    if (hot) { counters.memoryHits++; memory.delete(entry.key); memory.set(entry.key, hot); return Promise.resolve({ model: hot.model, cacheSource: 'memory', cacheKey: entry.key }); }
    const existing = jobs.get(entry.key);
    if (existing) { if (!background && !existing.running) { existing.background = false; pump(); } return existing.promise; }
    const job = { ...entry, background, running: false, controller: new AbortController() };
    job.promise = new Promise((resolve, reject) => { job.resolve = resolve; job.reject = reject; }); jobs.set(job.key, job); pump(); return job.promise;
  }
  return {
    get, pin: key => { pinned = key; for (const job of jobs.values()) if (!job.running && job.key !== key) job.background = true; },
    status: () => ({ ...counters, memoryModels: memory.size, active, activeBackground, queued: [...jobs.values()].filter(j => !j.running).length }),
    dispose() { disposed = true; for (const job of jobs.values()) { job.controller.abort(); if (!job.running) job.reject(new Error('Preview cache closed.')); } jobs.clear(); memory.clear(); }
  };
}
module.exports = { createPreviewCache };
