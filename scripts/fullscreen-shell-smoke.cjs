// Kyle uses the app maximized. Test the native window first, then wide renderer sizes.
const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { contentFixture, write, BANDAGE } = require('../tests/content-fixtures.cjs');

async function run() {
  const cwd = path.resolve(__dirname, '..');
  const fixture = await contentFixture(true);
  for (let i = 1; i <= 360; i++) {
    const id = i.toString(16).padStart(24, '0');
    const name = 'Grid sample ' + i;
    fixture.items[id] = {...fixture.items[BANDAGE], _id:id, _name:name, _props:{...fixture.items[BANDAGE]._props, Name:name, ShortName:name}};
  }
  await write(path.join(fixture.db,'templates','items.json'), fixture.items);
  await write(path.join(fixture.db,'templates','handbook.json'), {
    Categories:[{Id:'54009119af1c881c07000029'}],
    Items:Object.keys(fixture.items).map(Id=>({Id,ParentId:'54009119af1c881c07000029',Price:1000}))
  });
  await fixture.service.install();
  const rosterNames = ['Ash Walker', 'Birch Surveyor', 'Cedar Runner', 'Flint Scout', 'Harbor Lookout', 'Slate Courier'];
  for (const [index, name] of rosterNames.entries()) {
    const definition = (await fixture.service.draft('bots')).definition;
    await fixture.service.save({kind:'bots', definition:{...definition,name},expectedDocumentRevision:index});
  }
  const env = {...process.env, SPT_GEN_TEST_DATA:path.join(fixture.root,'settings'), SPT_GEN_TEST_HIDDEN:'1'};
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({args:['.'], cwd, env});
  const failures = [], errors = [], screenshots = process.env.SPT_FULLSCREEN_SHOTS;
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(8000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.waitForFunction(()=>document.body?.dataset.ready==='true');
    const native = await app.evaluate(({BrowserWindow,screen})=>{
      const w=BrowserWindow.getAllWindows()[0], d=screen.getDisplayMatching(w.getBounds());
      return {workArea:d.workArea, display:d.bounds, scale:d.scaleFactor};
    });
    await page.locator('#maximize').click();
    await new Promise(resolve=>setTimeout(resolve,250));
    const maximized = await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isMaximized());
    assert.ok(maximized, 'The native Maximize button must maximize the window');
    console.log('Native maximize:', JSON.stringify({...native,maximized,viewport:await page.evaluate(()=>[innerWidth,innerHeight])}));
    const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    const probe = async (label, selectors=[], {dialog=false, grid=false}={}) => {
      await pause(90);
      const r=await page.evaluate(({selectors,dialog,grid})=>{
        const issues=[], box=e=>e.getBoundingClientRect(), el=s=>document.querySelector(s);
        const contains=(outer,inner)=>outer.left<=inner.left+2&&outer.top<=inner.top+2&&outer.right>=inner.right-2&&outer.bottom>=inner.bottom-2;
        const win={left:0,top:0,right:innerWidth,bottom:innerHeight};
        const root=document.documentElement, footer=box(el('.statusbar')), bar=box(el('.titlebar'));
        const content={...win,top:bar.bottom,bottom:footer.top};
        if(root.scrollWidth>innerWidth+2||root.scrollHeight>innerHeight+2) issues.push('document scrolls '+root.scrollWidth+'x'+root.scrollHeight);
        if(footer.height<10||!contains(win,footer)||Math.abs(footer.bottom-innerHeight)>2) issues.push('footer misplaced '+JSON.stringify(footer.toJSON()));
        if(!contains(win,bar))issues.push('titlebar outside window');
        for(const selector of selectors) {
          const e=el(selector), b=e&&box(e);
          if(!b||b.width<1||b.height<1){issues.push('missing or hidden '+selector);continue;}
          if(!contains(dialog?win:content,b)) issues.push('outside usable area '+selector+' '+[b.x,b.y,b.width,b.height].map(Math.round).join(','));
          for(let p=e.parentElement;p&&p!==document.body;p=p.parentElement) {
            const style=getComputedStyle(p), pb=box(p);
            if (['hidden','clip'].includes(style.overflowY)&&(b.top<pb.top-2||b.bottom>pb.bottom+2)) {issues.push(selector+' vertically clipped by '+(p.id||p.className));break;}
          }
        }
        if(grid) {
          const g=el('.stash-grid'), v=g.parentElement, gb=box(g), t=[...g.querySelectorAll('.stash-item[data-grid-y="0"]')];
          const right=Math.max(0,...t.map(e=>box(e).right-gb.left));
          if(Math.abs(v.clientWidth-right)>2||v.scrollWidth>v.clientWidth+2)issues.push('item grid incomplete '+right+'/'+v.clientWidth);
          if(!t.length || t.some(e=>Math.abs(box(e).width/+e.dataset.gridW-box(e).height/+e.dataset.gridH)>.05))issues.push('non-square inventory cells');
        }
        return {issues,width:innerWidth,height:innerHeight};
      },{selectors,dialog,grid});
      const id=r.width+'x'+r.height+' '+label;
      console.log((r.issues.length?'FAIL ':'PASS ')+id+(r.issues.length?' '+r.issues.join('; '):''));
      failures.push(...r.issues.map(x=>id+': '+x));
      if(screenshots){await fs.mkdir(screenshots,{recursive:true});await page.screenshot({path:path.join(screenshots,id.replace(/[^a-z0-9 -]/gi,'')+'.png'),timeout:5000});}
    };
    const q=s=>page.locator(s).first();
    const click=s=>q(s).click();
    const nav=async (kind,selector)=>{await click('[data-trader-nav="'+kind+'"]');await q(selector).waitFor();};
    const cats='.stash-category[data-category=""]';
    const catalog=async()=>{await click(cats);await page.waitForFunction(()=>document.querySelectorAll('.stash-item').length>=96);};
    const titles=async(list, label)=>{for(const name of list){const tab=page.getByRole('tab',{name,exact:true});await tab.click();assert.equal(await tab.getAttribute('aria-selected'),'true');await probe(label+' '+name,['#save-generation']);}};
    const audit=async()=>{
      await q('#picker-title').waitFor();
      await probe('Launch Gallery',['#picker-title',...['traders','items','bots','raid','zones'].map(k=>'[data-home-kind="'+k+'"]')]);
      await click('#gallery-folder');
      await probe('SPT folder dialog',['#folder-dialog','#directory','#browse','#cancel-folder','#save'],{dialog:true});
      await click('#cancel-folder');
      await click('[data-home-kind="items"]');
      await q('#item-catalog-search').waitFor();
      await catalog();
      await probe('Item Catalog',['.workshop-shell-nav [aria-current=page]','.item-stash-heading','#item-catalog-search','.stash-viewport','.stash-info'],{grid:true});
      await click('#item-saved-tab');
      await probe('My Items',['#item-saved-tab','#item-catalog-search','.stash-viewport']);
      await click('#item-native-tab');
      await q('#item-catalog-search').fill('Bandage');
      const bandage=q('[data-catalog-item="'+BANDAGE+'"]');
      await bandage.waitFor();
      await bandage.click();
      await q('.stash-source-dialog[open]').waitFor();
      await probe('Clone item dialog',['.stash-source-dialog[open]'],{dialog:true});
      await page.getByRole('button',{name:'Clone this item',exact:true}).click();
      await page.getByRole('tab',{name:'Inspect & Edit',exact:true}).waitFor();
      assert.equal(await page.locator('#item-panel-loot').evaluate(e=>e.childElementCount),0,'Native loot tab is not loaded during Identity');
      await titles(['Inspect & Edit','Model & Appearance','Economy & Distribution','Loot Pool Distribution'],'Item editor');
      assert.ok(await page.locator('#item-panel-loot').evaluate(e=>e.childElementCount>0),'Opening Loot mounts the distribution controls');
      await nav('bots','.npc-gallery');
      await probe('Character Workshop',['.workshop-shell-nav [aria-current=page]','#add-new-npc','#tab-encounters','#npc-gallery-search','.npc-gallery-card-wrap']);
      assert.equal(await page.locator('.npc-gallery-card-wrap:visible').count(),rosterNames.length);
      await q('#npc-gallery-search').fill('Slate Courier');
      assert.equal(await page.locator('.npc-gallery-card-wrap:visible').count(),1);
      await q('#npc-gallery-search').fill('missing character test');
      assert.equal(await page.locator('.npc-gallery-card-wrap:visible').count(),0);
      await q('#npc-gallery-search').fill('');
      await click('#tab-encounters');
      await page.waitForFunction(()=>document.querySelector('#generation-workspace').dataset.kind==='encounters');
      await q('.encounter-dossier').waitFor();
      await probe('Story Encounters',['#tab-encounters','.encounter-hero','.encounter-create','[aria-label="Search case files"]','.encounter-route-grid']);
      assert.equal(await page.locator('.encounter-route-card').count(),4);
      await click('.encounter-create');
      await q('.story-encounter-editor').waitFor();
      await probe('Story Encounter Editor',['.encounter-return','#save-generation','.encounter-editor-body','#edit-trigger-item','.encounter-hunt-grid']);
      assert.equal(await page.locator('.encounter-stage').count(),3);
      await click('.encounter-return');
      await q('.encounter-dossier').waitFor();
      await click('#tab-bots');
      await q('.npc-directory').waitFor();
      assert.equal(await page.locator('#character-sections').count(),1);
      await click('#add-new-npc'); await click('#clone-source-bot');
      await titles(['Identity','Appearance','Equipment','Health','Behavior','Followers','Deployment'],'Character editor');
      await nav('traders','.trader-gallery');
      await probe('Trader Gen',['.workshop-shell-nav [aria-current=page]','.trader-gallery']);
      await page.getByRole('button',{name:'Add new trader'}).click();
      await titles(['General','Loyalty Levels','Assortment','Quests'],'Trader editor');
      await click('#trader-tab-assortment');
      await page.getByRole('button',{name:'+ Add offer',exact:true}).click();
      const offer=page.getByRole('dialog',{name:'Choose an item for this offer'});
      await offer.waitFor();
      await probe('Trader item picker',['.trader-item-dialog[open]'],{dialog:true});
      await offer.getByRole('button',{name:'Close'}).click();
      await nav('raid','.raid-landing');
      await probe('Raid Editor launcher',['.workshop-shell-nav [aria-current=page]','.raid-landing-pack-header','.raid-landing-advanced summary']);
      await click('.raid-landing-advanced summary');
      await probe('Raid cache options',['.raid-landing-advanced summary']);
      await nav('zones','.zone-workspace');
      await q('.zone-empty').waitFor();await probe('WTT Zone System',['.workshop-shell-nav [aria-current=page]','#zone-workspace-title','.zone-actions','.zone-filters','.zone-empty']);
      await nav('home','#picker-title');
    };
    async function populated() {
      const ids = require('node:crypto');
      const name='Factory inspection – long saved pack title for the full-screen audit';
      for(let i=0;i<14;i++){
        const points=i===0?Array.from({length:40},(_,j)=>({
          id:ids.randomUUID(),kind:'quest-zone',name:'Factory inspection zone '+String(j+1).padStart(2,'0'),
          sourceId:'',position:[j,0,j],rotation:[0,0,0],scale:[1,1,1],dimensions:[2,2,2],
          probability:100,enabled:true
        })):[];
        const pack={schemaVersion:1,id:ids.randomUUID(),mapId:'factory4_day',name:i===0?name:'Factory inspection pack '+i,points,groups:[],worldModifications:[],addedEnvironment:[]};
        const result=await page.evaluate(x=>window.spt.raidAutosaveDraft(x),pack);
        assert.equal(result.ok,true,result.message);
      }
      await click('[data-home-kind="raid"]');
      await q('.raid-landing-pack-header').waitFor();
      await probe('Saved raid packs',['.raid-landing-pack-header','.raid-landing-list']);
      await nav('zones','.zone-workspace');
      await q('.zone-row').waitFor();
      assert.equal(await page.locator('.zone-row').count(),40);
      await probe('Populated WTT Zone System',['#zone-workspace-title','.zone-filters','.zone-row']);
      const last=page.getByRole('switch',{name:'Factory inspection zone 40',exact:true});
      await last.scrollIntoViewIfNeeded();
      assert.ok(await last.evaluate(e=>{const b=e.getBoundingClientRect(),f=document.querySelector('.statusbar').getBoundingClientRect();return b.top>=0&&b.bottom<=f.top+2;}),'Last WTT zone is reachable above footer');
      const search=page.getByRole('searchbox',{name:'Search quest zones'});
      await search.fill('inspection zone 40');
      assert.equal(await page.locator('.zone-row').count(),1);
      await probe('Filtered WTT Zone System',['.zone-filters','.zone-row']);
      await nav('home','#picker-title');
    }

    await audit();
    for(const [width,height] of [[1920,1080],[2560,1440],[3440,1440],[3840,2160]]) {
      await page.setViewportSize({width,height});await page.reload();await page.waitForFunction(()=>document.body?.dataset.ready==='true');
      await audit();
    }
    await page.setViewportSize({width:native.workArea.width,height:native.workArea.height});await populated();
    assert.deepEqual(errors,[], 'Renderer errors');
    assert.deepEqual(failures,[], 'Fullscreen layout issues');
  } finally {
    await app.evaluate(({app})=>app.exit(0)).catch(()=>{});
    await app.close().catch(()=>{});
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
