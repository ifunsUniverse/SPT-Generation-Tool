const {chromium}=require('playwright');
const {spawn}=require('node:child_process');
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),net=require('node:net');
const {contentFixture}=require('../tests/content-fixtures.cjs');
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function wait(fn, timeout=40000) {
  let last; const end=Date.now()+timeout;
  while(Date.now()<end){try{const value=await fn();if(value)return value;}catch(error){last=error;}await pause(200);}
  throw last||new Error('Timed out');
}
function unity(port,input) {return new Promise((resolve,reject)=>{
  const s=net.connect(port,'127.0.0.1');let b='';
  s.setTimeout(5000,()=>s.destroy(Error('Viewer timed out: '+input.action)));s.on('error',reject);
  s.on('connect',()=>s.write(JSON.stringify(input)+'\n'));
  s.on('data',chunk=>{b+=chunk;if(b.includes('\n')){s.destroy();try{const r=JSON.parse(b.split('\n')[0]);assert.equal(r.ok,true,r.message);resolve(r);}catch(e){reject(e);}}});
});}
async function freePort() {
  const s=net.createServer();
  await new Promise(resolve=>s.listen(0,'127.0.0.1',resolve));
  const {port}=s.address();await new Promise(resolve=>s.close(resolve));return port;
}
(async()=>{
  const fixture=await contentFixture(true);await fixture.service.install();
  const realRoot=process.env.SPT_DIR||'E:\\SPT 4.1.X';
  const database='SPT_Data/database';
  for(const file of ['templates/items.json','templates/handbook.json','globals.json','locales/global/en.json'])
    await fs.copyFile(path.join(realRoot,'SPT_Runtime',database,file),path.join(fixture.server,database,file));
  const {weaponCatalog}=require('../electron/services/weapons.cjs');
  const {loadCatalog}=require('../electron/services/catalog.cjs');
  const rules=require('../app/weapon-rules.js');
  const axmc='627e14b21713922ded6f2c15';
  const bot=(await fixture.service.draft('bots')).definition;
  bot.name='Attachment Browser Test';
  bot.weaponBuilds={FirstPrimaryWeapon:rules.factory(weaponCatalog(await loadCatalog(fixture.installation,true)),axmc)};
  await fixture.service.save({kind:'bots',definition:bot,expectedDocumentRevision:0});
  const stream='EscapeFromTarkov_Data/StreamingAssets';
  await fs.mkdir(path.join(fixture.installation,stream),{recursive:true});
  // Fixtures borrow the installed asset bundles read-only; all preview caches and edits stay isolated.
  await fs.symlink(path.join(realRoot,stream,'Windows'),path.join(fixture.installation,stream,'Windows'),'junction');
  const root=path.resolve(__dirname,'..'), appPort=await freePort(), viewerPort=await freePort();
  const env={...process.env,SPT_GEN_TEST_HIDDEN:'1',SPT_GEN_TEST_DATA:path.join(fixture.root,'settings'),
    SPT_RAID_VIEWER_PORT:String(viewerPort),SPT_RAID_VIEWER_TEST_INPUT:'1'};
  delete env.ELECTRON_RUN_AS_NODE;
  const npm=process.env.SPT_NPM_CLI||path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
  const task=spawn(process.execPath,[npm,'start','--','--remote-debugging-port='+appPort],{cwd:root,env,windowsHide:true,stdio:'ignore'});
  const call=(action,value={})=>unity(viewerPort,{action,...value});
  const click=locator=>locator.evaluate(x=>x.click());
  let browser;
  try{
    const host='http://127.0.0.1:'+appPort;await wait(async()=> (await fetch(host+'/json/version')).ok);
    browser=await chromium.connectOverCDP(host);
    const context=browser.contexts()[0];
    const page=await wait(()=>context.pages().find(p=>p.url().endsWith('/app/index.html')));
    const popup=()=>wait(()=>context.pages().find(p=>p.url().endsWith('/app/raid-weapon-builder.html')));
    await page.waitForFunction(()=>document.body?.dataset.ready==='true');
    await click(page.locator('#open-workspace'));
    await click(page.locator('[data-home-kind="raid"]'));
    await click(page.getByRole('button',{name:'Launch Map Editor',exact:true}));
    await wait(async()=> (await call('status')).menuScreen==='main');
    await call('load',{path:path.join(root,'.test-output/raid-quest-zone-viewer/map.json')});
    await wait(async()=> (await call('status')).state==='loaded',95000);
    await page.waitForFunction(()=>document.querySelector('.raid-landing-badge')?.dataset.state==='loaded');
    await call('weapon-builder-test');
    let dialog=await popup();
    await dialog.locator('#gun-base-search').waitFor();
    for(const name of ['M4A1','Glock','UMP','M1911'])
      assert.equal(await dialog.getByRole('button',{name,exact:true}).count(),1);
    await click(dialog.locator('#raid-weapon-cancel'));
    await wait(async()=> (await call('status')).pendingRequests===0);
    assert.equal((await call('status')).selectedId,'');
    console.log('PASS: native request opens the required base picker; Cancel leaves no marker.');
    await call('weapon-builder-test');
    dialog=await popup();
    const m4='5447a9cd4bdc2dbd208b4567';
    await click(dialog.locator('[data-gun-item="'+m4+'"]'));
    const attachmentPath='root/mod_reciever/mod_scope/mod_scope',optic='57ae0171245977343c27bfcf';
    await dialog.locator('[data-pin-slot]:visible').first().waitFor({timeout:65000});
    assert.equal(await dialog.locator('.weapon-map-lines path[visibility="visible"]').count(),0,'Layout starts with quiet pins');
    await click(dialog.getByRole('button',{name:'Show labels',exact:true}));
    await dialog.locator('.weapon-map-lines path[visibility="visible"]').first().waitFor({timeout:65000});
    const card=dialog.locator('[data-map-slot]:visible').first();
    await card.waitFor({timeout:12000});
    const lineBefore=await dialog.locator('.weapon-map-lines path[visibility="visible"]').first().getAttribute('d');
    await click(dialog.getByRole('button',{name:'Zoom in',exact:true}));
    await dialog.waitForFunction(previous=>document.querySelector('.weapon-map-lines path[visibility="visible"]')?.getAttribute('d')!==previous,lineBefore);
    await click(card);
    await dialog.locator('#gun-part-search').waitFor();
    await click(dialog.locator('#gun-content button').first());
    await click(dialog.locator('[data-slot-filter=mount]'));
    assert.equal(await dialog.locator('[data-attachment-path="'+attachmentPath+'"]').isVisible(),true);
    await click(dialog.locator('[data-attachment-path="'+attachmentPath+'"]'));
    await dialog.locator('#gun-part-search').fill('5c6592372e221600133e47d7');
    assert.equal(await dialog.locator('#gun-compatible-parts [data-gun-item]').count(),0);
    await dialog.locator('#gun-part-search').fill('');
    await click(dialog.locator('[data-gun-item="'+optic+'"]'));
    await click(dialog.getByRole('button',{name:'Review placement'}));
    assert.equal(await dialog.locator('#finalize-gun').isEnabled(),true);
    await click(dialog.locator('#finalize-gun'));
    const marker=await wait(async()=>{const state=await call('status');return state.pendingRequests===0&&state.selectedId;});
    assert.match(marker,/^[a-f0-9]{32}$/);
    await call('weapon-builder-test',{id:marker});
    dialog=await popup();
    await click(dialog.locator('[data-slot-filter=mount]'));
    await dialog.locator('[data-attachment-path="'+attachmentPath+'"]').waitFor({state:'attached'});
    assert.match(await dialog.locator('[data-attachment-path="'+attachmentPath+'"]').textContent(),/PK-06/);
    if(process.env.SPT_VISUAL_SCREENSHOT){
      await dialog.locator('[data-pin-slot]:visible').first().waitFor({timeout:65000});
      await dialog.screenshot({path:process.env.SPT_VISUAL_SCREENSHOT,timeout:7000}).catch(()=>{});
    }
    await click(dialog.locator('#raid-weapon-cancel'));
    await wait(async()=> (await call('status')).pendingRequests===0);
    assert.equal((await call('status')).selectedId,marker);
    console.log('PASS npm start: compatible in-game optic persists on the Unity weapon spawn, and Edit Weapon Spawn reopens the original build.');
    const visible=await wait(async()=> (await call('status')).visibleLootPreviews>0,120000);
    assert.equal(visible,true);
    console.log('PASS: the assembled in-game weapon appears in the map viewport.');
    await click(page.locator('[data-workspace-shortcut="bots"]'));
    await click(page.locator('[data-npc-id="'+bot.id+'"]'));
    await click(page.locator('#npc-tab-equipment'));
    await click(page.locator('[data-slot="FirstPrimaryWeapon"]'));
    await click(page.locator('.equipment-slot-options summary'));
    await click(page.getByRole('button',{name:'Edit gun build',exact:true}));
    await click(page.locator('[data-step="1"]'));
    const baseSearch=page.locator('#gun-base-search');
    await baseSearch.fill('RSP-30');
    assert.equal(await page.locator('#gun-base-list [data-gun-item]').count(),0);
    await baseSearch.fill('AXMC');
    assert.ok(await page.locator('#gun-base-list [data-gun-item="'+axmc+'"]').isVisible());
    await click(page.locator('[data-step="2"]'));

    const rail='root/mod_pistol_grip/mod_reciever/mod_handguard/mod_mount_001/mod_tactical_000';
    const slot=page.locator('[data-attachment-path="'+rail+'"]');
    await slot.waitFor({timeout:20000});
    assert.match(await slot.textContent(),/Add part/);
    await page.locator('#weapon-build-canvas[data-loaded="true"]').waitFor({timeout:90000});
    assert.equal(await page.locator('.weapon-map-lines path[visibility="visible"]').count(),0);
    if(process.env.SPT_CHARACTER_SCREENSHOT)await page.screenshot({path:process.env.SPT_CHARACTER_SCREENSHOT,timeout:7000}).catch(()=>{});
    await click(page.locator('[data-slot-filter="mount"]'));
    await page.locator('#gun-slot-search').fill('tactical');
    assert.ok(await slot.isVisible());
    await slot.click();
    await page.locator('#gun-part-search').fill('5c6592372e221600133e47d7');
    assert.equal(await page.locator('#gun-compatible-parts [data-gun-item]').count(),0);
    await page.locator('#gun-part-search').fill('');
    const part=page.locator('#gun-compatible-parts [data-gun-item]').first();
    await part.waitFor();
    assert.ok((await part.getAttribute('data-gun-item'))?.length);
    await part.click();
    assert.doesNotMatch(await slot.textContent(),/Add part/);
    await page.waitForFunction(rail=>JSON.parse(document.querySelector('#weapon-build-canvas')?.dataset.renderedPaths||'[]').includes(rail),rail,{timeout:90000});
    await click(page.locator('[data-step="3"]'));
    assert.equal(await page.locator('#finalize-gun').isEnabled(),true);
    await click(page.locator('#finalize-gun'));
    await click(page.locator('#equipment-inventory-tab'));
    assert.match(await page.locator('[data-slot="FirstPrimaryWeapon"]').textContent(),/BUILD/);
    console.log('PASS npm start: Character Workshop AXMC exposes a nested rail slot, adds and renders a compatible in-game part, and equips the revised draft.');
  }catch(error){console.error(error);process.exitCode=1;}
  finally{
    if(browser){await Promise.race([(async()=>{const c=await browser.newBrowserCDPSession();await c.send('Browser.close');})().catch(()=>{}),pause(1500)]);await Promise.race([browser.close().catch(()=>{}),pause(1500)]);}
    if(task.exitCode===null){await Promise.race([new Promise(resolve=>task.once('exit',resolve)),pause(3000)]);if(task.exitCode===null)task.kill();}
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
