// End-to-end tests for Table drawer Tablist keyboard navigation, ARIA tabpanel bindings,
// unread chat accessible name, chat focus indicator, responsive 4-tab geometry, and WCAG 2.2 axe-core audits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { browser, createTable, join as apiJoin, push, root, Seat, withStack } from '../../../checks/lib.ts';

const axeSource = readFileSync(join(root, 'node_modules/axe-core/axe.min.js'), 'utf8');

async function joinInPage(page: any, joinUrl: string, nickname: string) {
  await page.goto(joinUrl);
  await page.locator('input[name=nickname]').fill(nickname);
  await page.locator('[data-testid=join]').click();
  await page.locator('[data-testid=seat-view]').waitFor();
  await page.locator('iframe[data-testid=game-frame]').waitFor();
}

async function assertNoDrawerAxeViolations(page: any, label: string) {
  await page.evaluate(axeSource);
  const result = await page.evaluate(async () =>
    (window as any).axe.run(document.getElementById('table-drawer')!, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      resultTypes: ['violations'],
    }),
  );
  assert.deepEqual(
    result.violations.map((v: any) => `${v.id} (${v.impact}): ${v.nodes.map((n: any) => n.target).join(' ')}`),
    [],
    `${label}: axe-core WCAG 2.2 violations`,
  );
}

test('drawer Tablist supports roving tabIndex, arrow/Home/End keys, direct Tab into tabpanel, unread name, focus ring, and 4-tab layout', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const { tableId, joinUrl } = await createTable(stack, linkToken, 2, []);
    const b = await browser();
    try {
      const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark', bypassCSP: true });
      const page = await ctx.newPage();
      await joinInPage(page, joinUrl, 'Alice');
      await page.locator('#table-drawer[data-open="true"]').waitFor();
      // Pin drawer explicitly open (drawer === true) so it stays open when the second seat joins for chat testing.
      await page.locator('button.drawer-toggle').click();
      await page.locator('#table-drawer[data-open="false"]').waitFor({ state: 'hidden' });
      await page.locator('button.drawer-toggle').click();
      await page.locator('#table-drawer[data-open="true"]').waitFor();

      // 1. All four tabs render in one row with >= 44px height & width and no overlap.
      const layout = await page.evaluate(() => {
        const bar = document.querySelector('.drawer-tabs')!.getBoundingClientRect();
        const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="tab"]')).map((el) => {
          const r = el.getBoundingClientRect();
          return { id: el.id, left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
        });
        return { bar: { left: bar.left, right: bar.right }, tabs };
      });
      assert.equal(layout.tabs.length, 4, 'four drawer tabs rendered');
      for (let i = 0; i < layout.tabs.length; i++) {
        const t = layout.tabs[i];
        assert.ok(t.width >= 44, `${t.id} width ${t.width}px >= 44px`);
        assert.ok(t.height >= 44, `${t.id} height ${t.height}px >= 44px`);
        assert.ok(Math.abs(t.top - layout.tabs[0].top) <= 2, `${t.id} sits on the same row as first tab`);
        assert.ok(t.right <= layout.bar.right + 1, `${t.id} stays within .drawer-tabs`);
        if (i > 0) {
          assert.ok(t.left >= layout.tabs[i - 1].right - 0.5, `${t.id} does not overlap ${layout.tabs[i - 1].id}`);
        }
      }

      if (process.env.CAPTURE_SCREENSHOTS) {
        await page.screenshot({ path: '/tmp/drawer-desktop-table-tab.png' });
      }

      // 2. Roving tabIndex and ArrowRight / ArrowLeft / Home / End navigation + panel bindings.
      await page.locator('#tab-table').focus();
      const checkActive = async (expectedTabId: string, expectedPanelId: string) => {
        const state = await page.evaluate(() => {
          const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="tab"]')).map((el) => ({
            id: el.id,
            tabIndex: el.tabIndex,
            selected: el.getAttribute('aria-selected'),
            controls: el.getAttribute('aria-controls'),
          }));
          const panels = Array.from(document.querySelectorAll<HTMLElement>('[role="tabpanel"]:not([hidden])')).map((el) => ({
            id: el.id,
            labelledBy: el.getAttribute('aria-labelledby'),
          }));
          return { activeId: document.activeElement?.id ?? null, tabs, panels };
        });
        assert.equal(state.activeId, expectedTabId, `focus on ${expectedTabId}`);
        for (const t of state.tabs) {
          assert.equal(t.tabIndex, t.id === expectedTabId ? 0 : -1, `${t.id} roving tabIndex`);
          assert.equal(t.selected, t.id === expectedTabId ? 'true' : 'false', `${t.id} aria-selected`);
        }
        const activeTab = state.tabs.find((t) => t.id === expectedTabId)!;
        assert.equal(activeTab.controls, expectedPanelId, `${expectedTabId} aria-controls`);
        assert.deepEqual(state.panels, [{ id: expectedPanelId, labelledBy: expectedTabId }], `mounted tabpanel ${expectedPanelId}`);
      };

      await checkActive('tab-table', 'panel-table');
      await assertNoDrawerAxeViolations(page, 'dark desktop tab-table');

      await page.keyboard.press('ArrowRight');
      await checkActive('tab-chat', 'panel-chat');
      await assertNoDrawerAxeViolations(page, 'dark desktop tab-chat');

      await page.keyboard.press('ArrowRight');
      await checkActive('tab-rules', 'panel-rules');
      assert.equal(await page.locator('#panel-rules[data-testid="rules-panel"]').count(), 1, 'rules-panel testid preserved');
      await assertNoDrawerAxeViolations(page, 'dark desktop tab-rules');

      await page.keyboard.press('ArrowRight');
      await checkActive('tab-report', 'panel-report');
      assert.equal(await page.locator('#panel-report [data-testid="bug-report-form"]').count(), 1, 'seated bug-report-form inside panel-report');
      await assertNoDrawerAxeViolations(page, 'dark desktop tab-report');

      // Wrap around ArrowRight -> tab-table, ArrowLeft -> tab-report, Home -> tab-table, End -> tab-report.
      await page.keyboard.press('ArrowRight');
      await checkActive('tab-table', 'panel-table');
      await page.keyboard.press('ArrowLeft');
      await checkActive('tab-report', 'panel-report');
      await page.keyboard.press('Home');
      await checkActive('tab-table', 'panel-table');
      await page.keyboard.press('End');
      await checkActive('tab-report', 'panel-report');
      await page.keyboard.press('Home');
      await checkActive('tab-table', 'panel-table');

      // 3. Tab from active tab moves directly into active tabpanel rather than stepping through inactive tabs.
      await page.keyboard.press('Tab');
      const afterTab = await page.evaluate(() => {
        const panel = document.getElementById('panel-table')!;
        const active = document.activeElement as HTMLElement | null;
        return {
          inPanel: Boolean(active && panel.contains(active)),
          role: active?.getAttribute('role') ?? null,
          id: active?.id ?? null,
        };
      });
      assert.equal(afterTab.inPanel, true, `Tab moved focus directly into #panel-table (got id=${afterTab.id} role=${afterTab.role})`);
      assert.notEqual(afterTab.role, 'tab', 'Tab did not step to an inactive tab');

      // 4. Unread chat count exposed in tab-chat accessible name while badge remains aria-hidden="true".
      const bob = await apiJoin(stack, tableId, 'Bob');
      const bobSeat = new Seat(stack, tableId, bob.token);
      await bobSeat.connect();
      bobSeat.send({ t: 'chat', text: 'Hello from Bob!', clientMessageId: 'msg-1' });
      await page.locator('[data-testid="tab-unread-badge"]').waitFor();
      const unreadState = await page.evaluate(() => {
        const tab = document.getElementById('tab-chat')!;
        const badge = document.querySelector('[data-testid="tab-unread-badge"]')!;
        return {
          ariaLabel: tab.getAttribute('aria-label'),
          badgeText: badge.textContent?.trim(),
          badgeAriaHidden: badge.getAttribute('aria-hidden'),
        };
      });
      assert.equal(unreadState.badgeText, '1');
      assert.equal(unreadState.badgeAriaHidden, 'true');
      assert.equal(unreadState.ariaLabel, 'Chat, 1 unread message');
      bobSeat.close();

      // 5. Switch to Chat tab via keyboard, focus .chat-form input via keyboard, and check 3px focus outline without clipping.
      await page.locator('#tab-table').focus();
      await page.keyboard.press('ArrowRight');
      await checkActive('tab-chat', 'panel-chat');
      assert.equal(await page.locator('#tab-chat').getAttribute('aria-label'), null, 'aria-label clears once chat tab is active');

      // Tab through chat controls until #chat-input is focused so :focus-visible applies.
      let reachedInput = false;
      for (let i = 0; i < 15; i++) {
        await page.keyboard.press('Tab');
        if (await page.evaluate(() => document.activeElement?.id === 'chat-input')) {
          reachedInput = true;
          break;
        }
      }
      assert.equal(reachedInput, true, 'reached #chat-input via keyboard Tab');

      const focusOutline = await page.evaluate(() => {
        const input = document.getElementById('chat-input')!;
        const side = document.getElementById('table-drawer')!;
        const style = getComputedStyle(input);
        const r = input.getBoundingClientRect();
        const sr = side.getBoundingClientRect();
        const outlineW = parseFloat(style.outlineWidth) || 0;
        const offset = parseFloat(style.outlineOffset) || 0;
        const pad = outlineW + offset;
        return {
          outlineStyle: style.outlineStyle,
          outlineWidth: style.outlineWidth,
          outlineColor: style.outlineColor,
          clipped: r.left - pad < sr.left || r.right + pad > sr.right || r.bottom + pad > sr.bottom,
        };
      });
      assert.equal(focusOutline.outlineStyle, 'solid', 'chat input has solid focus-visible outline');
      assert.equal(focusOutline.outlineWidth, '3px', 'chat input has 3px focus-visible outline');
      assert.equal(focusOutline.clipped, false, 'chat input focus outline is not clipped by drawer');

      if (process.env.CAPTURE_SCREENSHOTS) {
        await page.screenshot({ path: '/tmp/drawer-desktop-chat-focus.png' });
      }

      // 6. 200% zoom / text size reflow: tabs wrap cleanly without overlap and preserve >= 44px targets.
      await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
      const zoomLayout = await page.evaluate(() =>
        Array.from(document.querySelectorAll<HTMLButtonElement>('[role="tab"]')).map((el) => {
          const r = el.getBoundingClientRect();
          return { id: el.id, left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
        }),
      );
      for (let i = 0; i < zoomLayout.length; i++) {
        const a = zoomLayout[i];
        assert.ok(a.width >= 44, `200% ${a.id} width ${a.width}px >= 44px`);
        assert.ok(a.height >= 44, `200% ${a.id} height ${a.height}px >= 44px`);
        for (let j = i + 1; j < zoomLayout.length; j++) {
          const bRect = zoomLayout[j];
          const overlaps = a.left < bRect.right - 0.5 && a.right > bRect.left + 0.5 && a.top < bRect.bottom - 0.5 && a.bottom > bRect.top + 0.5;
          assert.equal(overlaps, false, `200% ${a.id} and ${bRect.id} do not overlap`);
        }
      }

      if (process.env.CAPTURE_SCREENSHOTS) {
        await page.screenshot({ path: '/tmp/drawer-desktop-200pct.png' });
      }

      await ctx.close();

      // 7. Light color scheme axe-core audit + mobile 375px layout + unseated (spectator) BugReport tabpanel.
      const mobileCtx = await b.newContext({ viewport: { width: 375, height: 812 }, colorScheme: 'light', isMobile: true, hasTouch: true, bypassCSP: true });
      const mobilePage = await mobileCtx.newPage();
      await mobilePage.goto(`${joinUrl}?watch=1`);
      await mobilePage.locator('[data-testid=seat-view]').waitFor();
      await mobilePage.locator('button.drawer-toggle').click();
      await mobilePage.locator('#table-drawer[data-open="true"]').waitFor();

      const mobileTabs = await mobilePage.evaluate(() =>
        Array.from(document.querySelectorAll<HTMLButtonElement>('[role="tab"]')).map((el) => {
          const r = el.getBoundingClientRect();
          return { id: el.id, top: r.top, width: r.width, height: r.height };
        }),
      );
      for (const t of mobileTabs) {
        assert.ok(t.width >= 44, `mobile ${t.id} width ${t.width}px >= 44px`);
        assert.ok(t.height >= 44, `mobile ${t.id} height ${t.height}px >= 44px`);
        assert.ok(Math.abs(t.top - mobileTabs[0].top) <= 2, `mobile ${t.id} sits on one row`);
      }

      // Tab from active tab on mobile moves directly into active tabpanel (Close button is before tablist).
      await mobilePage.locator('#tab-table').focus();
      await mobilePage.keyboard.press('Tab');
      assert.equal(
        await mobilePage.evaluate(() => document.getElementById('panel-table')!.contains(document.activeElement)),
        true,
        'mobile Tab from active tab enters #panel-table directly',
      );

      // Spectator BugReport (unseated) renders inside #panel-report[role="tabpanel"][aria-labelledby="tab-report"].
      await mobilePage.locator('#tab-table').focus();
      await mobilePage.keyboard.press('End');
      const unseatedReport = await mobilePage.evaluate(() => {
        const panel = document.getElementById('panel-report');
        const unseated = panel?.querySelector('[data-testid="bug-report-unseated"]');
        return {
          role: panel?.getAttribute('role') ?? null,
          labelledBy: panel?.getAttribute('aria-labelledby') ?? null,
          hasUnseated: Boolean(unseated),
        };
      });
      assert.equal(unseatedReport.role, 'tabpanel');
      assert.equal(unseatedReport.labelledBy, 'tab-report');
      assert.equal(unseatedReport.hasUnseated, true, 'bug-report-unseated rendered inside panel-report');
      await assertNoDrawerAxeViolations(mobilePage, 'light mobile unseated tab-report');

      if (process.env.CAPTURE_SCREENSHOTS) {
        await mobilePage.screenshot({ path: '/tmp/drawer-mobile-modal.png' });
      }

      await mobileCtx.close();
    } finally {
      await b.close();
    }
  });
});
