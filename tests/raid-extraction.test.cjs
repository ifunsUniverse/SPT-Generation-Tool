const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createExtractionPool, defaultReserveGB, cachedLoadTier } = require('../electron/services/raid-extraction.cjs');

const MiB = 1048576, GiB = 1073741824;

function fakeWorkers({ crashFirst = '' } = {}) {
  const state = { running: 0, peak: 0, order: [], crashed: false };
  const spawnWorker = () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.pid = Math.floor(Math.random() * 1e6);
    const say = message => child.stdout.emit('data', JSON.stringify(message) + '\n');
    child.kill = () => setImmediate(() => child.emit('exit', 1));
    child.stdin = {
      write(line) {
        const job = JSON.parse(line);
        if (job.type === 'exit') return setImmediate(() => child.emit('exit', 0));
        state.running++; state.peak = Math.max(state.peak, state.running); state.order.push(job.id);
        setTimeout(() => {
          state.running--;
          if (job.id === crashFirst && !state.crashed) { state.crashed = true; return child.emit('exit', 3); }
          say({ type: 'done', id: job.id, ok: true, result: job.id, startRss: 100 * MiB, rss: 120 * MiB, cacheHits: 1, cacheMisses: 2 });
        }, 15);
      },
      end() {}
    };
    setImmediate(() => say({ type: 'ready', rss: 80 * MiB }));
    return child;
  };
  return { state, spawnWorker };
}
const jobs = count => Array.from({ length: count }, (_, index) => ({ id: `scene-${index}`, type: 'scene', weight: (index + 1) * MiB, payload: {} }));

test('fixed worker modes cap concurrency and dispatch the largest scenes first', async () => {
  const { state, spawnWorker } = fakeWorkers();
  const pool = createExtractionPool({ spawnWorker, mode: 'low', freeMemory: () => 64 * GiB, cpuPercent: () => 50, tickMs: 5 });
  const results = await pool.run(jobs(12));
  pool.close();
  assert.equal(results.length, 12);
  assert.ok(results.every(entry => entry.reply.ok));
  assert.equal(state.peak, 4);
  assert.equal(state.order[0], 'scene-11');
  assert.equal(pool.status().cacheMisses, 24);
});

test('the memory reserve limits concurrency but one job always keeps running', async () => {
  const { state, spawnWorker } = fakeWorkers();
  const pool = createExtractionPool({ spawnWorker, mode: 'extreme', reserveBytes: 12 * GiB, freeMemory: () => 12 * GiB + 100 * MiB, cpuPercent: () => 20, tickMs: 5 });
  const results = await pool.run(jobs(6));
  pool.close();
  assert.equal(results.length, 6);
  assert.equal(state.peak, 1);
});

test('a job whose worker crashes is retried on a new worker', async () => {
  const { spawnWorker } = fakeWorkers({ crashFirst: 'scene-2' });
  const pool = createExtractionPool({ spawnWorker, mode: 'balanced', freeMemory: () => 64 * GiB, cpuPercent: () => 50, tickMs: 5 });
  const results = await pool.run(jobs(5));
  pool.close();
  assert.equal(results.length, 5);
  assert.ok(results.find(entry => entry.job.id === 'scene-2').reply.ok);
});


test('map loading budgets honor explicit tiers and guard against memory pressure',()=>{
 assert.equal(defaultReserveGB(8*GiB),2);assert.equal(defaultReserveGB(16*GiB),4);
 assert.equal(defaultReserveGB(32*GiB),6);assert.equal(defaultReserveGB(64*GiB),10);
 assert.equal(cachedLoadTier('auto',8*GiB,5*GiB,4),'low');
 assert.equal(cachedLoadTier('auto',16*GiB,10*GiB,8),'balanced');
 assert.equal(cachedLoadTier('auto',32*GiB,14*GiB,20),'high');
 assert.equal(cachedLoadTier('extreme',32*GiB,3*GiB,20),'low');
 assert.equal(cachedLoadTier('high',32*GiB,7*GiB,20),'balanced');
 assert.equal(cachedLoadTier('balanced',64*GiB,48*GiB,24),'balanced');
 assert.equal(cachedLoadTier('compatibility',64*GiB,48*GiB,24),'low');
});
