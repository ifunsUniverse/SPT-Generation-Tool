
const { chromium } = require('playwright'), { spawn } = require('node:child_process');
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path'), net = require('node:net');
const {contentFixture} = require('../tests/content-fixtures.cjs');
const root=path.resolve(__dirname,'..'), debugPort=47962, unityPort=47963;
const delay=ms=>new Promise(r=>setTimeout(r,ms));
function viewer(input) {return new Promise((resolve,reject)=>{
 const s=net.connect(unityPort,'127.0.0.1'); let b='';
 s.setTimeout(3000,()=>s.destroy(new Error('Unity timed out'))); s.on('error',reject);
 s.on('connect',()=>s.write(JSON.stringify(input)+'\n'));
 s.on('data',x=>{b+=x;if(b.includes('\n')){s.destroy();try{resolve(JSON.parse(b.split('\n')[0]));}catch(e){reject(e);}}});
});}
async function wait(fn,ms=30000){const end=Date.now()+ms;let last; while(Date.now()<end){try{const r=await fn();if(r)return r;}catch(e){last=e;}await delay(150);}throw last||Error('Wait timed out');}
(async()=>{
 const fixture=await contentFixture(true);
 const env={...process.env, SPT_GEN_TEST_HIDDEN:'1', SPT_GEN_TEST_DATA:path.join(fixture.root,'settings'), SPT_RAID_VIEWER_PORT:String(unityPort)};
 delete env.ELECTRON_RUN_AS_NODE;
 const npm=process.env.SPT_NPM_CLI || path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
 const task=spawn(process.execPath,[npm,'start','--','--remote-debugging-port='+debugPort],{cwd:root,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
 const log=[]; task.stdout.on('data',d=>log.push(d));task.stderr.on('data',d=>log.push(d));
 let browser;
 try {
   const host='http://127.0.0.1:'+debugPort;
   await wait(async()=>{if(task.exitCode!==null) throw Error(Buffer.concat(log).toString());return (await fetch(host+'/json/version')).ok;});
   browser=await chromium.connectOverCDP(host); const context=browser.contexts()[0];
   const page=await wait(()=>context.pages().find(p=>p.url().endsWith('/app/index.html')));
   await page.waitForFunction(()=>document.body?.dataset.ready==='true');
   await page.locator('#open-workspace').evaluate(button=>button.click());
   await page.locator('[data-workspace-shortcut="raid"]').evaluate(button=>button.click());
   await page.locator('button[aria-label="Launch Map Editor"]').evaluate(button=>button.click());
   const status=await wait(async()=>{const r=await viewer({action:'status'});return r.ok&&r.menuScreen==='main'&&r;});
   assert.equal(status.state,'idle');
   const binary=await fs.readFile(path.join(root,'raid-viewer-unity/Build/SPT-Raid-Viewer_Data/Managed/Assembly-CSharp.dll'));
   assert.ok(binary.includes(Buffer.from('Rolled once per raid for the entire object. Loot rolls are separate.','utf16le')));
   const launchLog=await fs.readFile(path.join(env.SPT_GEN_TEST_DATA,'raid-editor/raid-editor.log'),'utf8');
   assert.ok(launchLog.includes(path.join(root,'raid-viewer-unity','Build','SPT-Raid-Viewer.exe')));
   console.log('PASS: npm start launched the updated Unity viewer from the Raid Editor button.');
 } finally {
   if (browser) {
     const cdp=await browser.newBrowserCDPSession().catch(()=>null);
     if(cdp) await cdp.send('Browser.close').catch(()=>{});
     await browser.close().catch(()=>{});
   }
   if(task.exitCode===null) {
     await Promise.race([new Promise(resolve=>task.once('exit',resolve)),delay(3000)]);
     if(task.exitCode===null) task.kill();
   }
 }
})().catch(e=>{console.error(e);process.exitCode=1;});


