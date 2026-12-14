const {chromium}=require('playwright');
const {spawn}=require('node:child_process');
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),net=require('node:net');
const {contentFixture}=require('../tests/content-fixtures.cjs');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const fixture=await contentFixture(true); await fs.mkdir(path.join(fixture.installation,'BepInEx/core'),{recursive:true}); await fs.writeFile(path.join(fixture.installation,'BepInEx/core/BepInEx.dll'),'fixture marker'); await fixture.service.install();
 const socket=net.createServer();await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));
 const root=path.resolve(__dirname,'..'),npm=process.env.SPT_NPM_CLI||path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
 const env={...process.env,SPT_GEN_TEST_HIDDEN:'1',SPT_GEN_TEST_DATA:path.join(fixture.root,'settings')};delete env.ELECTRON_RUN_AS_NODE;
 const task=spawn(process.execPath,[npm,'start','--','--remote-debugging-port='+port],{cwd:root,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
 let log='',browser;task.stdout.on('data',d=>log+=d);task.stderr.on('data',d=>log+=d);
 try{
  const host='http://127.0.0.1:'+port, end=Date.now()+25000;
  while(Date.now()<end){try{if((await fetch(host+'/json/version')).ok)break;}catch{}if(task.exitCode!==null)throw Error(log);await delay(125);}
  browser=await chromium.connectOverCDP(host);const context=browser.contexts()[0];let page;
  while(!page&&Date.now()<end){page=context.pages().find(p=>p.url().endsWith('/app/index.html'));if(!page)await delay(100);}
  if(!page)throw Error('App window missing');
  const click=loc=>loc.evaluate(x=>x.click());
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.waitForFunction(()=>document.body?.dataset.ready==='true');
  await click(page.locator('#open-workspace'));await click(page.locator('[data-home-kind="bots"]'));
  const add=page.locator('#add-new-npc'); await add.waitFor({state:'visible'}); await click(add);
  await click(page.locator('#clone-source-bot'));
  await page.locator('#edit-name').fill('Aid test guard');
  await click(page.locator('#npc-tab-behavior'));
  const setting=page.locator('#behavior-offerMeds');
  assert.equal(await setting.isVisible(),false);
  await click(page.locator('#behavior-enabled'));
  assert.equal(await setting.isVisible(),true); assert.equal(await setting.isChecked(),false);
  await click(setting); assert.equal(await setting.isChecked(),true);
  await click(page.locator('#save-generation'));
  await page.waitForFunction(()=>document.querySelector('#draft-state')?.textContent.startsWith('SAVED')||!document.querySelector('#editor-error')?.hidden);
  if(await page.locator('#editor-error').isVisible())throw Error(await page.locator('#editor-error').innerText());
  const content=JSON.parse(await fs.readFile(path.join(fixture.modPath,'content/generations.json'),'utf8'));
  assert.equal(content.bots[0].behavior.offerMeds,true);
  assert.equal(await setting.isChecked(),true);
  const manifest=JSON.parse(await fs.readFile(path.join(fixture.modPath,'loader-manifest.json'),'utf8'));
  const binary=await fs.readFile(path.join(fixture.installation,'BepInEx/plugins/SPT-Generation/SPT.Generation.Client.dll'));
  assert.equal(require('node:crypto').createHash('sha256').update(binary).digest('hex'),manifest.client.sha256);
  assert.ok(binary.includes(Buffer.from('BindFriendlyAid')));assert.deepEqual(errors,[]);
  console.log('PASS npm start: Character Workshop aid toggle opt-in, save, and matching client companion installed on fixture.');
 }finally{
  if(browser){const cdp=await browser.newBrowserCDPSession().catch(()=>null);if(cdp)await cdp.send('Browser.close').catch(()=>{});await browser.close().catch(()=>{});}
  if(task.exitCode===null){await Promise.race([new Promise(resolve=>task.once('exit',resolve)),delay(3000)]);if(task.exitCode===null)task.kill();}
 }
})().catch(e=>{console.error(e);process.exitCode=1;});

