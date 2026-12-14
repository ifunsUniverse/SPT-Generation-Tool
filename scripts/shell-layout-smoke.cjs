const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function run() {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(pathToFileURL(path.join(__dirname, '..', 'app', 'index.html')).href);
    assert.equal(await page.locator('.desktop-rail').isVisible(), false, 'The intro must not show the new rail.');
    for (const [width, height] of [[1280, 720], [1600, 900], [1920, 1080], [2560, 1440]]) {
      await page.setViewportSize({ width, height });
      const layout = await page.evaluate(() => {
        document.body.dataset.view = 'workspace';
        document.querySelector('.welcome-layout').hidden = true;
        document.querySelector('#generation-workspace').hidden = false;
        document.querySelector('#generation-workspace').dataset.kind = 'quests';
        const library = document.querySelector('.library');
        const editor = document.querySelector('.generation-editor');
        library.replaceChildren();
        editor.replaceChildren();
        for (let i = 0; i < 100; i++) {
          const row = document.createElement('p'); row.textContent = `Saved definition ${i}`;
          library.append(row);
          editor.append(row.cloneNode(true));
        }
        const bounds = element => element.getBoundingClientRect();
        return {
          bodyHeight: document.documentElement.scrollHeight,
          windowHeight: innerHeight,
          rail: bounds(document.querySelector('.desktop-rail')),
          status: bounds(document.querySelector('.statusbar')),
          library: bounds(library),
          editor: bounds(editor),
          libraryScrollable: library.scrollHeight > library.clientHeight,
          editorScrollable: editor.scrollHeight > editor.clientHeight,
        };
      });
      assert.ok(layout.bodyHeight <= layout.windowHeight + 1, `${width}×${height}: document must not scroll`);
      assert.equal(layout.libraryScrollable, true, `${width}×${height}: library content must scroll`);
      assert.equal(layout.editorScrollable, true, `${width}×${height}: editor content must scroll`);
      assert.ok(layout.editor.right > layout.library.right, `${width}×${height}: editor must remain beside library`);
      assert.ok(layout.status.bottom <= height + 1 && layout.status.top >= layout.editor.bottom - 1, `${width}×${height}: status bar must remain fixed below content`);
      console.log(`Shell layout ${width}×${height}: OK`);
    }
  } finally { await browser.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
