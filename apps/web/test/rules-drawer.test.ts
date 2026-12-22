// End-to-end test for the play shell Rules & Report Bug drawer, Help header link, and creator dashboard issue reports.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browser, createTable, push, root, withStack } from '../../../checks/lib.ts';

test('play shell exposes Help link, Rules and Report Bug drawer tabs without reloading the game frame, and surfaces reports on the creator dashboard', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const { joinUrl } = await createTable(stack, linkToken, 2, [1]);
    const b = await browser();
    try {
      const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();

      // Help link in shell header works before joining a table and shows no Active badge on Turn Phases.
      await page.goto(joinUrl);
      await page.locator('[data-testid=shell-help]').click();
      await page.locator('#help-dialog-title').waitFor();
      await page.locator('.help-dialog .rule-pill', { hasText: 'Turn Phases' }).click();
      assert.equal(await page.locator('.help-dialog .rule-badge').count(), 0, 'Help dialog Turn Phases has no static Active badge');
      await page.getByRole('button', { name: 'Close' }).click();

      // Join table and mark game frame so we can verify it never reloads.
      await page.locator('input[name=nickname]').fill('Maya');
      await page.locator('[data-testid=join]').click();
      await page.locator('[data-testid=seat-view][data-your-turn=true]').waitFor();
      const gameFrame = page.frames().find((f) => f !== page.mainFrame())!;
      await gameFrame.evaluate(() => { (window as any).__stayAlive = 42; });

      // 2 clicks from live table: Table menu -> Rules tab.
      await page.locator('button.drawer-toggle').click();
      await page.locator('[data-testid=drawer-tab-rules]').click();
      await page.locator('[data-testid=rules-panel]').waitFor();
      assert.match(await page.locator('[data-testid=turn-phases-badge]').innerText(), /^In play/);
      if (process.env.CAPTURE_SCREENSHOTS) {
        await page.screenshot({ path: '/tmp/kit-table-rules-drawer.png' });
      }

      // Switch to Report Bug tab and submit a mid-game report.
      await page.locator('[data-testid=drawer-tab-report]').click();
      await page.locator('[data-testid=bug-report-form]').waitFor();
      await page.locator('[data-testid=bug-report-category]').selectOption('rules');
      await page.locator('[data-testid=bug-report-note]').fill('Mid-game report from seated player.');
      await page.locator('[data-testid=bug-report-submit]').click();
      await page.locator('[data-testid=bug-report-sent]').waitFor();
      if (process.env.CAPTURE_SCREENSHOTS) {
        await page.screenshot({ path: '/tmp/kit-table-bug-report.png' });
      }

      // Game iframe was never reloaded.
      assert.equal(await gameFrame.evaluate(() => (window as any).__stayAlive), 42);

      // Creator analytics dashboard surfaces the submitted mid-game bug report.
      await page.goto(`${stack.shellUrl}/g/${linkToken}/dashboard`);
      await page.locator('[data-testid=issue-report-entry]').waitFor();
      const reportText = await page.locator('[data-testid=issue-report-entry]').first().innerText();
      assert.ok(reportText.includes('Mid-game report from seated player.'), reportText);
      if (process.env.CAPTURE_SCREENSHOTS) {
        await page.screenshot({ path: '/tmp/kit-dashboard-issue-reports.png' });
      }

      await ctx.close();
    } finally {
      await b.close();
    }
  });
});
