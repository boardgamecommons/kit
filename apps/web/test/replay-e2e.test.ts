// End-to-end browser verification for post-match visual replay (sandboxed server frames + ReplayBar),
// searchable/paginated full move log (>50 moves), undo log consistency, keyboard navigation, and publicReplay: false handling.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { browser, createTable, join as apiJoin, openDrawer, push, root, withStack } from '../../../checks/lib.ts';

const axeSource = readFileSync(join(root, 'node_modules/axe-core/axe.min.js'), 'utf8');

const PRIVATE_REPLAY_RULES = `
globalThis.__bgc = (op, argsJson) => {
  const a = JSON.parse(argsJson);
  const done = (s) => s.turn >= 2;
  const status = (s) => ({
    activeSeats: done(s) ? [] : [s.seats[s.turn % s.seats.length]],
    outcome: done(s) ? { winners: [s.seats[0]] } : null,
    publicReplay: false,
  });
  switch (op) {
    case 'setup': return JSON.stringify({ seats: a.seats, turn: 0 });
    case 'status': return JSON.stringify(status(a.state));
    case 'view': {
      const st = status(a.state);
      return JSON.stringify({
        ...st,
        view: { turn: a.state.turn, outcome: st.outcome },
        legalMoves: a.seat && st.activeSeats.includes(a.seat) ? [{ kind: 'step' }] : [],
      });
    }
    case 'apply': {
      const next = { ...a.state, turn: a.state.turn + 1 };
      return JSON.stringify({ ok: true, legal: true, state: next, events: [{ type: 'step', summary: 'took a secret step #' + next.turn }] });
    }
    case 'bot': return JSON.stringify({ kind: 'step' });
    case 'abandon': return JSON.stringify({ ...a.state, turn: 2 });
    case 'secrets': return JSON.stringify([]);
    case 'secretAudiences': return JSON.stringify({});
  }
  throw new Error('unknown op ' + op);
};
`;

/** A finished match opens on its summary; put it away and open the Table drawer, where the moves are. */
async function toMoves(page: any) {
  await page.locator('[data-testid=summary-close]').click();
  await page.locator('[data-testid=post-game-summary]').waitFor({ state: 'detached' });
  await openDrawer(page);
}

test('finished Hearts match supports sandboxed visual replay, ReplayBar keyboard controls, and searchable paginated full move log', async () => {
  await withStack(async (stack) => {
    const { linkToken, versionId } = await push(stack, `${root}/packages/games/hearts`);
    // 4 bots finish a full Hearts match (>50 moves) automatically on table creation.
    const { tableId, joinUrl } = await createTable(stack, linkToken, 4, [0, 1, 2, 3]);

    // Designer rules are never served to browsers on the shell origin.
    assert.equal((await fetch(`${stack.apiUrl}/api/v1/versions/${encodeURIComponent(versionId)}/rules.js`)).status, 404);

    // Confirm server log has >50 moves and replay endpoint is ready.
    const logRes = await fetch(`${stack.apiUrl}/api/v1/tables/${tableId}/log`);
    assert.equal(logRes.status, 200);
    const { log } = (await logRes.json()) as { log: { seq: number; seat: string | null }[] };
    assert.ok(log.length > 50, `expected >50 moves in Hearts match, got ${log.length}`);

    const b = await browser();
    try {
      const ctx = await b.newContext({ viewport: { width: 1280, height: 860 }, bypassCSP: true });
      const page = await ctx.newPage();
      const pageErrors: string[] = [];
      const workerRequests: string[] = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));
      page.on('request', (req) => {
        if (req.url().includes('replay-worker') || req.url().includes('rules.js')) workerRequests.push(req.url());
      });

      await page.goto(`${joinUrl}?watch=1`);
      await page.locator('[data-testid=seat-view]').waitFor();
      await page.locator('iframe[data-testid=game-frame]').waitFor();
      await toMoves(page);
      await page.locator('[data-testid=watch-replay]').waitFor({ state: 'visible' });

      // Full move log in Table drawer: pagination beyond 50 moves, search, seat filter, sort toggle.
      await page.locator('[data-testid=move-log-list]').waitFor({ state: 'visible' });
      const initialRows = await page.locator('[data-testid=move-log-list] > li').count();
      assert.equal(initialRows, 50, 'first page should show 50 moves');

      const loadMore = page.locator('[data-testid=log-load-more]');
      await loadMore.waitFor({ state: 'visible' });
      await loadMore.click();
      await page.locator('[data-testid=move-log-list] > li').nth(50).waitFor();

      // Sort toggle: constant accessible name with aria-pressed state transition.
      const sortBtn = page.locator('[data-testid=log-sort-toggle]');
      assert.equal((await sortBtn.textContent())?.trim(), 'Oldest first');
      assert.equal(await sortBtn.getAttribute('aria-pressed'), 'false');
      await sortBtn.click();
      await page.locator('[data-testid=log-sort-toggle][aria-pressed=true]').waitFor();
      assert.equal((await sortBtn.textContent())?.trim(), 'Oldest first');
      await page.locator('[data-testid=move-log-list] > li:first-child[data-seq="1"]').waitFor();

      // Seat filter.
      await page.locator('[data-testid=log-seat-filter]').selectOption('s1');
      const byS1 = new Set(log.filter((e) => e.seat === 's1').map((e) => String(e.seq)));
      await page.waitForFunction((own) => {
        const rows = [...document.querySelectorAll('[data-testid=move-log-list] > li')];
        return rows.length > 0 && rows.every((li) => own.includes(li.getAttribute('data-seq')!));
      }, [...byS1]);
      await page.locator('[data-testid=log-seat-filter]').selectOption('all');

      // Keyword search.
      await page.locator('[data-testid=log-search]').fill('#12');
      await page.locator('[data-testid=move-log-list] > li:only-child[data-seq="12"]').waitFor();
      await page.locator('[data-testid=log-search]').fill('');

      // Launch visual replay.
      const iframeHandleBefore = await page.evaluateHandle(() => document.querySelector('[data-testid=game-holder]')!.shadowRoot!.querySelector('iframe'));
      await page.locator('[data-testid=watch-replay]').click();
      await page.locator('[data-testid=replay-bar]').waitFor({ state: 'visible', timeout: 15_000 });
      await page.locator('[data-testid=replay-badge]').waitFor({ state: 'visible' });
      assert.equal(await page.locator('[data-testid=replay-counter]').textContent(), `Move 0 of ${log.length}`);

      // Step forward via button and keyboard.
      await page.locator('[data-testid=replay-next]').click();
      await page.waitForFunction(
        (expected) => document.querySelector('[data-testid=replay-counter]')?.textContent === expected,
        `Move 1 of ${log.length}`,
      );
      await page.keyboard.press('ArrowRight');
      await page.waitForFunction(
        (expected) => document.querySelector('[data-testid=replay-counter]')?.textContent === expected,
        `Move 2 of ${log.length}`,
      );

      // Jump to move 20 by clicking the drawer log row and verify active highlight sync.
      await page.locator('[data-testid=move-row-20]').click();
      await page.waitForFunction(
        (expected) => document.querySelector('[data-testid=replay-counter]')?.textContent === expected,
        `Move 20 of ${log.length}`,
      );
      await page.locator('[data-testid=move-row-20][aria-current=step]').waitFor();

      // Verify speed toggle.
      await page.locator('[data-testid=replay-speed-2]').click();
      await page.locator('[data-testid=replay-speed-2][aria-pressed=true]').waitFor();

      // On a host slower than the playback, each step waits for the frame before it, so every move is shown.
      const asked: number[] = [];
      let underway = 0;
      let overlapped = false;
      await page.route('**/replay/frame?*', async (route) => {
        overlapped ||= underway++ > 0;
        asked.push(Number(new URL(route.request().url()).searchParams.get('move')));
        await new Promise((done) => setTimeout(done, 700));
        underway--;
        await route.continue();
      });
      await page.locator('[data-testid=replay-play]').click();
      await page.waitForFunction((n) => document.querySelector('[data-testid=replay-counter]')?.textContent === `Move 23 of ${n}`, log.length);
      await page.locator('[data-testid=replay-play]').click();
      assert.equal(overlapped, false);
      assert.deepEqual(asked.slice(0, 3), [21, 22, 23]);
      await page.unrouteAll({ behavior: 'wait' });

      if (process.env.CAPTURE_REPLAY_SCREENSHOT) {
        await page.screenshot({ path: '/tmp/replay-hearts-desktop.png', fullPage: false });
      }

      // Run axe-core accessibility check on the replay view.
      await page.addScriptTag({ content: axeSource });
      const violations = await page.evaluate(async () => {
        const res = await (window as any).axe.run(document, {
          exclude: [['iframe']],
        });
        return res.violations.map((v: any) => `${v.id}: ${v.nodes.map((n: any) => n.target.join(' ')).join(', ')}`);
      });
      assert.deepEqual(violations, [], `axe violations in replay view: ${violations.join('\n')}`);

      // Test Home / End keyboard shortcuts.
      await page.keyboard.press('End');
      await page.waitForFunction(
        (expected) => document.querySelector('[data-testid=replay-counter]')?.textContent === expected,
        `Move ${log.length} of ${log.length}`,
      );
      await page.keyboard.press('Home');
      await page.waitForFunction(
        (expected) => document.querySelector('[data-testid=replay-counter]')?.textContent === expected,
        `Move 0 of ${log.length}`,
      );

      // Exit replay and confirm live iframe was NOT reloaded and Watch replay returns.
      await page.locator('[data-testid=replay-exit]').click();
      await page.locator('[data-testid=replay-bar]').waitFor({ state: 'hidden' });
      await page.locator('[data-testid=watch-replay]').waitFor({ state: 'visible' });
      assert.equal(await page.locator('[data-testid=post-game-summary]').count(), 0, 'leaving the replay returns to the board');
      const sameIframe = await page.evaluate(
        (prev) => document.querySelector('[data-testid=game-holder]')!.shadowRoot!.querySelector('iframe') === prev,
        iframeHandleBefore,
      );
      assert.equal(sameIframe, true, 'exiting replay must preserve the existing game iframe without reloading');
      assert.deepEqual(workerRequests, [], `browser must not request replay-worker or rules.js: ${workerRequests.join(', ')}`);
      assert.deepEqual(pageErrors, [], `unexpected page errors: ${pageErrors.join('; ')}`);
      await page.unroute('**/replay/frame?*');
      const original = await (await fetch(`${stack.apiUrl}/api/v1/tables/${tableId}/replay`)).text();
      await page.getByTestId('watch-replay').click();
      await page.getByTestId('replay-scrubber').fill('7');
      await page.locator('[data-testid=replay-counter]:not([data-seeking])').waitFor();
      await page.locator('button.drawer-toggle').click();
      await page.setViewportSize({ width: 390, height: 844 });
      const bar = page.getByTestId('replay-bar');
      assert.ok(await bar.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      await page.getByTestId('replay-branch').click();
      await page.waitForURL(/\/t\/local-[a-f0-9]+$/);
      await page.locator('[data-testid=seat-view][data-seq="0"]').waitFor();
      assert.equal(await (await fetch(`${stack.apiUrl}/api/v1/tables/${tableId}/replay`)).text(), original);
      await ctx.close();
    } finally {
      await b.close();
    }
  });
});

test('finished table with publicReplay: false shows clear private-replay state while keeping full public log available', async () => {
  await withStack(async (stack) => {
    const pub = await fetch(`${stack.apiUrl}/api/v1/publish`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        manifest: {
          id: 'secret-test',
          name: 'Secret Test',
          version: '0.1.0',
          rules: 'src/index.ts',
          minSeats: 2,
          maxSeats: 2,
          ai: { art: 'none', audio: 'none', text: 'none', code: 'none' },
        },
        files: {
          'rules.js': Buffer.from(PRIVATE_REPLAY_RULES).toString('base64'),
        },
      }),
    });
    assert.equal(pub.status, 200);
    const { linkToken } = (await pub.json()) as { linkToken: string };
    const { joinUrl } = await createTable(stack, linkToken, 2, [0, 1]);

    const b = await browser();
    try {
      const ctx = await b.newContext({ viewport: { width: 1280, height: 860 } });
      const page = await ctx.newPage();
      await page.goto(`${joinUrl}?watch=1`);
      await page.locator('[data-testid=seat-view]').waitFor();
      await toMoves(page);
      await page.locator('[data-testid=watch-replay]').waitFor({ state: 'visible' });

      await page.locator('[data-testid=watch-replay]').click();
      const statusBanner = page.locator('[data-testid=replay-status]');
      await statusBanner.waitFor({ state: 'visible' });
      assert.match((await statusBanner.textContent()) ?? '', /keeps its raw replay private/i);
      assert.equal(await page.locator('[data-testid=watch-replay]').isDisabled(), true);

      // Public move log remains browsable.
      await page.locator('[data-testid=move-log-list]').waitFor({ state: 'visible' });
      assert.equal(await page.locator('[data-testid=move-log-list] > li').count(), 2);

      if (process.env.CAPTURE_REPLAY_SCREENSHOT) {
        await page.screenshot({ path: '/tmp/replay-private-desktop.png', fullPage: false });
      }
      await ctx.close();
    } finally {
      await b.close();
    }
  });
});

test('log drawer immediately removes undone moves after an undo', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    // Two human seats so s0 can make a move and immediately undo it before s1 acts.
    const { tableId, joinUrl } = await createTable(stack, linkToken, 2, []);

    const b = await browser();
    try {
      const ctx = await b.newContext({ viewport: { width: 1280, height: 860 } });
      const page = await ctx.newPage();
      await page.goto(joinUrl);
      await page.locator('input[name=nickname]').fill('Alice');
      await page.locator('[data-testid=join]').click();
      await page.locator('[data-testid=seated]').waitFor();

      await openDrawer(page);
      await apiJoin(stack, tableId, 'Bob');

      // The Table drawer shows an empty log.
      await page.locator('[data-testid=moves-section]').waitFor({ state: 'visible' });
      assert.equal(await page.locator('[data-testid=move-log-list] > li').count(), 0);

      // Make one move in Hex.
      const frame = page.frameLocator('iframe[data-testid=game-frame]');
      await frame.locator('[data-move-index]').first().click();
      await page.locator('[data-testid=confirm-move]').click();
      await page.locator('[data-testid=move-log-list] > li').waitFor({ state: 'visible' });
      assert.equal(await page.locator('[data-testid=move-log-list] > li').count(), 1);
      assert.equal(await page.locator('[data-testid=move-log-list] > li').first().getAttribute('data-seq'), '1');

      // Undo the move and confirm the undone move disappears from the log drawer.
      await page.locator('[data-testid=undo]').click();
      await page.waitForFunction(() => document.querySelectorAll('[data-testid=move-log-list] > li').length === 0);
      assert.equal(await page.locator('[data-testid=move-log-list] > li').count(), 0);

      await ctx.close();
    } finally {
      await b.close();
    }
  });
});

test('replay keyboard shortcuts respect drawer Tablist containment, scrollable move log, and mobile overlayDrawer modal isolation', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hearts`);
    const { tableId, joinUrl } = await createTable(stack, linkToken, 4, [0, 1, 2, 3]);
    const logRes = await fetch(`${stack.apiUrl}/api/v1/tables/${tableId}/log`);
    assert.equal(logRes.status, 200);
    const { log } = (await logRes.json()) as { log: { seq: number; seat: string | null }[] };
    assert.ok(log.length > 50, `expected >50 moves in Hearts match, got ${log.length}`);

    const b = await browser();
    try {
      // 1. Desktop replay: drawer Tablist navigation and .log-list scrolling do not hijack replay state.
      const desktopCtx = await b.newContext({ viewport: { width: 1280, height: 860 }, bypassCSP: true });
      const page = await desktopCtx.newPage();
      await page.goto(`${joinUrl}?watch=1`);
      await page.locator('[data-testid=seat-view]').waitFor();
      await page.locator('iframe[data-testid=game-frame]').waitFor();
      await toMoves(page);
      await page.locator('[data-testid=watch-replay]').click();
      await page.locator('[data-testid=replay-bar]').waitFor({ state: 'visible', timeout: 15_000 });

      // Seek to move 5 so any unintended step back/forward or Home/End jump is immediately observable.
      await page.locator('[data-testid=move-row-5]').click();
      await page.waitForFunction(
        (expected) => document.querySelector('[data-testid=replay-counter]')?.textContent === expected,
        `Move 5 of ${log.length}`,
      );

      // Focus #tab-table and switch tabs using ArrowRight, End, ArrowLeft, Home.
      await page.locator('#tab-table').focus();
      const expectTabAndReplayUnchanged = async (expectedTabId: string, label: string) => {
        const state = await page.evaluate(() => ({
          activeId: document.activeElement?.id ?? null,
          counter: document.querySelector('[data-testid=replay-counter]')?.textContent ?? null,
          playing: document.querySelector('[data-testid=replay-play]')?.getAttribute('aria-pressed') ?? null,
        }));
        assert.equal(state.activeId, expectedTabId, `${label}: active tab should be ${expectedTabId}`);
        assert.equal(state.counter, `Move 5 of ${log.length}`, `${label}: replayIndex must remain unchanged`);
        assert.equal(state.playing, 'false', `${label}: replayPlaying must remain false`);
      };

      await page.keyboard.press('ArrowRight');
      await expectTabAndReplayUnchanged('tab-chat', 'ArrowRight from tab-table');
      // Table chat mute toggle: constant accessible name with aria-pressed state transition.
      const muteBtn = page.locator('[data-testid=chat-mute-toggle]');
      assert.equal((await muteBtn.textContent())?.trim(), 'Mute table chat');
      assert.equal(await muteBtn.getAttribute('aria-pressed'), 'false');
      await muteBtn.click();
      await page.locator('[data-testid=chat-mute-toggle][aria-pressed=true]').waitFor();
      assert.equal((await muteBtn.textContent())?.trim(), 'Mute table chat');
      await muteBtn.click();
      await page.locator('[data-testid=chat-mute-toggle][aria-pressed=false]').waitFor();
      assert.equal((await muteBtn.textContent())?.trim(), 'Mute table chat');
      await page.locator('#tab-chat').focus();
      if (process.env.CAPTURE_REPLAY_SCREENSHOT) {
        await page.screenshot({ path: '/tmp/replay-desktop-drawer-tabs.png', fullPage: false });
      }
      await page.keyboard.press('End');
      await expectTabAndReplayUnchanged('tab-report', 'End on drawer tablist');
      await page.keyboard.press('ArrowLeft');
      await expectTabAndReplayUnchanged('tab-rules', 'ArrowLeft from tab-report');
      await page.keyboard.press('Home');
      await expectTabAndReplayUnchanged('tab-table', 'Home on drawer tablist');

      // Focus .log-list and verify Space, End, and Home scroll the move log without altering replay state.
      const moveLog = page.locator('[data-testid=move-log-list]');
      await moveLog.evaluate(async (el) => {
        el.addEventListener('scrollend', () => ((window as any).logRestedAt = el.scrollTop));
        el.scrollTop = 0;
        (el as HTMLElement).focus();
        // The scroll just set reports its own end in the next frame.
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      });
      // Chromium drops a scroll key pressed in the last pixels of the scroll before it, so each key waits for the list to come to rest.
      const scrollLog = async (key: string, to: 'below the top' | 'the end' | 'the top') => {
        await page.evaluate(() => { (window as any).logRestedAt = null; });
        await page.keyboard.press(key);
        await page.waitForFunction((to) => {
          const el = document.querySelector('[data-testid=move-log-list]')!;
          const at: number | null = (window as any).logRestedAt;
          if (at === null) return false;
          return to === 'the top' ? at === 0 : to === 'the end' ? at + el.clientHeight >= el.scrollHeight - 4 : at > 0;
        }, to);
      };
      const canScroll = await moveLog.evaluate((el) => el.scrollHeight > el.clientHeight);
      assert.equal(canScroll, true, 'move-log-list should overflow and be scrollable');

      await scrollLog('Space', 'below the top');
      assert.equal(await page.locator('[data-testid=replay-counter]').textContent(), `Move 5 of ${log.length}`, 'Space on .log-list must not change replayIndex');
      assert.equal(await page.locator('[data-testid=replay-play]').getAttribute('aria-pressed'), 'false', 'Space on .log-list must not start playback');

      await scrollLog('End', 'the end');
      assert.equal(await page.locator('[data-testid=replay-counter]').textContent(), `Move 5 of ${log.length}`, 'End on .log-list must not jump replay');

      await scrollLog('Home', 'the top');
      assert.equal(await page.locator('[data-testid=replay-counter]').textContent(), `Move 5 of ${log.length}`, 'Home on .log-list must not jump replay');

      // Pressing Space on a move row button still activates that row to seek to that move.
      await page.locator('[data-testid=move-row-10]').focus();
      await page.keyboard.press('Space');
      await page.waitForFunction(
        (expected) => document.querySelector('[data-testid=replay-counter]')?.textContent === expected,
        `Move 10 of ${log.length}`,
      );

      // Focus outside the drawer (document.body) with no modal open: board-level replay shortcuts still work.
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.keyboard.press('ArrowRight');
      await page.waitForFunction(
        (expected) => document.querySelector('[data-testid=replay-counter]')?.textContent === expected,
        `Move 11 of ${log.length}`,
      );
      await page.keyboard.press('ArrowLeft');
      await page.waitForFunction(
        (expected) => document.querySelector('[data-testid=replay-counter]')?.textContent === expected,
        `Move 10 of ${log.length}`,
      );
      await page.keyboard.press('End');
      await page.waitForFunction(
        (expected) => document.querySelector('[data-testid=replay-counter]')?.textContent === expected,
        `Move ${log.length} of ${log.length}`,
      );
      await page.keyboard.press('Home');
      await page.waitForFunction(
        (expected) => document.querySelector('[data-testid=replay-counter]')?.textContent === expected,
        `Move 0 of ${log.length}`,
      );
      const playBtn = page.locator('[data-testid=replay-play]');
      assert.equal(await playBtn.getAttribute('aria-label'), 'Play replay');
      assert.equal(await playBtn.getAttribute('title'), 'Play replay (Space)');
      await page.keyboard.press('Space');
      await page.locator('[data-testid=replay-play][aria-pressed=true]').waitFor();
      assert.equal(await playBtn.getAttribute('aria-label'), 'Play replay');
      assert.equal(await playBtn.getAttribute('title'), 'Play replay (Space)');
      await page.keyboard.press('Space');
      await page.locator('[data-testid=replay-play][aria-pressed=false]').waitFor();
      assert.equal(await playBtn.getAttribute('aria-label'), 'Play replay');
      assert.equal(await playBtn.getAttribute('title'), 'Play replay (Space)');
      // With the desktop drawer still open, Escape closes the drawer first (via defaultPrevented), then exits replay.
      await page.keyboard.press('Escape');
      await page.locator('#table-drawer[data-open="false"]').waitFor({ state: 'hidden' });
      await page.locator('[data-testid=replay-bar]').waitFor({ state: 'visible' });
      await page.keyboard.press('Escape');
      await page.locator('[data-testid=replay-bar]').waitFor({ state: 'hidden' });
      await desktopCtx.close();

      // 2. Mobile replay: overlayDrawer marks ReplayBar inert and blocks all global replay shortcuts.
      const mobileCtx = await b.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, bypassCSP: true });
      const mobilePage = await mobileCtx.newPage();
      await mobilePage.goto(`${joinUrl}?watch=1`);
      await mobilePage.locator('[data-testid=seat-view]').waitFor();
      await mobilePage.locator('iframe[data-testid=game-frame]').waitFor();
      await mobilePage.locator('[data-testid=summary-close]').click();
      await mobilePage.locator('[data-testid=post-game-summary]').waitFor({ state: 'detached' });
      await mobilePage.locator('[data-testid=watch-replay]').click();
      await mobilePage.locator('[data-testid=replay-bar]').waitFor({ state: 'visible', timeout: 15_000 });

      // Open overlayDrawer on mobile and seek to move 5 from the move log.
      await openDrawer(mobilePage);
      await mobilePage.locator('#table-drawer[data-overlay="true"][role="dialog"][aria-modal="true"]').waitFor();
      await mobilePage.locator('[data-testid=move-row-5]').click();
      await mobilePage.waitForFunction(
        (expected) => document.querySelector('[data-testid=replay-counter]')?.textContent === expected,
        `Move 5 of ${log.length}`,
      );
      const replayBarInert = await mobilePage.locator('[data-testid=replay-bar]').evaluate((el) => (el as HTMLElement).inert);
      assert.equal(replayBarInert, true, 'ReplayBar must be inert while overlayDrawer is open');

      if (process.env.CAPTURE_REPLAY_SCREENSHOT) {
        await mobilePage.screenshot({ path: '/tmp/replay-mobile-overlay-drawer.png', fullPage: false });
      }

      // Focus the drawer container itself (not a button) so only modal isolation blocks Space/arrows/Home/End.
      await mobilePage.locator('#table-drawer').focus();
      for (const key of ['Space', 'ArrowLeft', 'ArrowRight', 'Home', 'End']) {
        await mobilePage.keyboard.press(key);
      }
      await mobilePage.waitForTimeout(150);
      assert.equal(
        await mobilePage.locator('[data-testid=replay-counter]').textContent(),
        `Move 5 of ${log.length}`,
        'overlayDrawer must block all replay navigation keys',
      );
      assert.equal(
        await mobilePage.locator('[data-testid=replay-play]').getAttribute('aria-pressed'),
        'false',
        'overlayDrawer must block Space replay playback toggle',
      );

      // Escape closes the overlayDrawer without exiting replay.
      await mobilePage.keyboard.press('Escape');
      await mobilePage.locator('#table-drawer[data-open="false"]').waitFor({ state: 'hidden' });
      await mobilePage.locator('[data-testid=replay-bar]').waitFor({ state: 'visible' });
      assert.equal(
        await mobilePage.locator('[data-testid=replay-counter]').textContent(),
        `Move 5 of ${log.length}`,
        'closing overlayDrawer with Escape must keep replay open at the same move',
      );

      // With overlayDrawer closed, Escape now exits replay.
      await mobilePage.keyboard.press('Escape');
      await mobilePage.locator('[data-testid=replay-bar]').waitFor({ state: 'hidden' });
      await mobileCtx.close();
    } finally {
      await b.close();
    }
  });
});
