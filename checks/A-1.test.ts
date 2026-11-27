// A-1: PRD §9 Tier A gate. No critical axe violations; nothing clipped at 375x812, 768x1024, 1440x900;
// touch targets >= 44x44 on mobile; contrast 4.5:1; initial JS+CSS under 150 KB gzipped; INP <= 200 ms.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';
import { browser, createTable, push, root, withStack } from './lib.ts';

const VIEWPORTS = [
  { width: 375, height: 812, mobile: true },
  { width: 768, height: 1024, mobile: false },
  { width: 1440, height: 900, mobile: false },
];
const axeSource = readFileSync(join(root, 'node_modules/axe-core/axe.min.js'), 'utf8');

async function audit(frame: any, mobile: boolean, where: string) {
  await frame.evaluate(axeSource);
  const r = await frame.evaluate(async () => (window as any).axe.run(document, { resultTypes: ['violations'] }));
  const bad = r.violations.filter((v: any) => v.impact === 'critical' || v.id === 'color-contrast');
  assert.deepEqual(bad.map((v: any) => `${v.id}: ${v.nodes.map((n: any) => n.target).join(' ')}`), [], `${where}: axe`);
  const layout = await frame.evaluate((mobile: boolean) => {
    const w = document.documentElement.clientWidth;
    const problems: string[] = [];
    if (document.documentElement.scrollWidth > w + 1) problems.push(`page scrolls sideways (${document.documentElement.scrollWidth} > ${w})`);
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (!r.width || !r.height || style.visibility === 'hidden') continue;
      const scroller = el.closest('[data-scroll-x]');
      if (!scroller && (r.right > w + 1 || r.left < -1)) problems.push(`clipped: ${el.tagName}.${el.className} ${Math.round(r.left)}..${Math.round(r.right)} of ${w}`);
      const target = el.matches('button, a[href], input, select, [role=button], [data-move-index]');
      if (mobile && target && (r.width < 44 || r.height < 44)) problems.push(`small target: ${el.tagName} ${el.textContent?.trim().slice(0, 20)} ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    return problems.slice(0, 10);
  }, mobile);
  assert.deepEqual(layout, [], `${where}: layout`);
}

// bypassCSP lets axe be injected into the frame; R-2 checks the frame's CSP itself.
const TABLES = [
  { game: 'hearts', seats: 4, bots: [1, 2, 3] },
  { game: 'hex', seats: 2, bots: [1] },
  { game: 'terraces', seats: 2, bots: [1] },
];

test('join page, a seated table of every reference game, and the queue pass Tier A at three viewports', async () => {
  await withStack(async (stack) => {
    const links: Record<string, string> = {};
    for (const t of TABLES) links[t.game] = (await push(stack, `${root}/packages/games/${t.game}`)).linkToken;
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
          await audit(game, vp.mobile, `${t.game} frame ${vp.width}`);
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

test('initial JS+CSS for a seated table is under 150 KB gzipped, and interactions stay under 200 ms', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hearts`);
    const { joinUrl } = await createTable(stack, linkToken, 4, [1, 2, 3]);
    const b = await browser();
    try {
      const page = await b.newPage({ viewport: { width: 375, height: 812 } });
      let bytes = 0;
      page.on('response', async (res) => {
        const type = res.headers()['content-type'] ?? '';
        if (/javascript|css/.test(type)) bytes += gzipSync(await res.body().catch(() => Buffer.alloc(0))).length;
      });
      await page.goto(joinUrl);
      await page.locator('input[name=nickname]').fill('perf');
      await page.locator('[data-testid=join]').click();
      await page.locator('[data-testid=seat-view][data-your-turn=true]').waitFor();
      await page.waitForLoadState('networkidle');
      console.log(`initial JS+CSS: ${(bytes / 1024).toFixed(1)} KB gzipped`);
      assert.ok(bytes > 0 && bytes < 150 * 1024);

      const observe = () => {
        (window as any).__inp = 0;
        new PerformanceObserver((list) => {
          for (const e of list.getEntries() as any[]) if (e.interactionId) (window as any).__inp = Math.max((window as any).__inp, e.duration);
        }).observe({ type: 'event', buffered: true, durationThreshold: 16 } as any);
      };
      const game = page.frames().find((f) => f !== page.mainFrame())!;
      await page.evaluate(observe);
      await game.evaluate(observe);
      for (let i = 0; i < 3; i++) {
        await page.locator('[data-testid=seat-view][data-your-turn=true]').waitFor();
        await page.frameLocator('iframe[data-testid=game-frame]').locator('[data-move-index]').first().click();
        await page.locator('[data-testid=confirm-move]').click();
        await page.waitForTimeout(300);
      }
      const inp = Math.max(await page.evaluate(() => (window as any).__inp), await game.evaluate(() => (window as any).__inp));
      console.log(`worst interaction: ${inp} ms`);
      assert.ok(inp <= 200);
    } finally {
      await b.close();
    }
  });
});
