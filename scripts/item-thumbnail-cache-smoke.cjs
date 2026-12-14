
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1250, height: 760 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setContent('<style>#mount,.stash-viewport{width:1000px}.stash-viewport{height:400px;overflow:auto}.stash-grid{position:relative}.stash-item{position:absolute}.stash-item-icon img{width:20px}</style><div id="generation-workspace"><div id="workspace-description"></div><button id="refresh-workspace"></button><div id="companion-banner"><span id="companion-title"></span><button id="install-companion" hidden></button></div><main id="mount"></main></div>');
    await page.evaluate(() => {
      window.metrics = { bundles: [], native: [], renders: [], active: 0, peak: 0 };
      window.pending = new Map();
      const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a08sAAAAASUVORK5CYII=';
      window.spt = {
        async getItemBundle(asset) {
          metrics.bundles.push(asset.sha256);
          metrics.active++;
          metrics.peak = Math.max(metrics.active, metrics.peak);
          await new Promise(resolve => pending.set(asset.sha256, resolve));
          metrics.active--;
          return { ok: true, preview: asset.sha256 };
        },
        async getItemIcons(ids) {
          metrics.native.push(...ids);
          return { ok: true, icons: ids.map(id => ({ id, dataUrl, source: 'item' })) };
        }
      };
      let painting = false;
      window.createCharacterViewer = () => ({
        setPlaying() {}, standUpright() {}, dispose() {},
        async show(preview) {
          if (painting) throw Error('two models shared a canvas');
          painting = true;
          await new Promise(resolve => requestAnimationFrame(resolve));
          metrics.renders.push(preview);
        },
        snapshotCatalogIcon({reference,backpack}) { if(!reference||!backpack)throw Error('the source icon or category did not reach the camera');painting = false; return {dataUrl,matched:true}; }
      });
      const native = [{ id: '5df8a4d786f77412672a1e3b', name: 'Native', width: 1, height: 1, browserCategories: ['backpacks'] }];
      window.demoItems = [
        { id: 'first', name: 'First edited item', cloneFrom: '5df8a4d786f77412672a1e3b', asset: { sha256: 'v1', prefab: 'a' } },
        { id: 'second', name: 'Second edited item', cloneFrom: '5df8a4d786f77412672a1e3b', asset: { sha256: 'v2', prefab: 'b' } },
        { id: 'plain', name: 'Normal clone', cloneFrom: '5df8a4d786f77412672a1e3b', revision: 1 }
      ];
      const state = { showSaved: true };
      window.openCatalog = (install = 'SPT-one') => {
        window.currentCatalog?.dispose();
        const parent = document.querySelector('#mount');
        parent.replaceChildren();
        window.currentCatalog = window.mountItemCatalog({ parent, catalog: { items: native, categories: [] }, state, installation: install, items: window.demoItems });
      };
      window.releaseBundle = key => { pending.get(key)?.();pending.delete(key); };
    });
    await page.addScriptTag({ path: path.resolve('app/item-catalog.js') });
    await page.evaluate(() => openCatalog());
    await page.waitForFunction(() => metrics.bundles.length === 2 && metrics.peak === 2);
    await page.evaluate(() => openCatalog()); // Remount with both requests in flight.
    await page.evaluate(() => { releaseBundle('v1'); releaseBundle('v2'); });
    await page.waitForFunction(() => document.querySelectorAll('[data-icon-source="custom-model"]').length === 2);
    await page.waitForFunction(() => document.querySelector('[data-catalog-item="plain"] img'));
    assert.deepEqual(await page.evaluate(() => metrics.bundles), ['v1', 'v2']);
    assert.equal(await page.evaluate(() => metrics.renders.length), 2);
    assert.equal(await page.evaluate(() => metrics.native.filter(id => id === '5df8a4d786f77412672a1e3b').length), 1);
    assert.equal(await page.locator('[data-icon-angle="vanilla-reference"]').count(), 2);
    await page.locator('#item-native-tab').click();
    await page.locator('#item-saved-tab').click();
    assert.equal(await page.locator('[data-icon-source="custom-model"] img').count(), 2);
    await page.evaluate(() => openCatalog()); // Like leaving and returning to the editor.
    assert.equal(await page.locator('[data-icon-source="custom-model"] img').count(), 2);
    assert.equal(await page.locator('[data-catalog-item="plain"] img').count(), 1);
    assert.equal(await page.evaluate(() => metrics.bundles.length), 2);
    const beforeNative = await page.evaluate(() => metrics.native.filter(id => id === 'plain').length);
    await page.evaluate(() => {
      demoItems[0].asset.sha256 = 'new-texture';
      demoItems[2].revision++;
      openCatalog();
    });
    await page.waitForFunction(() => pending.has('new-texture'));
    await page.evaluate(() => releaseBundle('new-texture'));
    await page.waitForFunction(() => document.querySelectorAll('[data-icon-source="custom-model"]').length === 2);
    await page.waitForFunction(before => metrics.native.filter(id => id === 'plain').length === before + 1, beforeNative);
    assert.deepEqual(await page.evaluate(() => metrics.bundles), ['v1', 'v2', 'new-texture']);
    await page.evaluate(() => openCatalog('SPT-two'));
    await page.waitForFunction(() => pending.has('new-texture') && pending.has('v2'));
    assert.equal(await page.locator('[data-icon-source="custom-model"] img').count(), 0);
    await page.evaluate(() => { releaseBundle('new-texture');releaseBundle('v2'); });
    await page.waitForFunction(() => document.querySelectorAll('[data-icon-source="custom-model"]').length === 2);
    assert.deepEqual(errors, []);
    console.log('PASS: two overlapping cold loads, serialized snapshots, cache across tabs/remounts, edit invalidation, and SPT install isolation.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error);process.exitCode = 1; });

