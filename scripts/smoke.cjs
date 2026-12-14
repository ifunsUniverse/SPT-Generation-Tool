const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { contentFixture } = require('../tests/content-fixtures.cjs');
const { createInstallation } = require('../tests/fixtures.cjs');

const project = path.resolve(__dirname, '..');
const shots = path.join(project, '.test-output', 'launch-gallery-review');
(async () => {
  await fs.mkdir(shots, {recursive:true});
  const f = await contentFixture(false);
  const empty = path.join(f.root, 'empty-settings');
  const old = path.join(f.root, 'older');
  const second = path.join(f.root, 'Other SPT');
  await createInstallation(old, '4.0.9');
  await createInstallation(second, '4.1.6-RELEASE', true);
  let app;
  const errors = [];
  async function launch(settings) {
    const env = {...process.env, SPT_GEN_TEST_DATA:settings, SPT_GEN_TEST_HIDDEN:'1'};
    delete env.ELECTRON_RUN_AS_NODE;
    app = await electron.launch({args:['.'], cwd:project, env, timeout:30000});
    const page = await app.firstWindow();
    page.on('pageerror', e => errors.push(e.message));
    await page.waitForFunction(() => document.body?.dataset.ready === 'true');
    await page.setViewportSize({width:1440,height:850});
    return page;
  }
  async function close() {
    if (!app) return;
    await app.evaluate(({app}) => app.exit(0)).catch(()=>{});
    await app.close().catch(()=>{});
    app = null;
  }
  try {
    let page = await launch(empty);
    await page.getByRole('dialog',{name:'SPT folder'}).waitFor();
    await page.keyboard.press('Escape');
    await page.locator('[data-home-kind="raid"]').click();
    await page.getByRole('dialog',{name:'SPT folder'}).waitFor();
    await page.locator('#directory').fill(old);
    await page.locator('#save').click();
    await page.waitForFunction(() => document.querySelector('#folder-message').dataset.error === 'true');
    assert.match(await page.locator('#folder-message').innerText(), /not supported/i);
    assert.equal(await page.locator('#generation-workspace').isVisible(),false);
    await app.evaluate(({dialog},candidate)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[candidate]})}, f.installation);
    await page.locator('#browse').click();
    assert.equal(await page.locator('#directory').inputValue(),f.installation);
    await page.locator('#save').click();
    await page.locator('#folder-dialog').waitFor({state:'hidden'});
    assert.equal(await page.locator('#gallery-folder-text').innerText(),f.installation);
    await close();
    page = await launch(empty);
    assert.equal(await page.locator('#gallery-folder-text').innerText(),f.installation);
    await page.screenshot({path:path.join(shots,'01-launcher.png')});
    await page.locator('#gallery-folder').click();
    await page.screenshot({path:path.join(shots,'02-folder-popup.png')});
    await page.locator('#directory').fill(second);
    await page.locator('#cancel-folder').click();
    await page.locator('#folder-dialog').waitFor({state:'hidden'});
    assert.equal(await page.locator('#gallery-folder-text').innerText(),f.installation);
    const routes = [['traders','.trader-gallery'],['items','#item-catalog-search'],['bots','.npc-gallery'],['raid','.raid-landing'],['zones','#zone-workspace-title']];
    for (const [kind,target] of routes) {
      await page.locator('[data-home-kind="'+kind+'"]').press('Enter');
      await page.locator(target).waitFor({timeout:12000}).catch(async e=>{console.error(kind,await page.evaluate(()=>({view:document.body.dataset.view,dialog:document.querySelector('#folder-dialog').open,active:document.activeElement?.outerHTML.slice(0,180),loading:document.querySelector('#workspace-loading-message').textContent})),errors);throw e;});
      assert.equal(await page.locator('#generation-workspace').getAttribute('data-generator'),kind);
      assert.equal(await page.locator('#gallery-folder').isVisible(),false);
      await page.locator('.workshop-shell-nav [data-trader-nav="home"]').click();
      await page.locator('#picker-title').waitFor();
    }
    for (const width of [1000,720]) {
      await page.setViewportSize({width,height:720});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    }
    await page.locator('#gallery-folder').click();
    await page.locator('#directory').fill(second);
    await page.locator('#save').click();
    await page.locator('#folder-dialog').waitFor({state:'hidden'});
    assert.equal(await page.locator('#gallery-folder-text').innerText(),second);
    await close();
    page = await launch(empty);
    assert.equal(await page.locator('#gallery-folder-text').innerText(),second);
    assert.deepEqual(errors,[]);
    console.log('PASS: first launch, invalid folder, native Browse, cancel, replacement and restart, five keyboard routes, Home and compact layouts.');
  } finally { await close(); }
})().catch(e => {console.error(e);process.exitCode=1});
