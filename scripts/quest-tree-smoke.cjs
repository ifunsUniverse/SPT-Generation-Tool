const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function run() {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1120, height: 760 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      const traderId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
      const quests = [
        { id: 'bbbbbbbbbbbbbbbbbbbbbbbb', name: 'A Quiet Delivery', traderId, previousQuestId: '', objectives: [{ type: 'survive' }] },
        { id: 'cccccccccccccccccccccccc', name: 'Loose Ends', traderId, previousQuestId: '', objectives: [{ type: 'survive' }] },
        { id: 'dddddddddddddddddddddddd', name: 'A Favor Returned', traderId, previousQuestId: '', objectives: [{ type: 'survive' }] }
      ];
      quests.push({ id: 'eeeeeeeeeeeeeeeeeeeeeeee', name: 'First Contact', traderId: 'ffffffffffffffffffffffff', previousQuestId: '', objectives: [{type:'survive'}] }); let revision = 2, layout = JSON.parse(localStorage.getItem('quest-tree-smoke-layout') || '{"nodes":{}}');
      window.questTree = {
        data: async () => ({ ok: true, revision, quests: structuredClone(quests), traders: [{ id: traderId, nickname: 'Nolan Blackwood' }, { id: 'ffffffffffffffffffffffff', nickname: 'Mercer' }], nativeTraders: [], nativeQuests: [] }),
        layout: async value => { if (value) { layout = structuredClone(value); localStorage.setItem('quest-tree-smoke-layout', JSON.stringify(layout)); } return { ok: true, layout: structuredClone(layout) }; },
        prerequisite: async input => { if (input.expectedDocumentRevision !== revision) return { ok: false, message: 'Revision conflict' }; const quest = quests.find(q => q.id === input.questId); quest.previousQuestId = input.previousQuestId; revision++; return { ok: true, revision, quests: structuredClone(quests) }; },
        edit: async () => ({ ok: true }),
        onContext: callback => { window.setTraderContext = callback; },
        onRefresh: () => {}
      };
    });
    await page.goto(pathToFileURL(path.join(__dirname, '..', 'app', 'quest-tree.html')).href);
    await page.evaluate(() => window.setTraderContext('aaaaaaaaaaaaaaaaaaaaaaaa'));
    await page.waitForFunction(() => document.querySelectorAll('.tree-node').length === 3, null, { timeout: 5000 }).catch(async error => { throw new Error(`${error.message}; page errors: ${errors.join(' | ')}; status: ${await page.locator('#tree-message').innerText()}; details: ${JSON.stringify(await page.evaluate(() => ({ count: document.querySelectorAll('.tree-node').length, html: document.querySelector('#tree-nodes')?.innerHTML, mock: !!window.questTree, data: window.questTree?.data ? 'yes' : 'no' })))}`); });
    await page.getByRole('button', { name: 'Prerequisite output for A Quiet Delivery' }).dragTo(page.getByRole('button', { name: 'Prerequisite input for Loose Ends' }));
    await page.waitForFunction(() => document.querySelectorAll('.tree-wire:not(.draft)').length === 1);
    await page.getByRole('button', { name: 'Prerequisite output for A Quiet Delivery' }).dragTo(page.getByRole('button', { name: 'Prerequisite input for A Favor Returned' }));
    await page.waitForFunction(() => document.querySelectorAll('.tree-wire:not(.draft)').length === 2);
    assert.match(await page.locator('#tree-count').innerText(), /2 connections/);
    await page.getByRole('button', { name: 'Prerequisite output for A Favor Returned' }).dragTo(page.getByRole('button', { name: 'Prerequisite input for Loose Ends' }));
    assert.match(await page.locator('#tree-message').innerText(), /already has a prerequisite/i);
    assert.equal(await page.locator('.tree-wire:not(.draft)').count(), 2);
    await page.getByRole('button', { name: 'Prerequisite output for A Quiet Delivery' }).dragTo(page.locator('#tree-canvas'), { targetPosition: { x: 20, y: 20 } });
    assert.equal(await page.locator('.tree-wire.draft').count(), 0);
    await page.getByRole('button', { name: 'Prerequisite input for A Favor Returned' }).dragTo(page.locator('#tree-canvas'), { targetPosition: { x: 20, y: 20 } });
    await page.waitForFunction(() => document.querySelectorAll('.tree-wire:not(.draft)').length === 1);
    await page.getByRole('button', { name: 'Prerequisite output for Loose Ends' }).dragTo(page.getByRole('button', { name: 'Prerequisite input for A Quiet Delivery' }));
    assert.match(await page.locator('#tree-message').innerText(), /cycle/i);
    assert.equal(await page.locator('.tree-wire:not(.draft)').count(), 1);
    await page.getByRole('button', { name: 'Validate' }).click();
    assert.match(await page.locator('#tree-message').innerText(), /No quest relationship errors/);
    await page.getByRole('button', { name: 'Auto layout' }).click();
    await page.waitForFunction(() => document.querySelector('#tree-message').textContent === 'Graph layout saved');
    await page.getByRole('button',{name:'Zoom in',exact:true}).click();
    const zoom=await page.locator('#tree-zoom').innerText();
    await page.getByRole('button',{name:'Zoom out',exact:true}).click();
    assert.notEqual(await page.locator('#tree-zoom').innerText(),zoom);
    const graph=page.locator('#tree-world');
    const before=await graph.getAttribute('style');
    const canvas=await page.locator('#tree-canvas').boundingBox();
    await page.mouse.move(canvas.x+35,canvas.y+35);await page.mouse.down();await page.mouse.move(canvas.x+58,canvas.y+61);await page.mouse.up();
    assert.notEqual(await graph.getAttribute('style'),before);
    await page.getByRole('button',{name:'Fit view',exact:true}).click();
    await page.getByRole('searchbox',{name:'Find a quest'}).fill('Loose Ends');
    await page.getByRole('button',{name:'Fit view',exact:true}).click();
    const toggle=page.getByRole('button',{name:'Hide details'});
    const openHeight=(await page.locator('#tree-canvas').boundingBox()).height;
    await toggle.click();
    assert.ok((await page.locator('#tree-canvas').boundingBox()).height>openHeight);
    assert.equal(await page.locator('#tree-inspector-content').isVisible(),false);
    await page.getByRole('button',{name:'Show details'}).click();
    assert.equal(await page.locator('#tree-inspector-content').isVisible(),true);
    await page.setViewportSize({width:1920,height:1032});await page.getByRole('button',{name:'Fit view',exact:true}).click();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.getByRole('button',{name:'Hide details'}).click();
    await page.getByRole('button',{name:'Fit view',exact:true}).click();
    await page.getByRole('button',{name:'Show details'}).click();
    await page.getByRole('button', { name: '+ Chapter group' }).click();
    assert.equal(await page.locator('.tree-group').count(), 1);
    await page.locator('#tree-group-name').fill('Chapter One');
    await page.getByRole('button', { name: 'Apply chapter details' }).click();
    assert.equal(await page.locator('.tree-group-head').innerText(), 'Chapter One');
    await page.waitForFunction(() => document.querySelector('#tree-message').textContent === 'Graph layout saved');
    await page.reload();
    await page.evaluate(() => window.setTraderContext('aaaaaaaaaaaaaaaaaaaaaaaa'));
    await page.waitForFunction(() => document.querySelector('.tree-group-head')?.textContent === 'Chapter One');
    assert.equal(await page.locator('.tree-node').count(), 3);
    await page.setViewportSize({ width: 1120, height: 760 });
    await page.evaluate(() => window.setTraderContext('ffffffffffffffffffffffff'));
    await page.getByRole('searchbox',{name:'Find a quest'}).fill('');
    const centered=await page.evaluate(() => {
      const c=document.querySelector('#tree-canvas').getBoundingClientRect(), n=document.querySelector('.tree-node').getBoundingClientRect();
      return Math.abs(c.x+c.width/2-n.x-n.width/2)<4 && Math.abs(c.y+c.height/2-n.y-n.height/2)<4;
    });
    assert.equal(centered,true);
    assert.deepEqual(errors, []);
    console.log('Quest Tree rendered, linked quests, validated, and persisted chapters and layout.');
  } finally { await browser.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });