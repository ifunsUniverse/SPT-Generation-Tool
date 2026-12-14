const {_electron:electron}=require('playwright'),path=require('node:path'),fs=require('node:fs/promises'),assert=require('node:assert/strict');
const {contentFixture}=require('../tests/content-fixtures.cjs');
(async()=>{
 const f=await contentFixture(true);
 const core=path.join(f.installation,'BepInEx','core');await fs.mkdir(core,{recursive:true});await fs.writeFile(path.join(core,'BepInEx.dll'),'fixture marker');
 const out=path.resolve('docs/v1-tutorial-images');await fs.mkdir(out,{recursive:true});
 const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
 const exe=path.resolve(process.env.SPT_V1_EXE||'release/v1-rc2/win-unpacked/SPT Generation Tool.exe');
 const app=await electron.launch({executablePath:exe,args:['--user-data-dir='+path.join(f.root,'settings')],env});
 try {
 const p=await app.firstWindow(), errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.waitForFunction(()=>document.body?.dataset.ready==='true');
 const setup=await p.evaluate(()=>spt.getSetup());assert.equal(setup.installation.rootPath,f.installation);assert.equal(setup.features.storyEncounters,false);
 const capture=async(name,locator)=>{await (locator||p).screenshot({path:path.join(out,name+'.png'),animations:'disabled',mask:[p.locator('#gallery-folder-text')],maskColor:'#29352f'});};
 await p.locator('#gallery-folder').click();
 await p.locator('#directory').fill('C:\\Games\\SPT');
 await capture('01-folder',p.locator('#folder-dialog'));
 await p.locator('#cancel-folder').click();
 await p.waitForFunction(()=>document.getElementById('home-companion')?.dataset.state==='missing');
 await capture('02-companion');
 await p.locator('#home-companion-install').click();
 await p.waitForFunction(()=>document.getElementById('home-companion')?.dataset.state==='ready');
 if (!await p.locator('#generator-tour').isVisible()) await p.locator('#tour-launch').click();
 await p.locator('#generator-tour').waitFor();
 await capture('00-guided-tutorial');
 await p.locator('#tour-skip').click();
 await p.locator('[data-home-kind="items"]').click();
 await p.locator('.item-stash-browser').waitFor();
 await capture('03-item-workshop');
 for(const [kind,selector,name] of [['bots','.npc-directory','04-character-workshop'],['traders','.trader-gallery','05-trader-gen'],['raid','.raid-workspace','06-raid-editor'],['zones','.zone-workspace-panel','07-wtt-zone-system']]){
 await p.locator('[data-trader-nav="'+kind+'"]').click();
 await p.locator(selector).first().waitFor();
 await capture(name);
 }
 assert.deepEqual(errors,[]);
 console.log('PASS: eight real packaged Electron screenshots against a disposable catalog');
 }finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
})().catch(e=>{console.error(e);process.exitCode=1});
