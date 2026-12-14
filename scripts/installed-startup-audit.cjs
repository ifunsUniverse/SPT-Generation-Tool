const { _electron: electron } = require('playwright');
const path = require('node:path');

(async () => {
  const env = { ...process.env, SPT_GEN_TEST_HIDDEN: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  const executablePath = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
  const app = await electron.launch({ executablePath, args: executablePath ? [] : ['.'], cwd: path.resolve(__dirname, '..'), env, timeout: 30000 });
  const issues = [];
  try {
    const page = await app.firstWindow();
    page.on('pageerror', error => issues.push(error.message));
    page.on('console', message => { if (message.type() === 'error') issues.push(message.text()); });
    await page.waitForFunction(() => document.body?.dataset.ready === 'true', { timeout: 30000 });
    const setup = await page.evaluate(() => window.spt.getSetup());
    const workspace = await page.evaluate(() => window.spt.getWorkspace());
    console.log(JSON.stringify({ setupValid: setup.installation?.valid, workspaceOk: workspace.ok, workspaceMessage: workspace.message,
      botCount: workspace.bots?.length, itemCount: workspace.items?.length, traderCount: workspace.traders?.length,
      pageIssues: issues.slice(0, 10) }));
    await page.locator('#open-workspace').click();
    await page.locator('[data-workspace-shortcut="items"]').click();
    await page.waitForTimeout(2000);
    console.log(JSON.stringify({ view: await page.locator('body').getAttribute('data-view'), visibleText: (await page.locator('body').innerText()).slice(0, 250), pageIssues: issues.slice(0, 10) }));
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app.close().catch(() => {});
  }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
