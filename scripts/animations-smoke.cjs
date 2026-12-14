const { _electron: electron } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { createSettingsStore } = require('../electron/services/settings.cjs');
async function run() {
  const root = path.resolve('.test-output', 'real-bot-preview');
  await createSettingsStore(root).save('E:\\SPT 4.1.X');
  const env = { ...process.env, SPT_GEN_TEST_DATA: root }; delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.'], env, timeout: 30000 });
  const errors = [], results = [];
  try {
    const page = await app.firstWindow(); page.on('pageerror', error => errors.push(error.message));
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.waitForFunction(() => document.body.dataset.ready === 'true'); await page.locator('#open-workspace').click();if(await page.locator('#add-new-npc').isVisible())await page.locator('#add-new-npc').click();
    async function ready() {
      await page.waitForFunction(() => document.querySelector('#bot-character-canvas')?.dataset.loaded === 'true' && !document.querySelector('#bot-animation')?.disabled, null, { timeout: 120000 });
    }
    async function selected(role, category, search) {
      await page.locator(`.bot-type-pill[data-category="${category}"]`).click(); await page.locator('#bot-source-search').fill(search);
      await page.locator(`.bot-source-option[data-role="${role}"]`).click(); await ready();
    }
    await ready();
    for (const [role, category, query] of [['assault','Scavs','Scav'],['bosskilla','Bosses','Killa'],['bear','PMCs','BEAR'],['bossboar','Bosses','Kaban'],['infectedassault','Infected','Scav']]) {
      await selected(role, category, query);
      console.log(`Checking ${role}`);
      await page.locator('#bot-animation').selectOption('idle');
      if (await page.locator('#bot-animation-toggle').innerText() === 'Play') await page.locator('#bot-animation-toggle').click();
      const before = Number(await page.locator('#bot-character-canvas').getAttribute('data-animation-time'));
      await page.waitForFunction(previous => Number(document.querySelector('#bot-character-canvas').dataset.animationTime) > previous + .2, before);
      const skinned = Number(await page.locator('#bot-character-canvas').getAttribute('data-skinned-meshes'));
      assert.ok(skinned >= 3, `${role} body, legs, and head must use the animated rig`);
      await page.locator('#bot-animation-toggle').click();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const frozen = Number(await page.locator('#bot-character-canvas').getAttribute('data-animation-time'));
      assert.ok(frozen > .15, 'Pausing must preserve the current animation frame');
      const box = await page.locator('#bot-character-canvas').boundingBox();
      const captureCharacter = () => page.screenshot({ clip: { x: box.x + 2, y: box.y + 2, width: box.width - 4, height: box.height - 65 }, animations: 'disabled' });
      const pausedImage = await captureCharacter();
      await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 200)));
      const secondPausedImage = await captureCharacter();
      assert.equal(Number(await page.locator('#bot-character-canvas').getAttribute('data-animation-time')), frozen);
      if (!pausedImage.equals(secondPausedImage)) {
        await fs.writeFile(path.join(root, `${role}-pause-before.png`), pausedImage); await fs.writeFile(path.join(root, `${role}-pause-after.png`), secondPausedImage);
      }
      assert.equal(pausedImage.equals(secondPausedImage), true, 'Paused character pixels must stay fixed');
      await page.locator('#bot-animation-toggle').click();
      await page.waitForFunction(previous => Number(document.querySelector('#bot-character-canvas').dataset.animationTime) > previous + .3, frozen);
      const movingImage = await captureCharacter();
      assert.equal(pausedImage.equals(movingImage), false, 'Native bone animation must change the character pixels without moving the camera');
      if (role === 'bosskilla') {
        assert.ok(Number(await page.locator('#bot-character-canvas').getAttribute('data-rigid-attachments')) >= 2, 'Helmet and face shield must follow the head');
        await page.screenshot({ path: path.resolve('.test-output', 'botgen-native-idle.png'), fullPage: true });
      }
      for (const clip of ['relaxed', 'walk']) {
        await page.locator('#bot-animation').selectOption(clip);
        await page.waitForFunction(() => Number(document.querySelector('#bot-character-canvas').dataset.animationTime) > .3);
        assert.equal(await page.locator('#bot-character-canvas').getAttribute('data-animation'), clip);
      }
      await page.screenshot({ path: path.join(root, `${role}-walk.png`), fullPage: true });
      await page.locator('#bot-animation').selectOption('pose');
      assert.equal(await page.locator('#bot-character-canvas').getAttribute('data-playing'), 'false');
      assert.equal(await page.locator('#bot-animation-toggle').isDisabled(), true);
      results.push({ role, skinned, clips: ['idle', 'relaxed', 'walk'], pauseResume: true });
    }
    assert.deepEqual(errors, []);
    await fs.writeFile(path.resolve('.test-output', 'native-animation-results.json'), JSON.stringify(results, null, 2));
    console.log('PASS: original Idle, Relaxed idle, and Walk play on Scav, Killa, BEAR, Kaban, and infected rigs; paused frames remain fixed, playback resumes, and rigid head equipment is attached.');
  } catch (error) { console.error('Motion check:', error.message); throw error; }
  finally { await app.evaluate(({ app }) => app.exit(0)).catch(() => {}); await app.close().catch(() => {}); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
