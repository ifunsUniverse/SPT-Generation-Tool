const {_electron:electron}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const {createSettingsStore}=require('../electron/services/settings.cjs');
async function run(){
  const root=path.resolve('.test-output/real-bot-preview');await createSettingsStore(root).save('E:\\SPT 4.1.X');
  const env={...process.env,SPT_GEN_TEST_DATA:root};delete env.ELECTRON_RUN_AS_NODE;
  const launch=process.argv.includes('--packaged')?{executablePath:path.resolve('release/win-unpacked/SPT Generation Tool.exe'),args:[]}:{args:['.']};
  const app=await electron.launch({...launch,env,timeout:30000});const errors=[];
  try{
    const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));
    await page.waitForFunction(()=>document.body.dataset.ready==='true');await page.locator('#open-workspace').click();if(await page.locator('#add-new-npc').isVisible())await page.locator('#add-new-npc').click();if(await page.locator('#add-new-npc').isVisible())await page.locator('#add-new-npc').click();await page.locator('#clone-source-bot').click();
    await page.locator('#edit-name').fill('Cross-faction clothing NPC');await page.locator('#npc-tab-appearance').click();
    const data=await page.evaluate(()=>window.spt.getWorkspace());assert.equal(data.catalog.clothing.filter(c=>c.part==='body').length,149);assert.equal(data.catalog.clothing.filter(c=>c.part==='feet').length,110);assert.equal(data.catalog.clothing.filter(c=>c.part==='hands').length,99);
    const ready=()=>page.waitForFunction(()=>document.querySelector('#bot-character-canvas')?.dataset.loaded==='true',null,{timeout:120000});await ready();
    const canvas=await page.locator('#bot-character-canvas canvas').elementHandle();
    await page.locator('#clothing-search').fill('5cc0858d14c02e000c6bea66');await page.locator('[data-clothing="5cc0858d14c02e000c6bea66"]').click();await ready();
    assert.equal(Number(await page.locator('#bot-character-canvas').getAttribute('data-rigid-attachments')),0,'Appearance preview must hide gear');
    await page.locator('.wardrobe-part[data-part="feet"]').click();await page.locator('#clothing-search').fill('5cde95ef7d6c8b04713c4f2d');await page.locator('[data-clothing="5cde95ef7d6c8b04713c4f2d"]').click();await ready();
    assert.equal(await page.evaluate(el=>el.isConnected,canvas),true,'Clothing changes retain the viewport');
    await page.locator('#clothing-search').fill('');
    await page.screenshot({path:path.resolve('.test-output/appearance-preview.png'),fullPage:true});
    await page.locator('#npc-tab-identity').click();await ready();await page.locator('#npc-tab-appearance').click();await ready();
    assert.match(await page.locator('#wardrobe-summary').innerText(),/standard/i);
    await page.getByRole('button',{name:'Reset to base clothing',exact:true}).click();await ready();assert.match(await page.locator('#wardrobe-summary').innerText(),/Inherited/);
    assert.deepEqual(errors,[]);console.log('PASS: complete wardrobe is available to a Scav; BEAR top and USEC bottoms render live, gear is hidden, viewport is retained, draft survives tabs, and reset restores inherited clothing.');
  }finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
