const { _electron: electron }=require('playwright');
const {contentFixture,BANDAGE}=require('../tests/content-fixtures.cjs');
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs/promises');
async function run(){
 const f=await contentFixture(true);await f.service.install();
 const folder=path.join(f.root,'tradergen-sample');await fs.mkdir(folder);
 const id='817650292926aaa109b6d301';
 const portraitSource=process.env.SPT_GEN_TEST_TRADER_PORTRAIT;
 if(portraitSource){await fs.mkdir(path.join(folder,'assets')); await fs.copyFile(portraitSource,path.join(folder,'assets','avatar.jpg'));}
 await fs.writeFile(path.join(folder,'trader.json'),JSON.stringify({id,fullName:'Imported Trader',nickname:'Imported',avatar:portraitSource?'assets/avatar.jpg':undefined,currency:'RUB',location:'Customs',refreshTimeMin:1800,assort:[{itemTpl:BANDAGE,price:1000,loyaltyLevel:1,stock:50}]}));
 await fs.writeFile(path.join(folder,'quests.json'),JSON.stringify({storyQuests:[{name:'Source Quest'}]}));
 const env={...process.env,SPT_GEN_TEST_DATA:path.join(f.root,'settings'),SPT_GEN_TEST_HIDDEN:'1'};delete env.ELECTRON_RUN_AS_NODE;
 const app=await electron.launch({args:['.'],cwd:path.join(__dirname,'..'),env});
 try {
  const main=await app.firstWindow();main.setDefaultTimeout(9000);
  const errors=[];main.on('pageerror',e=>errors.push(e.message));
  await main.waitForFunction(()=>document.body?.dataset.ready==='true');
  await app.evaluate(({dialog},folder)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[folder]});},folder);
  await main.locator('[data-home-kind="traders"]').click();
  await main.getByRole('button',{name:'Import TraderGen pack',exact:true}).click();
  const review=main.getByRole('dialog',{name:'Review TraderGen import'});
  await review.getByText(/1 of 1 offers/).waitFor();
  await review.getByText('1 story quests remain in the source pack').waitFor();
  await review.getByRole('button',{name:'Open trader draft'}).click();
  assert.equal(await main.locator('#edit-name').inputValue(),'Imported Trader');
  const file=path.join(f.modPath,'content','generations.json');
  assert.equal(JSON.parse(await fs.readFile(file,'utf8')).traders.length,0);
  await main.getByRole('button',{name:'Create Trader',exact:true}).click();
  await main.waitForFunction(()=>document.querySelector('#draft-state')?.textContent.startsWith('SAVED'));
  const saved=JSON.parse(await fs.readFile(file,'utf8'));
  if(portraitSource) assert.match(saved.traders[0].portrait,/^data:image\/jpeg;base64,/);
  assert.equal(saved.traders[0].id,id);assert.equal(saved.traders[0].offers[0].stock,50);assert.deepEqual(errors,[]);
  console.log('PASS: Trader library → Import TraderGen pack → review → unsaved draft → explicit save, via the real Electron app.');
 }finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
