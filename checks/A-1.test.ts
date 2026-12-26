// A-1: PRD §9 Tier A gate. No Critical or Serious axe violations; nothing clipped at 375x812, 768x1024, 1440x900;
// touch targets >= 44x44 on mobile; contrast 4.5:1; INP <= 200 ms. ADR 0005 replaced ADR 0001's 150 KB gzipped cap
// with PRD §9's gate, which puts presentation quality before a byte ceiling: initial JS+CSS is measured and
// printed, and real-device startup is S-5's to validate.
import { selectPart } from '../scripts/test-parts.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';
import { browser, createTable, join as takeSeat, openDrawer, push, root, withStack } from './lib.ts';

const VIEWPORTS = [
  { width: 375, height: 812, mobile: true },
  { width: 768, height: 1024, mobile: false },
  { width: 1440, height: 900, mobile: false },
];
const axeSource = readFileSync(join(root, 'node_modules/axe-core/axe.min.js'), 'utf8');

async function audit(frame: any, mobile: boolean, where: string) {
  await frame.evaluate(axeSource);
  const r = await frame.evaluate(async () => (window as any).axe.run(document, { resultTypes: ['violations'] }));
  const bad = r.violations.filter((v: any) => v.impact === 'critical' || v.impact === 'serious' || v.id === 'color-contrast');
  assert.deepEqual(bad.map((v: any) => `${v.id}: ${v.nodes.map((n: any) => n.target).join(' ')}`), [], `${where}: axe`);
  const layout = await frame.evaluate((mobile: boolean) => {
    const w = document.documentElement.clientWidth;
    const problems: string[] = [];
    if (document.documentElement.scrollWidth > w + 1) problems.push(`page scrolls sideways (${document.documentElement.scrollWidth} > ${w})`);
    // A game frame must be as tall as its content: a frame that scrolls inside a fixed height hides part of the board.
    if (window.top !== window && document.documentElement.scrollHeight > innerHeight + 1) problems.push(`frame scrolls inside its height (${document.documentElement.scrollHeight} > ${innerHeight})`);
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (!r.width || !r.height || style.visibility === 'hidden') continue;
      const scroller = el.closest('[data-scroll-x]');
      if (!scroller && (r.right > w + 1 || r.left < -1)) problems.push(`clipped: ${el.tagName}.${el.className} ${Math.round(r.left)}..${Math.round(r.right)} of ${w}`);
      const target = el.matches('button, a[href], input, select, [role=button], [data-move-index]');
      const minTarget = mobile ? 44 : 24;
      if (target && (r.width < minTarget || r.height < minTarget)) problems.push(`small target: ${el.tagName} ${el.textContent?.trim().slice(0, 20)} ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    return problems.slice(0, 10);
  }, mobile);
  assert.deepEqual(layout, [], `${where}: layout`);
  const labelInName = await frame.evaluate(() => {
    const strip = (s: string) => s.replace(/[\p{So}\p{Sk}\u2022\u00b7]/gu, ' ').replace(/\s+/g, ' ').trim();
    const visibleText = (root: HTMLElement): string => {
      const parts: string[] = [];
      const walk = (node: Node) => {
        if (node.nodeType === Node.TEXT_NODE) {
          parts.push(node.textContent ?? '');
          return;
        }
        if (node.nodeType !== Node.ELEMENT_NODE) return;
        const el = node as HTMLElement;
        if (el.tagName === 'KBD' || el.classList.contains('sr-only')) return;
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden') return;
        for (const child of el.childNodes) walk(child);
      };
      walk(root);
      return strip(parts.join(' '));
    };
    const mismatches: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('button[aria-label], a[href][aria-label], [role=button][aria-label]')) {
      const r = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      if (!r.width || !r.height || st.visibility === 'hidden' || st.display === 'none') continue;
      const visible = visibleText(el);
      if (!visible) continue;
      const aria = strip(el.getAttribute('aria-label') ?? '');
      if (!aria.toLowerCase().includes(visible.toLowerCase())) {
        mismatches.push(`${el.tagName}.${el.className}: visible "${visible}" not in aria-label "${aria}"`);
      }
    }
    return mismatches.slice(0, 10);
  });
  assert.deepEqual(labelInName, [], `${where}: label-in-name`);
}

// bypassCSP lets axe be injected into the frame; R-2 checks the frame's CSP itself.
const part = selectPart(import.meta.filename);
const TABLES = [
  { game: 'hearts', seats: 4, bots: [1, 2, 3] },
  { game: 'hex', seats: 2, bots: [1] },
  { game: 'terraces', seats: 2, bots: [1] },
  { game: 'go', seats: 2, bots: [1] },
  { game: 'reversi', seats: 2, bots: [1] },
  { game: 'chess', seats: 2, bots: [1] },
  { game: 'shogi', seats: 2, bots: [1] },
  { game: 'xiangqi', seats: 2, bots: [1] },
  { game: 'draughts', seats: 2, bots: [1] },
  { game: 'spades', seats: 4, bots: [1, 2, 3] },
  { game: 'cribbage', seats: 2, bots: [1] },
  { game: 'oh-hell', seats: 7, bots: [1, 2, 3, 4, 5, 6] },
  { game: 'bridge', seats: 4, bots: [1, 2, 3] },
  { game: 'gin-rummy', seats: 2, bots: [1] },
  { game: 'euchre', seats: 4, bots: [1, 2, 3] },
  { game: 'five-hundred', seats: 4, bots: [1, 2, 3] },
  { game: 'backgammon', seats: 2, bots: [1] },
  { game: 'crokinole', seats: 2, bots: [1] },
  { game: 'dominoes', seats: 4, bots: [1, 2, 3] },
].filter((_, i) => part(['first', 'second', 'third'][i % 3]));

if (TABLES.length) test('join page, a seated table of every reference game, and the queue pass Tier A at three viewports', async () => {
  await withStack(async (stack) => {
    const links: Record<string, string> = {};
    await Promise.all(TABLES.map(async (t) => void (links[t.game] = (await push(stack, `${root}/packages/games/${t.game}`)).linkToken)));
    const b = await browser();
    try {
      for (const vp of VIEWPORTS) {
        for (const t of TABLES) {
          const ctx = await b.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.mobile, hasTouch: vp.mobile, bypassCSP: true });
          const page = await ctx.newPage();
          const { joinUrl } = await createTable(stack, links[t.game], t.seats, t.bots);
          await page.goto(joinUrl);
          if (t.game === 'hearts') await audit(page.mainFrame(), vp.mobile, `join ${vp.width}`);
          await page.locator('input[name=nickname]').fill('a11y');
          await page.locator('[data-testid=join]').click();
          await page.locator('[data-testid=seat-view][data-your-turn=true]').waitFor();
          await audit(page.mainFrame(), vp.mobile, `${t.game} table ${vp.width}`);
          const game = page.frames().find((f) => f !== page.mainFrame())!;
          // The shell sizes the frame from the frame's own report, a message or two after the first paint.
          await game.waitForFunction(() => document.documentElement.scrollHeight <= innerHeight + 1, null, { timeout: 3000 }).catch(() => {});
          await audit(game, vp.mobile, `${t.game} frame ${vp.width}`);
          if (vp.width === 1440 && vp.height === 900) {
            const overflow = await game.evaluate(() => {
              const area = document.querySelector<HTMLElement>('.stage-area');
              if (!area) return null;
              return { x: area.scrollWidth - area.clientWidth, y: area.scrollHeight - area.clientHeight };
            });
            assert.ok(overflow && overflow.x <= 1 && overflow.y <= 1, `${t.game} 1440x900 stage-area overflow: ${JSON.stringify(overflow)}`);
          }
          // Seated Hearts starts in the passing phase, so a hand card is labelled Pass, not Play (decisions.tsv row 42).
          if (t.game === 'hearts') {
            await game.locator('[data-card][aria-label$=", pass"]').first().waitFor({ timeout: 5000 });
            assert.equal(await game.locator('[data-card][aria-label$=", play"]').count(), 0, 'a hand card says play while passing');
          }
          if (t.game === 'hearts') {
            await page.goto(`${stack.shellUrl}/queue`);
            await audit(page.mainFrame(), vp.mobile, `queue ${vp.width}`);
          }
          await ctx.close();
        }
      }
    } finally {
      await b.close();
    }
  });
});

if (part('other')) test('a game laid out for the viewport gets the whole play area and the page never scrolls; one that spills gets the flow layout', async () => {
  await withStack(async (stack) => {
    const full = (await push(stack, `${root}/checks/fixtures/fullscreen`)).linkToken;
    const spill = (await push(stack, `${root}/checks/fixtures/spill`)).linkToken;
    const b = await browser();
    try {
      for (const vp of [...VIEWPORTS, { width: 844, height: 390, mobile: true }]) {
        const ctx = await b.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.mobile, hasTouch: vp.mobile });
        const page = await ctx.newPage();
        const where = `${vp.width}x${vp.height}`;
        const seat = async (link: string, seats: number, bots: number[]) => {
          const { joinUrl } = await createTable(stack, link, seats, bots);
          await page.goto(joinUrl);
          await page.locator('input[name=nickname]').fill('a1');
          await page.locator('[data-testid=join]').click();
          await page.locator('[data-testid=seat-view][data-your-turn=true]').waitFor();
          await page.waitForTimeout(300);
        };
        await seat(full, 2, [1]);
        const fit = await page.evaluate(() => {
          const f = document.querySelector('[data-testid=game-holder]')!.getBoundingClientRect();
          const used = [...document.querySelectorAll('.top, .table > .actionbar')].reduce((n, e) => n + e.getBoundingClientRect().height, 0);
          return { immersive: document.documentElement.classList.contains('immersive'), scroll: document.documentElement.scrollHeight - innerHeight, frame: Math.round(f.height), room: Math.round(innerHeight - used) };
        });
        assert.equal(fit.immersive, true, `${where}: full-viewport game is immersive`);
        assert.ok(fit.scroll <= 1, `${where}: the page scrolls ${fit.scroll} px`);
        assert.ok(Math.abs(fit.frame - fit.room) <= 2, `${where}: the frame is ${fit.frame} px tall, the play area ${fit.room} px`);
        // Content that spills past a full-height body still counts: the shell falls back to the flow layout and the frame grows to fit.
        await seat(spill, 2, [1]);
        await page.waitForFunction(() => document.querySelector('.table')?.classList.contains('flow'), null, { timeout: 5000 });
        const h = await page.locator('iframe[data-testid=game-frame]').evaluate((f) => f.getBoundingClientRect().height);
        assert.ok(h >= 1600, `${where}: the spilling game's frame is ${h} px tall`);
        await ctx.close();
      }
    } finally {
      await b.close();
    }
  });
});

if (part('other')) test('initial JS+CSS for a seated table is measured, and interactions stay under 200 ms', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hearts`);
    const { joinUrl } = await createTable(stack, linkToken, 4, [1, 2, 3]);
    const b = await browser();
    try {
      const page = await b.newPage({ viewport: { width: 375, height: 812 } });
      let bytes = 0;
      let shellBytes = 0;
      const reads: Promise<unknown>[] = [];
      page.on('response', (res) => {
        const type = res.headers()['content-type'] ?? '';
        if (/javascript|css/.test(type)) reads.push(res.body().then((b) => {
          const gz = gzipSync(b).length;
          bytes += gz;
          if (res.url().startsWith(stack.shellUrl)) shellBytes += gz;
        }, () => {}));
      });
      await page.goto(joinUrl);
      // Join the way a person does: after the page has loaded and painted. Playwright otherwise clicks Join about
      // 200 ms into the load; that click's next paint then waited 128-344 ms on load-time rendering with 1-4 ms of
      // its own script and no script in the long animation frame. Settled first, the same click measures under 16 ms
      // and is still counted below (docs/decisions.tsv, A-1 flake).
      await page.waitForLoadState('load');
      await page.locator('[data-testid=game-holder]:not([data-loading])').waitFor();
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      await page.locator('input[name=nickname]').fill('perf');
      await page.evaluate(() => ((window as any).__step = 'join'));
      await page.locator('[data-testid=join]').click();
      await page.locator('[data-testid=seat-view][data-your-turn=true]').waitFor();
      // The frame's legal moves are drawn, so its script and styles have loaded; then count every body read.
      // (A networkidle wait here hung intermittently in Playwright with no request in flight.)
      await page.frameLocator('iframe[data-testid=game-frame]').locator('[data-move-index]').first().waitFor();
      await Promise.all(reads);
      const { a1 } = JSON.parse(readFileSync(join(root, 'scripts/size-perf.baseline.json'), 'utf8'));
      console.log(`initial JS+CSS: ${(bytes / 1024).toFixed(1)} KB gzipped (${bytes}/${a1.tableJsCssGzipBudgetBytes} B; shell ${shellBytes}/${a1.shellJsCssGzipBudgetBytes} B)`);
      assert.ok(bytes > 0, 'the table loaded its JS and CSS');
      assert.ok(shellBytes > 0 && shellBytes <= a1.shellJsCssGzipBudgetBytes, `shell JS+CSS gzipped ${shellBytes} B exceeds budget ${a1.shellJsCssGzipBudgetBytes} B`);
      assert.ok(bytes <= a1.tableJsCssGzipBudgetBytes, `initial JS+CSS gzipped ${bytes} B exceeds budget ${a1.tableJsCssGzipBudgetBytes} B`);

      // Every event-timing entry that belongs to an interaction, with its phases, so a slow run names its culprit.
      const observe = (where: string) => {
        (window as any).__entries = [];
        new PerformanceObserver((list) => {
          for (const e of list.getEntries() as any[])
            if (e.interactionId)
              (window as any).__entries.push({
                where,
                step: (window as any).__step ?? '?',
                name: e.name,
                target: e.target ? `${e.target.tagName}${e.target.dataset?.testid ? `[${e.target.dataset.testid}]` : ''}` : '',
                start: Math.round(e.startTime),
                inputDelay: Math.round(e.processingStart - e.startTime),
                processing: Math.round(e.processingEnd - e.processingStart),
                presentation: Math.round(e.startTime + e.duration - e.processingEnd),
                duration: e.duration,
              });
        }).observe({ type: 'event', buffered: true, durationThreshold: 16 } as any);
        (window as any).__loafs = [];
        new PerformanceObserver((list) => {
          for (const e of list.getEntries() as any[])
            (window as any).__loafs.push({
              where,
              start: Math.round(e.startTime),
              duration: Math.round(e.duration),
              blocking: Math.round(e.blockingDuration),
              renderStart: Math.round(e.renderStart),
              styleLayoutStart: Math.round(e.styleAndLayoutStart),
              scripts: (e.scripts ?? []).map((s: any) => ({ invoker: s.invoker, type: s.invokerType, src: String(s.sourceURL).split('/').at(-1), fn: s.sourceFunctionName, ms: Math.round(s.duration) })),
            });
        }).observe({ type: 'long-animation-frame', buffered: true } as any);
      };
      const game = page.frames().find((f) => f !== page.mainFrame())!;
      await page.evaluate(observe, 'shell');
      await game.evaluate(observe, 'frame');
      const step = (label: string) => Promise.all([page, game].map((f) => f.evaluate((l) => ((window as any).__step = l), label)));
      for (let i = 0; i < 3; i++) {
        await page.locator('[data-testid=seat-view][data-your-turn=true]').waitFor();
        await step(`pick ${i}`);
        const cards = page.frameLocator('iframe[data-testid=game-frame]').locator('[data-move-index]');
        await cards.first().click();
        // Batch pass stages three cards locally before enabling the shell Confirm button.
        for (let k = 1; k < 3 && (await page.locator('[data-testid=confirm-move]').isDisabled()); k++) {
          await cards.first().click();
        }
        await step(`confirm ${i}`);
        const seq = await page.locator('[data-testid=seat-view]').getAttribute('data-seq');
        await page.locator('[data-testid=confirm-move]').click();
        // Wait for the confirmed move's frame. A fixed 300 ms wait let a slow room leave the old frame up, so the
        // next pick landed on the stale seq, the new frame dropped it, and Confirm stayed disabled (A-1 flake, run 3).
        await page.waitForFunction((s) => { const now = document.querySelector('[data-testid=seat-view]')?.getAttribute('data-seq'); return now != null && now !== s; }, seq);
      }
      const entries = [...(await page.evaluate(() => (window as any).__entries)), ...(await game.evaluate(() => (window as any).__entries))];
      const worst = entries.reduce((a: any, b: any) => (b.duration > (a?.duration ?? -1) ? b : a), null);
      const inp = worst?.duration ?? 0;
      console.log(`worst interaction: ${inp} ms ${JSON.stringify(worst)}`);
      const joins = entries.filter((e: any) => e.step === 'join');
      console.log(`join interaction: ${joins.length ? Math.max(...joins.map((e: any) => e.duration)) : 'under 16'} ms`);
      if (inp > 200) {
        const loafs = [...(await page.evaluate(() => (window as any).__loafs)), ...(await game.evaluate(() => (window as any).__loafs))];
        console.log(`all interaction entries: ${JSON.stringify(entries)}`);
        console.log(`long animation frames: ${JSON.stringify(loafs)}`);
      }
      assert.ok(inp <= 200);
    } finally {
      await b.close();
    }
  });
});

if (part('other')) test('fine-pointer targets stay at least 24x24 CSS px without overlap on zoomed and drawer-split desktop viewports', async () => {
  await withStack(async (stack) => {
    const hex = (await push(stack, `${root}/packages/games/hex`)).linkToken;
    const b = await browser();
    try {
      const cases = [
        { name: '200% zoom (720x450)', width: 720, height: 450, openDrawer: false },
        { name: '400% zoom (360x225)', width: 360, height: 225, openDrawer: false },
        { name: '1024x500 with drawer open', width: 1024, height: 500, openDrawer: true },
      ];
      for (const c of cases) {
        const ctx = await b.newContext({ viewport: { width: c.width, height: c.height }, isMobile: false, hasTouch: false, bypassCSP: true });
        const page = await ctx.newPage();
        const { joinUrl } = await createTable(stack, hex, 2, [1]);
        await page.goto(joinUrl);
        await page.locator('input[name=nickname]').fill('fine');
        await page.locator('[data-testid=join]').click();
        await page.locator('[data-testid=seat-view][data-your-turn=true]').waitFor();
        if (c.openDrawer) {
          await openDrawer(page);
        }
        const game = page.frames().find((f) => f !== page.mainFrame())!;
        await game.locator('.mirror-target').first().waitFor();
        await audit(game, false, `hex ${c.name}`);
        const check = await game.evaluate(() => {
          const rects = [...document.querySelectorAll<HTMLElement>('.mirror-target')].map((el) => {
            const r = el.getBoundingClientRect();
            return { label: el.getAttribute('aria-label') ?? '', left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
          });
          const small = rects.filter((r) => r.width < 24 || r.height < 24);
          const overlaps: string[] = [];
          for (let i = 0; i < rects.length; i++) {
            for (let j = i + 1; j < rects.length; j++) {
              const a = rects[i];
              const b = rects[j];
              if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) {
                overlaps.push(`${a.label} overlaps ${b.label}`);
                if (overlaps.length >= 5) break;
              }
            }
            if (overlaps.length >= 5) break;
          }
          return { count: rects.length, small, overlaps };
        });
        assert.ok(check.count === 121, `${c.name}: expected 121 hex cells, got ${check.count}`);
        assert.deepEqual(check.small, [], `${c.name}: small targets`);
        assert.deepEqual(check.overlaps, [], `${c.name}: overlapping targets`);
        await ctx.close();
      }
    } finally {
      await b.close();
    }
  });
});

if (part('other')) test('Hearts pass cards satisfy label-in-name and expose aria-pressed in both batch-pass and non-batch pass modes', async () => {
  await withStack(async (stack) => {
    const hearts = (await push(stack, `${root}/packages/games/hearts`)).linkToken;
    // Two human seats and two bots: after seat 0 confirms 3 pass cards, the table stays in pass phase with v.myPicks populated.
    const { tableId, joinUrl } = await createTable(stack, hearts, 4, [2, 3]);
    const b = await browser();
    try {
      const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, bypassCSP: true });
      const page = await ctx.newPage();
      await page.goto(joinUrl);
      await page.locator('input[name=nickname]').fill('hearts-a11y');
      await page.locator('[data-testid=join]').click();
      await page.locator('[data-testid=waiting-lobby]').waitFor();
      await takeSeat(stack, tableId, 'second');
      await page.locator('[data-testid=seat-view][data-your-turn=true]').waitFor();

      const game = page.frames().find((f) => f !== page.mainFrame())!;
      const legalCards = game.locator('[data-card][data-move-index]');
      await legalCards.first().waitFor();

      // 1. Batch-pass mode: staging three cards sets aria-pressed="true" and includes "pick" in aria-label.
      const pickedCodes: string[] = [];
      for (let i = 0; i < 3; i++) {
        const nextCard = game.locator('[data-card][data-move-index]').first();
        const code = (await nextCard.getAttribute('data-card'))!;
        pickedCodes.push(code);
        await nextCard.click();
        await game.waitForFunction((c) => document.querySelector(`[data-card="${c}"]`)?.getAttribute('aria-pressed') === 'true', code);
        const stagedLabel = (await game.locator(`[data-card="${code}"]`).getAttribute('aria-label')) ?? '';
        assert.match(stagedLabel, /pick/i, `staged batch-pass card label "${stagedLabel}" should include "pick"`);
      }
      await audit(game, false, 'hearts batch-pass staged');

      // 2. Confirm pass: cards move into v.myPicks (non-batch pass mode) and expose aria-pressed="true" with "passed" in aria-label.
      await page.locator('[data-testid=confirm-move]').click();
      await game.waitForFunction(
        (codes: string[]) =>
          codes.every((c) => {
            const el = document.querySelector(`[data-card="${c}"]`);
            return el?.getAttribute('aria-pressed') === 'true' && /passed/i.test(el?.getAttribute('aria-label') ?? '');
          }),
        pickedCodes,
        { timeout: 5000 },
      );
      for (const code of pickedCodes) {
        const passedBtn = game.locator(`[data-card="${code}"]`);
        assert.equal(await passedBtn.getAttribute('aria-pressed'), 'true');
        assert.match((await passedBtn.getAttribute('aria-label')) ?? '', /passed/i);
      }
      await audit(game, false, 'hearts non-batch pass picked');

      await ctx.close();
    } finally {
      await b.close();
    }
  });
});
