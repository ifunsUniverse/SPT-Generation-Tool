const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { wttQuestZoneId, wttQuestZoneRecords, syncWttQuestZones, wttQuestZoneStatus, RELATIVE_FOLDER, FILENAME, STATUS_FILE } =
  require('../electron/services/wtt-quest-zones.cjs');

const sample = { id: '6808fb92-d995-477b-aef2-5300adaba98a', mapId: 'lighthouse', name: 'Test overlook',
  enabled: true, type: 'exploration', position: [5, -12, 25.5], rotation: [0, 90, 0], dimensions: [10, 3, 5] };
const second = { ...sample, id: '0a08fb92-d995-477b-aef2-5300adaba98a', name: 'Other zone' };

test('WTT export uses stable trigger IDs, native visit schema and Unity quaternions', () => {
  assert.equal(wttQuestZoneId(sample.id.toUpperCase()), 'sptgen_6808fb92d995477baef25300adaba98a');
  assert.throws(() => wttQuestZoneId('../other-mod'), /invalid/i);
  const records = wttQuestZoneRecords([sample, { ...sample, name: 'Disabled', enabled: false }, second]);
  assert.equal(records.length, 2);
  assert.equal(records[0].ZoneName, second.name);
  const expected = { ZoneId: wttQuestZoneId(sample.id), ZoneName: sample.name, ZoneType: 'visit', ZoneLocation: 'lighthouse',
    FlareType: '', Position: { X: '5', Y: '-12', Z: '25.5', W: '0' },
    Rotation: { X: '0', Y: '0.70710678', Z: '0', W: '0.70710678' }, Scale: { X: '10', Y: '3', Z: '5', W: '0' } };
  assert.deepEqual(records[1], expected);
  const [mixed] = wttQuestZoneRecords([{ ...sample, rotation: [90, 90, 90] }]);
  assert.deepEqual(mixed.Rotation, { X: '0.70710678', Y: '0', Z: '0', W: '0.70710678' });
  assert.throws(() => wttQuestZoneRecords([sample, sample]), /unique/);
  assert.throws(() => wttQuestZoneRecords([{ ...sample, dimensions: [1, 0, 3] }]), /invalid/i);
  assert.throws(() => wttQuestZoneRecords([{ ...sample, type: 'bot' }]), /invalid/i);
});

async function write(file, text) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
}

function installation(directory) {
  const serverPath = path.join(directory, 'SPT_Runtime');
  return { valid: true, rootPath: directory, serverPath, modsPath: path.join(serverPath, 'user', 'mods') };
}

test('published switches update only our output, keep disabled zones out, and report server acknowledgement', async t => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'sptgen-wtt-zones-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const install = installation(tmp);
  const mod = path.join(install.modsPath, 'SPT-Generation');
  const target = path.join(mod, ...RELATIVE_FOLDER, FILENAME);
  const statusFile = path.join(mod, STATUS_FILE);
  assert.equal((await wttQuestZoneStatus(install)).restartRequired, false);
  assert.match((await syncWttQuestZones(install, [sample])).warning, /Install the SPT Generation companions/);
  await assert.rejects(() => fs.stat(mod), { code: 'ENOENT' });
  await write(path.join(mod, 'loader-manifest.json'), JSON.stringify({ modGuid: 'com.sptgeneration.server' }));
  const unrelated = path.join(mod, 'db', 'CustomQuestZones', 'other.json');
  await write(unrelated, 'untouched');
  assert.match((await syncWttQuestZones(install, [sample])).warning, /WTT ServerCommonLib and ClientCommonLib/);
  const serverWtt = path.join(install.modsPath, 'WTT-ServerCommonLib', 'WTT-ServerCommonLib.dll');
  const clientWtt = path.join(install.rootPath, 'BepInEx', 'plugins', 'WTT-ClientCommonLib', 'WTT-ClientCommonLib.dll');
  await write(serverWtt, 'server fixture'); await write(clientWtt, 'client fixture');
  const enabled = await syncWttQuestZones(install, [sample, { ...second, enabled: false }]);
  assert.deepEqual(enabled, { ok: true, available: true, restartRequired: true, count: 1 });
  assert.deepEqual(await wttQuestZoneStatus(install), enabled);
  const bytes = await fs.readFile(target);
  assert.deepEqual(JSON.parse(bytes), wttQuestZoneRecords([sample]));
  await write(statusFile, JSON.stringify({ sha256: createHash('sha256').update(bytes).digest('hex'), registered: true }));
  assert.equal((await wttQuestZoneStatus(install)).restartRequired, false);
  assert.equal((await syncWttQuestZones(install, [])).restartRequired, true);
  assert.deepEqual(JSON.parse(await fs.readFile(target, 'utf8')), []);
  assert.equal(await fs.readFile(unrelated, 'utf8'), 'untouched');
  assert.equal(await fs.readFile(serverWtt, 'utf8'), 'server fixture');
});

const smokeSource = process.env.SPT_WTT_ZONE_SMOKE_SOURCE;
test('actual SPT and WTT server expose the zone; disabling removes it on next startup', {
  skip: !smokeSource, timeout: 300000
}, async t => {
  const { createServer } = require('node:net');
  const { spawn } = require('node:child_process');
  const https = require('node:https');
  const zlib = require('node:zlib');
  const { once } = require('node:events');
  const tmp = await fs.mkdtemp(path.resolve('.test-output', 'wtt-zone-smoke-'));
  t.diagnostic('Isolated smoke files: ' + tmp);
  const install = installation(tmp);
  const { serverPath: runtime } = install;
  await fs.mkdir(runtime);
  for (const name of await fs.readdir(smokeSource)) {
    if (/\.dll$/.test(name) || /^SPT\.Server\.(exe|deps\.json|runtimeconfig\.json)$/.test(name) || name === 'sptLogger.json')
      await fs.copyFile(path.join(smokeSource, name), path.join(runtime, name));
  }
  for (const name of ['configs', 'database', 'images', 'wwwroot'])
    await fs.cp(path.join(smokeSource, 'SPT_Data', name), path.join(runtime, 'SPT_Data', name), { recursive: true });
  await fs.copyFile(path.join(smokeSource, 'SPT_Data', 'checks.dat'), path.join(runtime, 'SPT_Data', 'checks.dat'));
  const serverWtt = path.join('user', 'mods', 'WTT-ServerCommonLib');
  await fs.cp(path.join(smokeSource, serverWtt), path.join(runtime, serverWtt), { recursive: true });
  await write(path.join(install.rootPath, 'BepInEx', 'plugins', 'WTT-ClientCommonLib', 'WTT-ClientCommonLib.dll'), 'client detection fixture');
  const mod = path.join(install.modsPath, 'SPT-Generation');
  const dll = process.env.SPT_WTT_ZONE_SMOKE_COMPANION || path.resolve('server-dist', 'SPT.Generation.dll');
  await write(path.join(mod, 'loader-manifest.json'), JSON.stringify({ modGuid: 'com.sptgeneration.server' }));
  await fs.copyFile(dll, path.join(mod, 'SPT.Generation.dll'));
  const listener = createServer();
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
  const { port } = listener.address();
  await new Promise(resolve => listener.close(resolve));
  const httpFile = path.join(runtime, 'SPT_Data', 'configs', 'http.json');
  const http = JSON.parse(await fs.readFile(httpFile, 'utf8'));
  await write(httpFile, JSON.stringify({ ...http, ip: '127.0.0.1', backendIp: '127.0.0.1', port, backendPort: port }));
  function requestOnce(endpoint) {
    return new Promise((resolve, reject) => {
      const body = zlib.deflateSync(Buffer.from('{}'));
      const req = https.request({ host: '127.0.0.1', port, path: endpoint, method: 'POST', rejectUnauthorized: false,
        headers: { 'Content-Type': 'application/json', 'Content-Length': body.length, 'Cookie': 'PHPSESSID=000000000000000000000000', responsecompressed: '0' } }, res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => {
          try {
            assert.equal(res.statusCode, 200);
            const raw = Buffer.concat(chunks);
            try { resolve(JSON.parse(raw.toString())); }
            catch { resolve(JSON.parse(zlib.inflateSync(raw).toString())); }
          } catch (error) { reject(error); }
        });
      });
      req.on('error', reject);
      req.setTimeout(5000, () => req.destroy(new Error('Zones route timed out')));
      req.end(body);
    });
  }
  async function request(endpoint) {
    for (let attempt = 0; ; ++attempt) {
      try { return await requestOnce(endpoint); }
      catch (error) {
        if (attempt >= 30 || !['ECONNREFUSED', 'ECONNRESET'].includes(error.code)) throw error;
        await new Promise(resolve => setTimeout(resolve, 250));
      }
    }
  }
  async function launch(label, query) {
    const child = spawn('dotnet', ['SPT.Server.dll'], { cwd: runtime, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    child.stdout.on('data', d => { log += d; }); child.stderr.on('data', d => { log += d; });
    const timeout = Date.now() + 100000;
    try {
      while (!/Server has started/i.test(log)) {
        if (child.exitCode != null || Date.now() > timeout) throw new Error('SPT did not start: ' + log.slice(-1600));
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      await query();
    } finally {
      if (child.exitCode == null) { const exited = once(child, 'exit'); child.kill(); await exited; }
      await fs.writeFile(path.join(tmp, label + '.log'), log);
    }
  }
  assert.equal((await syncWttQuestZones(install, [sample])).restartRequired, true);
  await launch('enabled', async () => {
    assert.equal((await wttQuestZoneStatus(install)).restartRequired, false);
    const raw = await request('/wttcommonlib/zones/get');
    const registered = Array.isArray(raw) ? raw : raw.data;
    assert.equal(registered.length, 1);
    const zone = Object.fromEntries(Object.entries(registered[0]).map(([key, value]) => [key.toLowerCase(), value]));
    assert.equal(zone.zoneid, wttQuestZoneId(sample.id));
    assert.equal(zone.zonelocation, sample.mapId);
    assert.equal(zone.zonetype, 'visit');
  });
  assert.equal((await syncWttQuestZones(install, [{ ...sample, enabled: false }])).restartRequired, true);
  await launch('disabled', async () => {
    assert.equal((await wttQuestZoneStatus(install)).restartRequired, false);
    const raw = await request('/wttcommonlib/zones/get');
    assert.deepEqual(Array.isArray(raw) ? raw : raw.data, []);
  });
});