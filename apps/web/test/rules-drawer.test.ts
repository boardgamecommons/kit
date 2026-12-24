// End-to-end test for the play shell Rules & Report Bug drawer, Help header link, and creator dashboard issue reports.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browser, createTable, drawn, push, root, withStack } from '../../../checks/lib.ts';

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
      assert.equal(await page.locator('#help-game-select').inputValue(), 'hex', 'Help opens at the game the guest was invited to');
      await page.locator('.help-dialog .rule-pill', { hasText: 'Turn Phases' }).click();
      assert.equal(await page.locator('.help-dialog .rule-badge').count(), 0, 'Help dialog Turn Phases has no static Active badge');
      assert.equal(await page.locator('#help-dialog-title').innerText(), 'Game Rules');
      await page.getByRole('button', { name: 'Close' }).click();

      // Join table and mark game frame so we can verify it never reloads.
      await page.locator('input[name=nickname]').fill('Maya');
      await page.locator('[data-testid=join]').click();
      await page.locator('[data-testid=seat-view][data-your-turn=true]').waitFor();
      const gameFrame = page.frames().find((f) => f !== page.mainFrame())!;
      await gameFrame.evaluate(() => { (window as any).__stayAlive = 42; });

      // Immersive table keeps the top-bar Help button visible and hides brand / Your turn links.
      const topBar = await page.evaluate(() => {
        const isVisible = (sel: string) => {
          const el = document.querySelector<HTMLElement>(sel);
          if (!el) return false;
          const r = el.getBoundingClientRect();
          return getComputedStyle(el).display !== 'none' && r.width >= 44 && r.height >= 44;
        };
        return {
          immersive: document.documentElement.classList.contains('immersive'),
          helpVisible: isVisible('[data-testid="shell-help"]'),
          brandVisible: isVisible('.top > .brand'),
          queueNavVisible: isVisible('.top > a.nav'),
        };
      });
      assert.equal(topBar.immersive, true, 'live table enters immersive mode');
      assert.equal(topBar.helpVisible, true, 'top-bar Help button stays visible in immersive mode');
      assert.equal(topBar.brandVisible, false, 'brand link stays hidden in immersive mode');
      assert.equal(topBar.queueNavVisible, false, 'Your turn nav link stays hidden in immersive mode');

      // 1 click from immersive live table: Help button opens the drawer directly to Rules, and closing goes back to it.
      await page.locator('[data-testid=shell-help]').click();
      await page.locator('[data-testid=rules-panel]').waitFor();
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'shell-help');
      await page.locator('[data-testid=shell-help]').click();
      await page.locator('[data-testid=rules-panel]').waitFor();
      await drawn(page);
      assert.match(await page.locator('[data-testid=turn-phases-badge]').innerText(), /^In play/);

      const assertTabBar = async (where: string) => {
        const info = await page.evaluate(() => {
          const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.drawer-tabs [role="tab"]'));
          const rects = tabs.map((t) => {
            const r = t.getBoundingClientRect();
            const svg = t.querySelector('svg');
            return {
              id: t.id,
              testid: t.dataset.testid,
              selected: t.getAttribute('aria-selected'),
              controls: t.getAttribute('aria-controls'),
              top: Math.round(r.top),
              height: Math.round(r.height),
              width: Math.round(r.width),
              overflows: t.scrollWidth > t.clientWidth + 1,
              svgW: svg?.getAttribute('width') ?? null,
              svgH: svg?.getAttribute('height') ?? null,
            };
          });
          const activePanel = document.querySelector<HTMLElement>('#table-drawer [role="tabpanel"]:not([hidden])');
          return {
            tabs: rects,
            activePanelId: activePanel?.id ?? null,
            activePanelLabelledBy: activePanel?.getAttribute('aria-labelledby') ?? null,
            duplicateLinks: document.querySelectorAll('#table-drawer .drawer-report-link').length,
          };
        });
        assert.equal(info.tabs.length, 4, `${where}: 4 drawer tabs rendered`);
        assert.deepEqual(
          info.tabs.map((t) => [t.testid, t.controls, t.svgW, t.svgH]),
          [
            ['tab-table', 'panel-table', '15', '15'],
            ['tab-chat', 'panel-chat', '15', '15'],
            ['drawer-tab-rules', 'panel-rules', '15', '15'],
            ['drawer-tab-report', 'panel-report', '15', '15'],
          ],
          `${where}: all four tabs have matching 15px SVG icons and aria-controls`,
        );
        const firstTop = info.tabs[0].top;
        for (const t of info.tabs) {
          assert.ok(Math.abs(t.top - firstTop) <= 1, `${where}: ${t.id} on single row (${t.top} vs ${firstTop})`);
          assert.ok(t.height >= 44, `${where}: ${t.id} height >= 44px (${t.height})`);
          assert.equal(t.overflows, false, `${where}: ${t.id} does not overflow its box`);
          if (t.selected === 'true') {
            assert.equal(info.activePanelId, t.controls, `${where}: active panel id matches aria-controls`);
            assert.equal(info.activePanelLabelledBy, t.id, `${where}: active panel aria-labelledby matches active tab id`);
          }
        }
        assert.equal(info.duplicateLinks, 0, `${where}: no duplicate footer report-bug link`);
      };

      await assertTabBar('desktop 1280px rules');

      // Table panel also has no duplicate footer report-bug button.
      await page.locator('[data-testid=tab-table]').click();
      await page.locator('#panel-table').waitFor();
      await assertTabBar('desktop 1280px table');

      // Switch to Report Bug tab and submit a mid-game report.
      await page.locator('[data-testid=drawer-tab-report]').click();
      await page.locator('[data-testid=bug-report-form]').waitFor();
      await assertTabBar('desktop 1280px report');
      await page.locator('[data-testid=bug-report-category]').selectOption('rules');
      await page.locator('[data-testid=bug-report-note]').fill('Mid-game report from seated player.');
      await page.locator('[data-testid=bug-report-submit]').click();
      await page.locator('[data-testid=bug-report-sent]').waitFor();

      // Game iframe was never reloaded.
      assert.equal(await gameFrame.evaluate(() => (window as any).__stayAlive), 42);

      // Verify single-row four-tab layout and visible Help button at 390px mobile width.
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator('[data-testid=drawer-scrim]').waitFor();
      await drawn(page);
      await page.locator('[data-testid=drawer-tab-rules]').click();
      await page.locator('[data-testid=rules-panel]').waitFor();
      await assertTabBar('mobile 390px rules');

      // Creator analytics dashboard surfaces the submitted mid-game bug report.
      await page.goto(`${stack.shellUrl}/g/${linkToken}/dashboard`);
      await page.locator('[data-testid=issue-report-entry]').waitFor();
      const reportText = await page.locator('[data-testid=issue-report-entry]').first().innerText();
      assert.ok(reportText.includes('Mid-game report from seated player.'), reportText);

      await ctx.close();
    } finally {
      await b.close();
    }
  });
});

test('no table waits for the written rules, and a player can ask again when they don’t come', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const { joinUrl } = await createTable(stack, linkToken, 2, [1]);
    const b = await browser();
    try {
      const page = await b.newPage({ viewport: { width: 390, height: 844 } });
      let online = false;
      let asked = 0;
      await page.route('**/rules-kit.js', (route) => (asked++, online ? route.continue() : route.abort()));
      await page.goto(joinUrl);
      await page.locator('input[name=nickname]').waitFor();
      assert.equal(asked, 0, 'the page is ready before they are asked for');
      await page.locator('[data-testid=shell-help]').click();
      await page.locator('.help-dialog [data-testid=rules-failed]').waitFor();
      online = true;
      await page.locator('.help-dialog').getByRole('button', { name: 'Try again' }).click();
      await page.locator('#help-game-select').waitFor();
      assert.equal(await page.locator('.help-dialog .rule-card h3').innerText(), 'Overview');
    } finally {
      await b.close();
    }
  });
});
