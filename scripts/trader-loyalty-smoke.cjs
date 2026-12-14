const {chromium}=require('playwright');
const {spawn}=require('node:child_process');
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),net=require('node:net');
const {contentFixture}=require('../tests/content-fixtures.cjs');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const fixture=await contentFixture(true);await fixture.service.install();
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
  await click(page.locator('#open-workspace'));await click(page.locator('[data-home-kind="traders"]'));
  await click(page.getByRole('button',{name:'Add new trader'}));
  await page.locator('#edit-name').fill('Fixture Quartermaster');await page.locator('#edit-nickname').fill('Quartermaster');
  const save=async()=>{
   await click(page.locator('#save-generation'));
   await page.waitForFunction(()=>document.querySelector('.toast')?.textContent.includes('saved to the server')||!document.querySelector('#editor-error')?.hidden);
   const error=page.locator('#editor-error');if(await error.isVisible())throw Error(await error.innerText());
  };
  await click(page.locator('#trader-tab-loyalty'));
  const override='#edit-loyalty-2-';
  assert.equal(await page.locator(override+'minLevel').isDisabled(),true);
  await click(page.getByRole('button',{name:'Customize for loyalty level 2',exact:true}));
  const values={minLevel:16,minSalesSum:654321,minStanding:.27,buyPriceCoef:31,insurancePriceCoef:12};
  for(const [key,value] of Object.entries(values))await page.locator(override+key).fill(String(value));
  const revision=(await fixture.service.workspace()).document.revision;
  await save();
  let doc;
  for(let i=0;i<60;i++){doc=(await fixture.service.workspace()).document;if(doc.revision>revision)break;await delay(100);}
  const old=doc.traders[0];assert.deepEqual(old.loyaltyOverrides,{'2':values});
  await click(page.getByRole('button',{name:'Trader Browser'}));
  await click(page.getByRole('button',{name:'Edit Fixture Quartermaster',exact:true}));
  await click(page.locator('#trader-tab-loyalty'));
  for(const [key,value] of Object.entries(values))assert.equal(await page.locator(override+key).inputValue(),String(value));
  const output=path.join(root,'.test-output','trader-loyalty');await fs.mkdir(output,{recursive:true});await page.screenshot({path:path.join(output,'loyalty-editor.png')});
  await click(page.getByRole('button',{name:'Use base defaults for loyalty level 2',exact:true}));
  await save();let reset;
  for(let i=0;i<60;i++){reset=(await fixture.service.workspace()).document;if(reset.revision>doc.revision)break;await delay(100);}
  assert.equal(reset.traders[0].loyaltyOverrides,undefined);
  assert.equal(reset.traders[0].id,old.id);assert.deepEqual(errors,[]);
  console.log('PASS npm start: inherited settings, customize five fields, save, reopen, restore base defaults without changing trader ID.');
 }finally{
  if(browser){const cdp=await browser.newBrowserCDPSession().catch(()=>null);if(cdp)await cdp.send('Browser.close').catch(()=>{});await browser.close().catch(()=>{});}
  if(task.exitCode===null){await Promise.race([new Promise(resolve=>task.once('exit',resolve)),delay(3000)]);if(task.exitCode===null)task.kill();}
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
