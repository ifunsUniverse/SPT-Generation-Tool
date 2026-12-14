const os = require('node:os');

const GiB = 1073741824;
const MiB = 1048576;
const MODES = {
  compatibility: { workers: 1, label: 'Compatibility · 1 worker' },
  low: { workers: 4, label: 'Low · 4 workers' },
  balanced: { workers: 8, label: 'Balanced · 8 workers' },
  high: { workers: 12, label: 'High · 12 workers' },
  extreme: { workers: 16, label: 'Extreme · 16 workers' },
  auto: { workers: 0, label: 'Automatic' }
};

// Defaults leave room for the OS without penalizing 8- or 16-GB PCs with a fixed 12-GB reserve.
function defaultReserveGB(totalBytes) {
  const total = totalBytes / GiB;
  return total <= 12 ? 2 : total <= 20 ? 4 : total <= 40 ? 6 : 10;
}
function cachedLoadTier(mode, totalBytes, freeBytes, cores) {
  const total = totalBytes / GiB, free = freeBytes / GiB;
  if (mode === 'compatibility' || mode === 'low' || cores <= 4 || total < 12 || free < 5) return 'low';
  if (mode === 'balanced' || total < 24 || free < 9 || cores < 12) return 'balanced';
  return 'high';
}

function createCpuSampler(cpus = os.cpus) {
  let last = cpus();
  return () => {
    const now = cpus();
    let idle = 0, total = 0;
    now.forEach((cpu, index) => {
      const previous = last[index]?.times;
      if (!previous) return;
      for (const key of Object.keys(cpu.times)) total += cpu.times[key] - previous[key];
      idle += cpu.times.idle - previous.idle;
    });
    last = now;
    return total > 0 ? Math.min(100, Math.max(0, 100 * (1 - idle / total))) : 0;
  };
}

// Runs extraction jobs on several persistent worker processes. Concurrency is bounded
// by the configured mode and by a free-memory reserve; automatic mode adapts it to CPU
// load and keeps a level only when it increases completed work per second.
function createExtractionPool(options) {
  const {
    spawnWorker, mode = 'auto', reserveBytes = 12 * GiB, freeMemory = os.freemem,
    cpuPercent = createCpuSampler(), logicalCores = os.availableParallelism?.() ?? os.cpus().length,
    tickMs = 1000, recycleBytes = 1.5 * GiB, maxJobsPerWorker = 40, onStatus = () => {}, log = () => {}, now = Date.now
  } = options;
  if (!MODES[mode]) throw new Error(`Unknown extraction mode ${mode}.`);
  const automatic = mode === 'auto';
  const maxWorkers = automatic ? Math.max(1, Math.min(16, logicalCores - 4)) : MODES[mode].workers;
  let target = automatic ? Math.min(4, maxWorkers) : maxWorkers;
  let ceiling = maxWorkers;
  const workers = [];
  const queue = [];
  let batch = null;
  let nextWorker = 1;
  let closed = false;
  let workerBaseBytes = 150 * MiB, jobBaseBytes = 250 * MiB, memoryRatio = 10;
  const started = now();
  let runStarted = started, completedWeight = 0, totalWeight = 0, completedJobs = 0, failedJobs = 0, totalJobs = 0;
  let cacheHits = 0, cacheMisses = 0, note = '', noteAt = 0, memoryHold = false, lastCpu = 0;
  let peakActive = 0, peakMemory = 0, cpuTotal = 0, cpuSamples = 0;
  const cpuWindow = [];
  let lastChange = started, previousLevel = null;
  const levels = new Map();

  const say = text => { note = text; noteAt = now(); log(text); };
  const busy = () => workers.filter(worker => worker.job);
  const estimate = job => job.type === 'scene' || job.type === 'metadata'
    ? Math.max(jobBaseBytes, jobBaseBytes + memoryRatio * (job.weight || 0)) : jobBaseBytes;
  const growth = worker => Math.max(0, Math.max(worker.jobPeak, worker.rss) - worker.jobStartRss);
  const projected = () => busy().reduce((sum, worker) => sum + Math.max(0, estimate(worker.job) - growth(worker)), 0);
  const level = value => { if (!levels.has(value)) levels.set(value, { weight: 0, seconds: 0 }); return levels.get(value); };

  function canDispatch(job, extraBytes = 0) {
    const starting = workers.filter(worker => !worker.ready && !worker.retiring).length;
    // Always keep one job moving so a low-memory machine still finishes, as the sequential path did.
    if (!busy().length && !starting) return true;
    return freeMemory() - projected() - estimate(job) - extraBytes >= reserveBytes;
  }

  function spawn() {
    const child = spawnWorker();
    const worker = { id: nextWorker++, child, job: null, rss: 0, jobPeak: 0, jobStartRss: 0, jobs: 0, ready: false, retiring: false, stderr: '', pending: '' };
    workers.push(worker);
    child.stdout.on('data', bytes => {
      worker.pending += bytes;
      for (;;) {
        const index = worker.pending.indexOf('\n'); if (index < 0) break;
        const line = worker.pending.slice(0, index).trim(); worker.pending = worker.pending.slice(index + 1);
        let message; try { message = JSON.parse(line); } catch { continue; }
        handle(worker, message);
      }
    });
    child.stderr?.on('data', bytes => { worker.stderr = (worker.stderr + bytes).slice(-4000); });
    child.on('exit', code => exited(worker, code));
    child.on('error', error => { worker.stderr += String(error.message); });
    return worker;
  }

  function handle(worker, message) {
    if (Number.isFinite(message.rss) && message.rss > 0) worker.rss = message.rss;
    if (message.type === 'ready') { worker.ready = true; workerBaseBytes = Math.max(workerBaseBytes * .5, Math.min(workerBaseBytes * 2, message.rss || workerBaseBytes)); pump(); return; }
    if (worker.job && worker.rss > worker.jobPeak) worker.jobPeak = worker.rss;
    if (message.type === 'progress' && worker.job && message.id === worker.job.id) { worker.job.fraction = message.total ? message.processed / message.total : 0; return; }
    if (message.type !== 'done' || !worker.job || message.id !== worker.job.id) return;
    const job = worker.job;
    const used = Math.max(0, Math.max(worker.jobPeak, message.rss || 0) - (message.startRss || worker.jobStartRss));
    if (job.type === 'scene' || job.type === 'metadata') {
      // Learn conservatively from measured memory so later dispatch decisions stay inside the reserve.
      if ((job.weight || 0) < 2 * MiB) jobBaseBytes = Math.max(jobBaseBytes, used * 1.1);
      else if (used > estimate(job)) memoryRatio = Math.max(memoryRatio, (used - jobBaseBytes) / job.weight * 1.1);
    }
    cacheHits += message.cacheHits || 0; cacheMisses += message.cacheMisses || 0;
    worker.job = null; worker.jobs++;
    if (message.ok) completedJobs++; else failedJobs++;
    completedWeight += job.weight || 0;
    level(target).weight += job.weight || 0;
    if ((message.rss || 0) > recycleBytes || worker.jobs >= maxJobsPerWorker) retire(worker, `Worker ${worker.id} recycled after ${worker.jobs} jobs at ${Math.round((message.rss || 0) / MiB)} MB.`);
    finish(job, message);
    pump();
  }

  function retire(worker, reason) {
    if (worker.retiring) return;
    worker.retiring = true;
    if (reason) log(reason);
    try { worker.child.stdin.write(JSON.stringify({ type: 'exit' }) + '\n'); worker.child.stdin.end(); } catch { worker.child.kill(); }
  }

  function exited(worker, code) {
    workers.splice(workers.indexOf(worker), 1);
    const job = worker.job;
    if (job && !closed) {
      job.attempts = (job.attempts || 0) + 1;
      log(`Worker ${worker.id} exited (${code}) during ${job.label || job.id}. ${worker.stderr.slice(-600)}`);
      if (job.attempts < 2) queue.unshift(job);
      else { failedJobs++; completedWeight += job.weight || 0; finish(job, { ok: false, error: `Extraction worker exited (${code}). ${worker.stderr.slice(-400)}`.trim() }); }
    }
    pump();
  }

  function finish(job, reply) {
    if (!batch) return;
    batch.results.set(job.id, { job, reply });
    if (batch.results.size === batch.size) { const { resolve, results } = batch; batch = null; resolve([...results.values()]); }
  }

  function dispatch(worker, job) {
    worker.job = job; worker.jobPeak = worker.rss; worker.jobStartRss = worker.rss; job.fraction = 0;
    peakActive = Math.max(peakActive, busy().length);
    worker.child.stdin.write(JSON.stringify({ ...job.payload, id: job.id, type: job.type }) + '\n');
  }

  function pump() {
    if (closed) return;
    const wasHeld = memoryHold;
    memoryHold = false;
    for (const worker of workers.filter(entry => !entry.job && entry.ready && !entry.retiring)) {
      if (!queue.length || busy().length >= target) break;
      if (!canDispatch(queue[0])) { memoryHold = true; break; }
      dispatch(worker, queue.shift());
    }
    while (!memoryHold) {
      const starting = workers.filter(worker => !worker.ready && !worker.retiring).length;
      const live = workers.filter(worker => !worker.retiring).length;
      if (queue.length <= starting || live >= target) break;
      // Workers still starting will each take a queued job; reserve that memory too.
      const reserved = queue.slice(0, starting).reduce((sum, job) => sum + estimate(job), 0) + (starting + 1) * workerBaseBytes;
      if (canDispatch(queue[starting], reserved)) spawn(); else memoryHold = true;
    }
    if (memoryHold && !wasHeld && busy().length < target)
      say(`Holding at ${busy().length} active workers to keep ${(reserveBytes / GiB).toFixed(0)} GB of memory available.`);
    const idle = workers.filter(entry => !entry.job && entry.ready && !entry.retiring);
    let surplus = workers.filter(entry => !entry.retiring).length - target;
    for (const worker of idle) if (surplus-- > 0) retire(worker);
  }

  function adapt(cpu) {
    if (!automatic || !batch) return;
    cpuWindow.push(cpu); if (cpuWindow.length > 5) cpuWindow.shift();
    const average = cpuWindow.reduce((sum, value) => sum + value, 0) / cpuWindow.length;
    const elapsed = (now() - lastChange) / 1000;
    const free = freeMemory();
    if (free < reserveBytes - 512 * MiB && target > 1) {
      target = Math.max(1, Math.min(target, busy().length) - 1); lastChange = now();
      say(`Available memory ${(free / GiB).toFixed(1)} GB is below the ${(reserveBytes / GiB).toFixed(0)} GB reserve; reduced to ${target} workers.`);
      return;
    }
    if (previousLevel && elapsed >= 60) {
      const before = levels.get(previousLevel.value), after = levels.get(target);
      const rateBefore = before && before.seconds ? before.weight / before.seconds : 0;
      const rateAfter = after && after.seconds ? after.weight / after.seconds : 0;
      if (rateBefore > 0 && rateAfter < rateBefore * 1.05) {
        ceiling = previousLevel.value; const from = target; target = previousLevel.value; lastChange = now();
        say(`${from} workers did not raise throughput over ${target}; holding at ${target}.`);
      }
      previousLevel = null;
      return;
    }
    if (elapsed < 10 || cpuWindow.length < 3) return;
    if (average > 92 && target > 2) {
      target -= 1; lastChange = now(); previousLevel = null;
      say(`CPU saturated at ${Math.round(average)}%; reduced to ${target} workers.`);
    } else if (average < 75 && target < ceiling && queue.length > 0 && busy().length >= target && canDispatch(queue[0], workerBaseBytes)) {
      previousLevel = { value: target };
      target = Math.min(ceiling, target + 2); lastChange = now();
      say(`CPU at ${Math.round(average)}% with memory available; increased to ${target} workers.`);
    }
  }

  function status() {
    const elapsed = (now() - runStarted) / 1000;
    const partial = busy().reduce((sum, worker) => sum + (worker.job.weight || 0) * Math.min(1, worker.job.fraction || 0), 0);
    const done = completedWeight + partial;
    const reliable = totalWeight > 0 && elapsed >= 20 && done >= totalWeight * .1;
    return {
      mode, modeLabel: MODES[mode].label, maxWorkers, targetWorkers: target, activeWorkers: busy().length,
      workerProcesses: workers.length, pendingJobs: queue.length, completedJobs, failedJobs, totalJobs,
      cpuPercent: Math.round(lastCpu), availableMemoryGB: +(freeMemory() / GiB).toFixed(1),
      extractionMemoryMB: Math.round(workers.reduce((sum, worker) => sum + worker.rss, 0) / MiB),
      cacheHits, cacheMisses, throughputPerMinute: elapsed > 0 ? +((completedJobs + failedJobs) / elapsed * 60).toFixed(1) : 0,
      elapsedSeconds: Math.round(elapsed), etaSeconds: reliable ? Math.round((totalWeight - done) / (done / elapsed)) : null,
      progress: totalWeight > 0 ? Math.min(1, done / totalWeight) : 0, peakActiveWorkers: peakActive,
      peakExtractionMemoryMB: Math.round(peakMemory / MiB), averageCpuPercent: cpuSamples ? Math.round(cpuTotal / cpuSamples) : 0,
      memoryHold, note: now() - noteAt < 15000 ? note : ''
    };
  }

  const timer = setInterval(() => {
    lastCpu = cpuPercent();
    if (batch) {
      level(target).seconds += tickMs / 1000;
      cpuTotal += lastCpu; cpuSamples++;
      peakMemory = Math.max(peakMemory, workers.reduce((sum, worker) => sum + worker.rss, 0));
    }
    adapt(lastCpu);
    pump();
    if (batch) onStatus(status());
  }, tickMs);
  timer.unref?.();

  function run(jobs) {
    if (closed) return Promise.reject(new Error('Extraction pool is closed.'));
    if (batch) return Promise.reject(new Error('An extraction batch is already running.'));
    if (!jobs.length) return Promise.resolve([]);
    totalJobs += jobs.length; totalWeight += jobs.reduce((sum, job) => sum + (job.weight || 0), 0);
    if (!completedJobs && !failedJobs) runStarted = now();
    return new Promise((resolve, reject) => {
      batch = { size: jobs.length, results: new Map(), resolve, reject };
      // Longest jobs first keeps one large scene from finishing alone at the end.
      queue.push(...[...jobs].sort((a, b) => (b.weight || 0) - (a.weight || 0)));
      pump();
    });
  }

  function stop(error) {
    closed = true; clearInterval(timer);
    for (const worker of [...workers]) { if (error) worker.child.kill(); else retire(worker); }
    queue.length = 0;
    if (batch) { const { reject } = batch; batch = null; reject(error || new Error('Extraction pool closed.')); }
  }

  return {
    run, status, close: () => stop(null), cancel: () => stop(new Error('Map loading was canceled.')),
    get memory() { return { workerBaseBytes, jobBaseBytes, memoryRatio }; },
    workerPids: () => workers.map(worker => worker.child.pid)
  };
}

module.exports = { cachedLoadTier, defaultReserveGB, MODES, createExtractionPool, createCpuSampler };
