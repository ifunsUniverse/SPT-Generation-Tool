const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { contentFixture } = require('../tests/content-fixtures.cjs');

(async () => {
  const f = await contentFixture(true);
  const env = { ...process.env, SPT_GEN_TEST_DATA: path.join(f.root,'settings') };
  delete env.ELECTRON_RUN_AS_NODE;
  const executablePath=process.env.SPT_V1_EXE ? path.resolve(process.env.SPT_V1_EXE) : undefined;
  const app = await electron.launch({executablePath, args: executablePath ? ['--user-data-dir='+env.SPT_GEN_TEST_DATA] : ['.'], cwd:path.resolve(__dirname,'..'),env});
  try {
    const page=await app.firstWindow(), errors=[];
    page.on('pageerror', e=>errors.push(e.message));
    await page.waitForFunction(()=>document.body?.dataset.ready==='true');
    await page.locator('#generator-tour').waitFor({state:'visible'});
    assert.match(await page.locator('#tour-title').innerText(),/Connect/);
    await page.waitForFunction(() => document.querySelector('#generator-tour').dataset.anchored === 'true');
    const placement = await page.evaluate(() => {
      const box = id => document.getElementById(id).getBoundingClientRect().toJSON();
      const panel=box('generator-tour'), ring=box('tour-ring');
      return { visible: !document.getElementById('tour-spotlight').hasAttribute('hidden'),
        gap: Math.max(panel.left-ring.right,ring.left-panel.right,panel.top-ring.bottom,ring.top-panel.bottom),
        within:panel.left>=0&&panel.right<=innerWidth&&panel.top>=0&&panel.bottom<=innerHeight,
        matches: ring.right>=box('gallery-folder').right && ring.left<=box('gallery-folder').left };
    });
    assert.equal(placement.visible,true);
    assert.equal(placement.within,true);
    assert.equal(placement.matches,true);
    assert.ok(placement.gap>=10,'callout does not cover the target');
    await page.locator('#tour-next').click();
    assert.match(await page.locator('#tour-title').innerText(),/Install and verify/);
    await page.locator('#tour-back').click();
    assert.match(await page.locator('#tour-title').innerText(),/Connect/);
    for(const [index, kind] of [[3,'items'],[6,'bots'],[8,'traders'],[11,'raid'],[14,'zones']]){
      await page.locator('#tour-chapter').selectOption(String(index));
      await page.locator('#tour-open').click();
      await page.locator('#generation-workspace[data-kind="'+kind+'"]').waitFor({state:'visible'});
    }
    await page.locator('#tour-skip').click();
    await page.locator('#generator-tour').waitFor({state:'hidden'});
    assert.notEqual(await page.locator('#tour-spotlight').getAttribute('hidden'),null);
    await page.locator('#tour-launch').click();
    await page.locator('#tour-chapter').selectOption('15');
    await page.locator('#tour-next').click();
    await page.locator('#generator-tour').waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>localStorage.getItem('generator-tour-v1')),'completed');
    await assert.rejects(fs.access(f.modPath),{code:'ENOENT'});
    assert.deepEqual(errors,[]);
    console.log('PASS: Electron tutorial opens all five workspaces and finishes without installing or saving.');
  } finally {await app.evaluate(({app})=>app.exit(0)).catch(()=>{}); await app.close().catch(()=>{});}
})().catch(error=>{console.error(error);process.exitCode=1;});
