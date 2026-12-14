const { _electron: electron } = require('playwright');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
async function run() {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const executablePath = path.resolve('release','win-unpacked','SPT Generation Tool.exe');
  const app = await electron.launch({ executablePath, args: [], env, timeout: 30000 });
  try {
    const page = await app.firstWindow(); await page.emulateMedia({reducedMotion:'no-preference'}); await page.waitForFunction(()=>document.body.dataset.ready==='true');
    const details=await app.evaluate(({app})=>({packaged:app.isPackaged,resources:process.resourcesPath,version:app.getVersion()}));
    assert.equal(details.packaged,true); assert.equal(details.version,require('../package.json').version);
    assert.equal(await page.locator('.welcome-layout').isVisible(),true);
    assert.equal(await page.locator('.rail').isVisible(),false);
    await page.evaluate(()=>Promise.all(document.getAnimations().map(animation=>animation.finished.catch(()=>{}))));
    await page.screenshot({path:path.resolve('.test-output','welcome-preview.png')});
    await fs.access(path.join(details.resources,'server-mod','SPT.Generation.dll'));
    const setup=await page.evaluate(()=>window.spt.getSetup());
    if(setup.installation?.valid) {
      await page.locator('#open-workspace').click();if(await page.locator('#add-new-npc').isVisible())await page.locator('#add-new-npc').click();
      await page.waitForFunction(()=>document.querySelector('#companion-title').textContent!=='Loading your workspace…');
      const workspace=await page.evaluate(()=>window.spt.getWorkspace());
      assert.equal(workspace.ok,true); assert.equal(workspace.catalog.items.length>1000,true);
      assert.equal(workspace.status.installed,true);
      assert.equal(await page.locator('#workspace-title').textContent(),'Bot Gen');
      assert.equal(await page.locator('#generator-menu').isVisible(),false);
      await page.locator('.bot-source').waitFor();
      await page.waitForFunction(()=>document.querySelector('#bot-character-canvas')?.dataset.loaded==='true',null,{timeout:120000});
      await fs.access(path.join(details.resources,'model-reader','model-reader.exe'));
      const background = await page.evaluate(()=>window.spt.getPreviewStatus());
      assert.equal(background.batchSize,5); assert.equal(background.available,true);
      assert.ok(background.batchRoles.length <= 5);
      const preview = await page.locator('.bot-preview').boundingBox(), browser = await page.locator('.bot-browser').boundingBox();
      assert.ok(preview.x + preview.width <= browser.x, 'Preview must be on the left');
      const listBox = await page.locator('#bot-source-list').boundingBox();
      await page.mouse.move(listBox.x + listBox.width / 2, listBox.y + 50);
      await page.mouse.wheel(0, 600);
      await page.waitForFunction(()=>document.querySelector('#bot-source-list').scrollTop > 0);
      assert.equal(await page.evaluate(()=>scrollY),0,'NPC browsing cannot scroll the page');
      assert.equal((await page.locator('.bot-preview').boundingBox()).y,preview.y);
      assert.equal(await page.locator('.bot-type-pill[data-category="Rogues"]').count(),1);
      assert.equal(await page.locator('.bot-type-pill[data-category="Raiders"]').count(),1);
      await page.locator('.bot-type-pill[data-category="Bosses"]').click();
      await page.locator('#bot-source-search').fill('Killa');
      await page.locator('.bot-source-option[data-role="bosskilla"]').click();
      await page.waitForFunction(()=>document.querySelector('#bot-character-canvas')?.dataset.loaded==='true',null,{timeout:120000});
      assert.equal(await page.locator('#bot-selected-name').innerText(),'Killa');
      await page.waitForFunction(()=>document.querySelector('#bot-character-canvas').dataset.animation==='idle' && Number(document.querySelector('#bot-character-canvas').dataset.animationTime)>.2);
      assert.ok(Number(await page.locator('#bot-character-canvas').getAttribute('data-skinned-meshes'))>=3);
      await page.locator('#bot-animation-toggle').click();
      const frozen=await page.locator('#bot-character-canvas').getAttribute('data-animation-time');
      await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,150)));
      assert.equal(await page.locator('#bot-character-canvas').getAttribute('data-animation-time'),frozen);
      const filteredListBox = await page.locator('#bot-source-list').boundingBox();
      await page.mouse.move(filteredListBox.x + 30, filteredListBox.y + 40);
      await page.mouse.wheel(0,600);
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      assert.equal(await page.evaluate(()=>scrollY),0,'Scrolling a short filtered list cannot move the preview');
      await page.screenshot({path:path.resolve('.test-output','botgen-character-preview.png'),fullPage:true});
      await page.screenshot({path:path.resolve('.test-output','botgen-workspace-preview.png')});
      if(await page.locator('#add-new-npc').isVisible())await page.locator('#add-new-npc').click();await page.locator('#clone-source-bot').click();
      assert.equal(await page.locator('.npc-tab').count(),6);
      assert.equal(await page.locator('#npc-tab-identity').getAttribute('aria-selected'),'true');
      assert.equal(await page.locator('#edit-baseRole').inputValue(),'bosskilla');
      await page.waitForFunction(()=>document.querySelector('#bot-character-canvas')?.dataset.loaded==='true',null,{timeout:120000});
      const liveCanvas=await page.locator('#bot-character-canvas canvas').elementHandle();
      await page.locator('#edit-name').fill('Blackwood Enforcer');await page.locator('#edit-faction').fill('Blackwood Logistics');
      await page.locator('#npc-tab-equipment').click();await page.locator('#npc-tab-identity').click();
      assert.equal(await page.evaluate(element=>element.isConnected,liveCanvas),true,'Changing editor tabs must retain the live viewport');
      assert.equal(await page.locator('#edit-name').inputValue(),'Blackwood Enforcer');
      await page.screenshot({path:path.resolve('.test-output','npc-identity-preview.png'),fullPage:true});
      await page.locator('#generator-menu-toggle').click();
      assert.equal(await page.locator('.workspace-nav').count(),3);
      await page.evaluate(()=>Promise.all(document.getAnimations().map(animation=>animation.finished.catch(()=>{}))));
      await page.screenshot({path:path.resolve('.test-output','generator-menu-preview.png')});
      await page.locator('.workspace-nav[data-kind="items"]').click();
      assert.equal(await page.locator('#workspace-title').textContent(),'Item Gen');
      if(background.preloading) {
        await page.waitForFunction(async completed => (await window.spt.getPreviewStatus()).completed > completed, background.completed, {timeout:120000});
      }
      await page.locator('#generator-menu-toggle').click();
      await page.locator('.workspace-nav[data-kind="traders"]').click();
      await page.locator('#tab-quests').click();
      assert.equal(await page.locator('#workspace-title').textContent(),'Trader Gen');
      assert.equal(await page.locator('#tab-quests').getAttribute('aria-selected'),'true');
      await page.screenshot({path:path.resolve('.test-output','trader-gen-preview.png')});
      await page.screenshot({path:path.resolve('.test-output','packaged-workspace.png'),fullPage:true});
      console.log(`PASS: packaged app rendered real models, kept the left preview stationary while browsing full and filtered NPC lists, exposed separate type pills, and retained generator navigation (${workspace.catalog.bots.length} bots, ${workspace.catalog.items.length} items).`);
    } else {
      await page.screenshot({path:path.resolve('.test-output','packaged-welcome.png')});
      console.log('PASS: packaged app opened its welcome screen and contains the compiled companion resource.');
    }
  } finally {await app.evaluate(({app})=>app.exit(0)).catch(()=>{}); await app.close().catch(()=>{});}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
