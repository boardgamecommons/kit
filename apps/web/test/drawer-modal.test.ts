// Overlay table drawer modal behaviour, inert game frame, Tab focus trap, and Escape dismissal (WCAG 2.4.11, 2.4.3, G59).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { browser, createTable, openDrawer, push, root, withStack } from '../../../checks/lib.ts';

const axeSource = readFileSync(join(root, 'node_modules/axe-core/axe.min.js'), 'utf8');

async function joinTable(page: any, joinUrl: string, nickname: string) {
  await page.goto(joinUrl);
  await page.locator('input[name=nickname]').fill(nickname);
  await page.locator('[data-testid=join]').click();
  await page.locator('[data-testid=seat-view]').waitFor();
  await page.locator('iframe[data-testid=game-frame]').waitFor();
}

async function assertDrawerBeforeFrame(page: any, where: string) {
  const order = await page.evaluate(() => {
    const drawer = document.getElementById('table-drawer');
    const iframe = document.querySelector('[data-testid=game-holder]');
    if (!drawer || !iframe) return -1;
    return drawer.compareDocumentPosition(iframe);
  });
  assert.ok((order & 4) !== 0, `${where}: #table-drawer must precede <iframe className="game"> in DOM order`);
}

async function assertFocusTrappedInDrawer(page: any, where: string) {
  for (const key of ['Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab']) {
    await page.keyboard.press(key);
    const state = await page.evaluate(() => {
      const drawer = document.getElementById('table-drawer')!;
      const active = document.activeElement as HTMLElement | null;
      const inDrawer = Boolean(active && drawer.contains(active));
      const rect = active ? active.getBoundingClientRect() : null;
      const drawerRect = drawer.getBoundingClientRect();
      const hiddenBehindDrawer = Boolean(
        active &&
          !inDrawer &&
          rect &&
          rect.width > 0 &&
          rect.height > 0 &&
          rect.right > drawerRect.left &&
          rect.left < drawerRect.right &&
          rect.bottom > drawerRect.top &&
          rect.top < drawerRect.bottom,
      );
      return {
        inDrawer,
        hiddenBehindDrawer,
        tag: active?.tagName ?? null,
        cls: active?.className ?? null,
      };
    });
    assert.equal(state.inDrawer, true, `${where}: after ${key}, focus escaped #table-drawer to ${state.tag}.${state.cls}`);
    assert.equal(state.hiddenBehindDrawer, false, `${where}: after ${key}, focused element is obscured behind #table-drawer`);
  }
}

test('overlay table drawer is modal with inert game frame below 1024px and side-by-side at 1024px+', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const b = await browser();
    try {
      for (const vp of [
        { width: 375, height: 812, mobile: true },
        { width: 768, height: 1024, mobile: false },
      ]) {
        const where = `${vp.width}x${vp.height}`;
        const ctx = await b.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.mobile, hasTouch: vp.mobile, bypassCSP: true });
        const page = await ctx.newPage();

        // 1. Overlay modal drawer on a live table (2-seat table with 1 bot).
        const openTable = await createTable(stack, linkToken, 2, [1]);
        await joinTable(page, openTable.joinUrl, 'alex');
        await openDrawer(page);
        await assertDrawerBeforeFrame(page, `${where} overlay-open`);

        const autoState = await page.evaluate(() => {
          const drawer = document.getElementById('table-drawer')!;
          const header = document.querySelector('header.top')!;
          const iframe = document.querySelector('[data-testid=game-holder]')!;
          const live = document.querySelector('.live')!;
          const scrim = document.querySelector('[data-testid=drawer-scrim]');
          const closeBtn = drawer.querySelector('.side-close');
          return {
            role: drawer.getAttribute('role'),
            ariaModal: drawer.getAttribute('aria-modal'),
            overlay: drawer.getAttribute('data-overlay'),
            headerInert: header.hasAttribute('inert'),
            headerAriaHidden: header.getAttribute('aria-hidden'),
            iframeInert: iframe.hasAttribute('inert'),
            liveInert: live.hasAttribute('inert'),
            scrimVisible: Boolean(scrim && scrim.getBoundingClientRect().width > 0),
            focusInDrawer: Boolean(document.activeElement && drawer.contains(document.activeElement)),
            focusIsClose: document.activeElement === closeBtn,
          };
        });
        assert.equal(autoState.role, 'dialog', `${where} auto-open: role="dialog"`);
        assert.equal(autoState.ariaModal, 'true', `${where} auto-open: aria-modal="true"`);
        assert.equal(autoState.overlay, 'true', `${where} auto-open: data-overlay="true"`);
        assert.equal(autoState.headerInert, true, `${where} auto-open: header.top has inert`);
        assert.equal(autoState.headerAriaHidden, 'true', `${where} auto-open: header.top has aria-hidden="true"`);
        assert.equal(autoState.iframeInert, true, `${where} auto-open: game iframe has inert`);
        assert.equal(autoState.liveInert, true, `${where} auto-open: live region sibling has inert`);
        assert.equal(autoState.scrimVisible, true, `${where} auto-open: scrim backdrop is visible`);
        assert.equal(autoState.focusInDrawer, true, `${where} auto-open: focus moved into #table-drawer`);
        assert.equal(autoState.focusIsClose, true, `${where} auto-open: focus moved to Close button`);

        await assertFocusTrappedInDrawer(page, `${where} auto-open`);

        // Axe audit while overlay drawer is open.
        await page.evaluate(axeSource);
        const axeResult = await page.evaluate(async () => (window as any).axe.run(document, { resultTypes: ['violations'] }));
        const severe = axeResult.violations.filter((v: any) => v.impact === 'critical' || v.impact === 'serious');
        assert.deepEqual(
          severe.map((v: any) => `${v.id}: ${v.nodes.map((n: any) => n.target).join(' ')}`),
          [],
          `${where} auto-open: axe violations`,
        );

        // Escape closes the drawer and returns focus to the drawer toggle button.
        await page.keyboard.press('Escape');
        await page.locator('#table-drawer[data-open="false"]').waitFor({ state: 'hidden' });
        const afterEsc = await page.evaluate(() => ({
          headerInert: document.querySelector('header.top')!.hasAttribute('inert'),
          headerAriaHidden: document.querySelector('header.top')!.getAttribute('aria-hidden'),
          iframeInert: document.querySelector('[data-testid=game-holder]')!.hasAttribute('inert'),
          liveInert: document.querySelector('.live')!.hasAttribute('inert'),
          scrimCount: document.querySelectorAll('[data-testid=drawer-scrim]').length,
          toggleFocused: document.activeElement === document.querySelector('.drawer-toggle'),
        }));
        assert.equal(afterEsc.headerInert, false, `${where} after Escape: header.top no longer inert`);
        assert.equal(afterEsc.headerAriaHidden, null, `${where} after Escape: header.top no longer aria-hidden`);
        assert.equal(afterEsc.iframeInert, false, `${where} after Escape: game iframe no longer inert`);
        assert.equal(afterEsc.liveInert, false, `${where} after Escape: live region no longer inert`);
        assert.equal(afterEsc.scrimCount, 0, `${where} after Escape: scrim removed`);
        assert.equal(afterEsc.toggleFocused, true, `${where} after Escape: focus returned to drawerToggleRef`);

        // 2. Manual toggle when openSeats === 0 (2-seat table with 1 bot).
        const fullTable = await createTable(stack, linkToken, 2, [1]);
        await joinTable(page, fullTable.joinUrl, 'sam');
        await page.locator('[data-testid=seat-view][data-your-turn=true]').waitFor();

        const closedState = await page.evaluate(() => ({
          open: document.getElementById('table-drawer')!.getAttribute('data-open'),
          iframeInert: document.querySelector('[data-testid=game-holder]')!.hasAttribute('inert'),
        }));
        assert.equal(closedState.open, 'false', `${where} manual: drawer starts closed`);
        assert.equal(closedState.iframeInert, false, `${where} manual: iframe starts non-inert`);

        await openDrawer(page);
        const manualOpen = await page.evaluate(() => {
          const drawer = document.getElementById('table-drawer')!;
          const header = document.querySelector('header.top')!;
          return {
            headerInert: header.hasAttribute('inert'),
            headerAriaHidden: header.getAttribute('aria-hidden'),
            iframeInert: document.querySelector('[data-testid=game-holder]')!.hasAttribute('inert'),
            focusInDrawer: Boolean(document.activeElement && drawer.contains(document.activeElement)),
          };
        });
        assert.equal(manualOpen.headerInert, true, `${where} manual open: header.top is inert`);
        assert.equal(manualOpen.headerAriaHidden, 'true', `${where} manual open: header.top is aria-hidden`);
        assert.equal(manualOpen.iframeInert, true, `${where} manual open: iframe is inert`);
        assert.equal(manualOpen.focusInDrawer, true, `${where} manual open: focus inside drawer`);

        await assertFocusTrappedInDrawer(page, `${where} manual open`);

        // Clicking scrim dismisses the overlay drawer cleanly.
        await page.locator('[data-testid=drawer-scrim]').click({ position: { x: 16, y: 16 } });
        await page.locator('#table-drawer[data-open="false"]').waitFor({ state: 'hidden' });
        assert.equal(
          await page.evaluate(() => document.querySelector('[data-testid=game-holder]')!.hasAttribute('inert')),
          false,
          `${where} after scrim click: iframe no longer inert`,
        );

        // Re-open and dismiss with Escape.
        await openDrawer(page);
        await page.keyboard.press('Escape');
        await page.locator('#table-drawer[data-open="false"]').waitFor({ state: 'hidden' });
        assert.equal(
          await page.evaluate(() => document.activeElement === document.querySelector('.drawer-toggle')),
          true,
          `${where} manual Escape: focus returned to drawerToggleRef`,
        );

        await ctx.close();
      }

      // 3. Wide desktop viewport (1440x900 >= 1024px): non-modal side-by-side without inert.
      const wideCtx = await b.newContext({ viewport: { width: 1440, height: 900 }, bypassCSP: true });
      const widePage = await wideCtx.newPage();
      const wideTable = await createTable(stack, linkToken, 2, [1]);
      await joinTable(widePage, wideTable.joinUrl, 'pat');
      await openDrawer(widePage);
      await assertDrawerBeforeFrame(widePage, '1440x900');

      const wideState = await widePage.evaluate(() => {
        const drawer = document.getElementById('table-drawer')!;
        const header = document.querySelector('header.top')!;
        const iframe = document.querySelector('[data-testid=game-holder]')!;
        const drawerRect = drawer.getBoundingClientRect();
        const frameRect = iframe.getBoundingClientRect();
        return {
          role: drawer.getAttribute('role'),
          ariaModal: drawer.getAttribute('aria-modal'),
          overlay: drawer.getAttribute('data-overlay'),
          headerInert: header.hasAttribute('inert'),
          headerAriaHidden: header.getAttribute('aria-hidden'),
          iframeInert: iframe.hasAttribute('inert'),
          scrimCount: document.querySelectorAll('[data-testid=drawer-scrim]').length,
          sideBySide: frameRect.right <= drawerRect.left + 1,
        };
      });
      assert.equal(wideState.role, 'complementary', '1440x900: drawer is beside the game, not a dialog');
      assert.equal(wideState.ariaModal, null, '1440x900: drawer has no aria-modal');
      assert.equal(wideState.overlay, null, '1440x900: drawer is not in overlay mode');
      assert.equal(wideState.headerInert, false, '1440x900: header.top is not inert');
      assert.equal(wideState.headerAriaHidden, null, '1440x900: header.top is not aria-hidden');
      assert.equal(wideState.iframeInert, false, '1440x900: game iframe is not inert');
      assert.equal(wideState.scrimCount, 0, '1440x900: no scrim backdrop');
      assert.equal(wideState.sideBySide, true, '1440x900: game frame sits beside drawer without overlap');

      await wideCtx.close();
    } finally {
      await b.close();
    }
  });
});

test('help opened from the board gives the keyboard back to the board', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const table = await createTable(stack, linkToken, 2, [1]);
    const b = await browser();
    try {
      const page = await b.newPage({ viewport: { width: 390, height: 844 } });
      page.setDefaultTimeout(15_000);
      await joinTable(page, table.joinUrl, 'Ada');
      const inBoard = () => page.frameLocator('iframe[data-testid=game-frame]').locator('body').evaluate(() => document.hasFocus());
      await page.locator('[data-testid=game-holder]:not([data-loading])').waitFor();
      await page.locator('iframe[data-testid=game-frame]').focus();
      assert.equal(await inBoard(), true);
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('bgc:open-help', { detail: {} })));
      await page.waitForFunction(() => document.getElementById('table-drawer')?.contains(document.activeElement));
      assert.equal(await inBoard(), false);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'game-holder');
      assert.equal(await inBoard(), true);
    } finally {
      await b.close();
    }
  });
});
