const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const { createServer } = require('node:net');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { contentFixture } = require('../tests/content-fixtures.cjs');
const root=path.resolve(__dirname,'..');
async function port() {
  const listener=createServer();
  await new Promise(resolve=>listener.listen(0,'127.0.0.1',resolve));
  const result=listener.address().port;
  await new Promise(resolve=>listener.close(resolve));
  return result;
}
async function launch(fixture, force, expected) {
  const p=await port(), host='http://127.0.0.1:'+p;
  const env={...process.env,SPT_GEN_TEST_DATA:path.join(fixture.root,'settings'),SPT_GEN_TEST_HIDDEN:'1'};
  delete env.ELECTRON_RUN_AS_NODE;
  const npm=process.env.SPT_NPM_CLI||path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
  const task=spawn(process.execPath,[npm,'start','--','--remote-debugging-port='+p,...(force?['--tutorial']:[])],{cwd:root,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  let browser,log='';
  task.stdout.on('data',d=>log+=d);task.stderr.on('data',d=>log+=d);
  try {
    for(let n=0;n<100&&!browser;n++){
      if(task.exitCode!==null)throw Error(log);
      try{if((await fetch(host+'/json/version')).ok) browser=await chromium.connectOverCDP(host);}catch{}
      if(!browser)await new Promise(r=>setTimeout(r,150));
    }
    assert.ok(browser,log);
    const page=browser.contexts()[0].pages()[0];
    await page.waitForFunction(()=>document.body?.dataset.ready==='true');
    await page.locator('#generator-tour').waitFor({state:expected?'visible':'hidden'});
    if(expected){
      assert.match(await page.locator('#tour-title').innerText(),/Connect/);
      await page.locator('#tour-skip').evaluate(b=>b.click());
      assert.equal(await page.evaluate(()=>localStorage.getItem('generator-tour-v1')),'skipped');
    }
  } finally {
    if(browser){
      const cdp=await browser.newBrowserCDPSession().catch(()=>null);
      if(cdp)await cdp.send('Browser.close').catch(()=>{});
      await browser.close().catch(()=>{});
    }
    if(task.exitCode===null){
      await Promise.race([new Promise(r=>task.once('exit',r)),new Promise(r=>setTimeout(r,2000))]);
      if(task.exitCode===null)task.kill();
    }
  }
}
(async()=>{
  const fixture=await contentFixture(true);
  await launch(fixture,false,true);
  await launch(fixture,false,true);
  await launch(fixture,true,true);
  await assert.rejects(fs.access(fixture.modPath),{code:'ENOENT'});
  console.log('PASS: npm start reopens the tour on each launch even after Exit; no mod files written.');
})().catch(e=>{console.error(e);process.exitCode=1;});
