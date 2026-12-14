const {chromium}=require('playwright');
const {spawn}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),net=require('node:net');
const {contentFixture}=require('../tests/content-fixtures.cjs');
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function wait(fn, timeout=40000) {
  let last; const end=Date.now()+timeout;
  while(Date.now()<end){try{const value=await fn();if(value)return value;}catch(error){last=error;}await pause(150);}
  throw last||new Error('Timed out');
}
function unity(port,input) { return new Promise((resolve,reject)=>{
  const s=net.connect(port,'127.0.0.1');let b='';
  s.setTimeout(5000,()=>s.destroy(new Error('Unity timed out: '+input.action)));s.on('error',reject);
  s.on('connect',()=>s.write(JSON.stringify(input)+'\n'));
  s.on('data',x=>{b+=x;if(b.includes('\n')){s.destroy();try{const r=JSON.parse(b.split('\n')[0]);assert.equal(r.ok,true,r.message);resolve(r);}catch(e){reject(e);}}});
});}
async function port() {
  const s=net.createServer();
  await new Promise(resolve=>s.listen(0,'127.0.0.1',resolve));
  const {port}=s.address();await new Promise(resolve=>s.close(resolve));return port;
}
(async()=>{
  const fixture=await contentFixture(true);await fixture.service.install();
  // Stub presence only; the server integration smoke uses real CommonLib assemblies.
  for(const dir of [path.join(fixture.server,'user/mods/WTT-ServerCommonLib'),path.join(fixture.installation,'BepInEx/plugins/WTT-ClientCommonLib')]){
    await fs.mkdir(dir,{recursive:true});await fs.writeFile(path.join(dir,path.basename(dir)+'.dll'),'fixture presence');
  }
  const output=path.join(fixture.root,'screens');await fs.mkdir(output);
  const root=path.resolve(__dirname,'..'), appPort=await port(), unityPort=await port();
  const env={...process.env,SPT_GEN_TEST_HIDDEN:'1',SPT_GEN_TEST_DATA:path.join(fixture.root,'settings'),SPT_RAID_VIEWER_PORT:String(unityPort)};
  delete env.ELECTRON_RUN_AS_NODE;
  const npm=process.env.SPT_NPM_CLI||path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
  const task=spawn(process.execPath,[npm,'start','--','--remote-debugging-port='+appPort],{cwd:root,env,windowsHide:true,stdio:'ignore'});
  let browser;
  try{
    const host='http://127.0.0.1:'+appPort;await wait(async()=> (await fetch(host+'/json/version')).ok);
    browser=await chromium.connectOverCDP(host);
    const page=await wait(()=>browser.contexts()[0].pages().find(p=>p.url().endsWith('/app/index.html')));
    const click=locator=>locator.evaluate(x=>x.click());const errors=[];page.on('pageerror',e=>errors.push(e.message));
    const select=async(locator,value)=>locator.evaluate((element,v)=>{element.value=v;element.dispatchEvent(new Event('change',{bubbles:true}));},value);
    await page.waitForFunction(()=>document.body?.dataset.ready==='true');
    await click(page.locator('#open-workspace'));
    await click(page.locator('[data-workspace-shortcut="raid"]'));
    await click(page.getByRole('button',{name:'Launch Map Editor',exact:true}));
    await wait(async()=> (await unity(unityPort,{action:'status'})).menuScreen==='main');
    const fixtureMap=path.join(root,'.test-output/raid-quest-zone-viewer/map.json');
    await unity(unityPort,{action:'load',path:fixtureMap});
    await wait(async()=> (await unity(unityPort,{action:'status'})).state==='loaded',95000);
    await unity(unityPort,{action:'create-marker',kind:'quest-zone'});
    const created=(await unity(unityPort,{action:'drain'})).events.find(e=>e.action==='create');
    const point=JSON.parse(created.value);point.name='Workshop entrance';
    const pack={schemaVersion:1,id:randomUUID(),mapId:'factory4_day',name:'Factory quest training pack',points:[point],groups:[],worldModifications:[],addedEnvironment:[]};
    const saved=await page.evaluate(pack=>window.spt.raidAutosaveDraft(pack),pack);assert.equal(saved.ok,true,saved.message);
    await click(page.locator('[data-trader-nav="zones"]'));await page.getByRole('heading',{name:point.name}).waitFor();
    const toggle=page.getByRole('switch');const exportFile=path.join(fixture.modPath,'db/CustomQuestZones/SPT-Generation/zones.json');
    const collection=async()=> (await page.evaluate(()=>window.spt.listQuestZones())).zones;
    assert.equal((await collection())[0].active,false);
    await click(toggle);
    await page.waitForFunction(()=>{const el=document.querySelector('[role="switch"]');return el?.getAttribute('aria-checked')==='false'&&!el.disabled;});
    assert.equal((await collection())[0].enabled,false);
    await click(toggle);const row=await wait(async()=>{const [z]=await collection();return z.active&&z;});
    const records=JSON.parse(await fs.readFile(exportFile,'utf8'));
    assert.equal(records[0].ZoneId,row.triggerId);assert.equal(records[0].ZoneType,'visit');
    await page.locator('.zone-workspace').waitFor();
    await click(page.locator('[data-trader-nav="traders"]'));
    await click(page.getByRole('button',{name:'Add new trader'}));
    await page.locator('#edit-name').fill('Fixture Quartermaster');await page.locator('#edit-nickname').fill('Quartermaster');
    const readGenerations=async()=> (await fixture.service.workspace()).document;
    await click(page.locator('#save-generation'));await wait(async()=> (await readGenerations()).traders.length);
    await click(page.locator('#trader-tab-quests'));
    await click(page.getByRole('button',{name:'New Quest'}));
    await page.locator('#edit-name').fill('Check the Workshop');await page.locator('#edit-description').fill('Visit the workshop entrance during a raid.');
    await click(page.getByRole('button',{name:/Objectives/}));
    await click(page.getByRole('button',{name:'Add objective'}));
    await select(page.locator('select[id^="edit-type-"]'),'visit');
    const picker=page.getByLabel('Quest zone',{exact:true});
    await wait(async()=> (await picker.locator('option').count())>1);
    await select(picker,row.triggerId);
    assert.equal(await picker.inputValue(), row.triggerId);
    await click(page.locator('#save-generation'));
    const quest=await wait(async()=> (await readGenerations()).quests[0]);
    assert.equal(quest.objectives[0].type,'visit');assert.equal(quest.objectives[0].zoneId,records[0].ZoneId);
    assert.equal(quest.objectives[0].zoneName,'Workshop entrance');assert.deepEqual(errors,[]);
    await click(page.locator('[data-trader-nav="zones"]'));await page.getByRole('heading',{name:point.name}).waitFor();
    await click(page.getByRole('switch'));await wait(async()=> (await collection())[0].enabled===false);
    await wait(async()=> JSON.parse(await fs.readFile(exportFile,'utf8')).length===0);
    assert.equal((await readGenerations()).quests[0].objectives[0].zoneId,row.triggerId);
    console.log('PASS npm start: Unity authored quest zone, WTT workspace switches, WTT JSON, Trader Gen visit reference, and disabling retains the quest link.',output);
  }catch(error){console.error(error);process.exitCode=1;}
  finally{
    if(browser){await Promise.race([(async()=>{const c=await browser.newBrowserCDPSession();await c.send('Browser.close');})().catch(()=>{}),pause(1500)]);await Promise.race([browser.close().catch(()=>{}),pause(1500)]);}
    if(task.exitCode===null){await Promise.race([new Promise(resolve=>task.once('exit',resolve)),pause(3000)]);if(task.exitCode===null)task.kill();}
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
