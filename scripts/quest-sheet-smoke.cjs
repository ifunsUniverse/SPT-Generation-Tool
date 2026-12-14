const { _electron: electron }=require('playwright');
const {contentFixture}=require('../tests/content-fixtures.cjs');
const assert=require('node:assert/strict'), p=require('node:path'), fs=require('node:fs/promises');
(async()=>{
 const fixture=await contentFixture(true);await fixture.service.install();
 const t=(await fixture.service.draft('traders')).definition;Object.assign(t,{name:'Nolan Blackwood',nickname:'Nolan Blackwood'});
 await fixture.service.save({kind:'traders',definition:t,expectedDocumentRevision:0});
 const env={...process.env,SPT_GEN_TEST_DATA:p.join(fixture.root,'settings'),SPT_GEN_TEST_HIDDEN:'1'};delete env.ELECTRON_RUN_AS_NODE;
 const app=await electron.launch({args:['.'],cwd:process.cwd(),env});
 const errors=[];
 try{
  const page=await app.firstWindow();page.setDefaultTimeout(8000);page.on('pageerror',e=>errors.push(e.message));
  await page.waitForFunction(()=>document.body?.dataset.ready==='true');
  await page.locator('#maximize').click();
  assert.ok(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isMaximized()));
  await page.locator('[data-home-kind="traders"]').click();
  await page.getByRole('button',{name:'Edit Nolan Blackwood'}).click();
  await page.getByRole('tab',{name:'Quests',exact:true}).click();
  await page.getByRole('button',{name:'+ New Quest',exact:true}).click();
  await page.waitForFunction(id=>document.querySelector('#edit-traderId')?.value.includes(id),t.id);
  await page.locator('.quest-sheet-form').waitFor();
  const fit=async()=>{const m=await page.evaluate(()=>{
    const b=s=>document.querySelector(s).getBoundingClientRect().toJSON();
    return {w:innerWidth,h:innerHeight,full:document.documentElement.scrollWidth,hero:b('.q-hero'),body:b('.q-body'),footer:b('.editor-save-bar'),status:b('.statusbar'),save:b('#save-generation')};
   });assert.ok(m.full<=m.w&&m.body.height>170&&m.footer.bottom<=m.status.top+2&&m.save.bottom<=m.footer.bottom,JSON.stringify(m));return m;};
  await fit();
  assert.equal(await page.locator('.quest-sheet-form .editor-section').count(),4);
  assert.equal(await page.locator('.quest-step-button').count(),0);
  await page.getByRole('button',{name:'Create Quest',exact:true}).click();
  assert.equal(await page.locator('#edit-name').evaluate(e=>e.validity.valueMissing),true);
  await page.locator('#edit-name').fill('A Quiet Delivery');await page.locator('#edit-description').fill('Bring Nolan Blackwood a sealed package and get out safely.');

  assert.ok((await page.locator('#edit-traderId').inputValue()).includes(t.id));
  await page.locator('#edit-minLevel').fill('6');
  await page.getByRole('button',{name:'Undo',exact:true}).click();
  assert.equal(await page.locator('#edit-minLevel').inputValue(),'1');
  await page.getByRole('button',{name:'Redo',exact:true}).click();
  assert.equal(await page.locator('#edit-minLevel').inputValue(),'6');
  await page.locator('.q-jump a').filter({hasText:'Objectives'}).click();
  await page.getByRole('button',{name:'+ Add objective',exact:true}).click();
  await page.locator('select[id^="edit-type-"]').selectOption('survive');
  assert.equal(await page.locator('.q-jump a').filter({hasText:'Objectives'}).locator('.q-jump-count').textContent(),'1');


  await page.locator('#edit-rewardXp').fill('1200');await page.locator('#edit-rewardRoubles').fill('15000');await page.locator('#edit-rewardStanding').fill('0.03');
  await fit();
  for(const [width,height] of [[2560,1440],[3440,1440],[1366,768]]){
    await page.setViewportSize({width,height});await fit();
  }
  await page.getByRole('button',{name:'Create Quest',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#draft-state')?.textContent.startsWith('SAVED'));
  await page.locator('.quest-sheet-form').getByRole('heading',{name:'Edit quest',exact:true}).waitFor();
  await fit();
  const doc=JSON.parse(await fs.readFile(p.join(fixture.modPath,'content','generations.json'),'utf8'));
  assert.equal(doc.quests[0].name,'A Quiet Delivery');assert.equal(doc.quests[0].traderId,t.id);assert.equal(doc.quests[0].rewardXp,1200);assert.deepEqual(errors,[]);
  await page.getByRole('button',{name:/Back to Nolan Blackwood/}).click();
  assert.equal(await page.locator('#trader-tab-quests').getAttribute('aria-selected'),'true');
  await page.locator('.trader-quest-open').filter({hasText:'A Quiet Delivery'}).click();
  await page.locator('.quest-sheet-form').getByRole('heading',{name:'Edit quest',exact:true}).waitFor();
  assert.equal(await page.locator('.quest-step-button').count(),0);
  assert.equal(await page.locator('#edit-name').inputValue(),'A Quiet Delivery');
  await page.locator('#edit-rewardXp').fill('1800');
  await page.getByRole('button',{name:'Save Quest',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#draft-state')?.textContent.startsWith('SAVED'));
  assert.equal(await page.locator('.quest-sheet-form').count(),1);
  const edited=JSON.parse(await fs.readFile(p.join(fixture.modPath,'content','generations.json'),'utf8'));
  assert.equal(edited.quests.length,1);
  assert.equal(edited.quests[0].id,doc.quests[0].id);
  assert.equal(edited.quests[0].revision,doc.quests[0].revision+1);
  assert.equal(edited.quests[0].rewardXp,1800);
  assert.deepEqual(errors,[]);
  console.log('PASS: real New Quest route, 4 simultaneous sections, fixed footer at four sizes, created, reopened, and updated the same quest in the one-page editor.');
 }finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
})().catch(e=>{console.error(e);process.exitCode=1;});
