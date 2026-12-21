// Two-colour dual-ring focus indicators (WCAG 2.2 SC 1.4.11, SC 2.4.7, C40, G195) inside an unclipped stage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TOKENS_CSS } from '@boardgamecommons/core';
import { browser, createTable, push, root, withStack } from '../../../checks/lib.ts';

const TABLE_CSS = readFileSync(join(root, 'packages/presentation/src/table.css'), 'utf8');

const BOARD_FILLS: Record<string, string> = {
  'Hearts baize': '#1d4a35',
  'Hex board': '#1c2026',
  'Hex legal cell': '#3a424d',
  'Terraces legal cell': '#d9cba8',
  'Terraces sky': '#e7dcc0',
  'Terraces wall': '#8a7a5a',
};

function parseRgb(css: string): [number, number, number] {
  const hex = css.trim().match(/^#([0-9a-f]{6})$/i);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)) as [number, number, number];
  const rgb = css.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  throw new Error(`unparsed colour: ${css}`);
}

function luminance(css: string): number {
  const [r, g, b] = parseRgb(css).map((n) => {
    const c = n / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

test('two-colour focus tokens meet >= 3:1 contrast against all board fills in all four themes and forced-colors', async () => {
  const b = await browser();
  try {
    const themes = [
      { name: 'Light', colorScheme: 'light' as const, contrast: 'standard' },
      { name: 'Dark', colorScheme: 'dark' as const, contrast: 'standard' },
      { name: 'High Contrast Light', colorScheme: 'light' as const, contrast: 'more' },
      { name: 'High Contrast Dark', colorScheme: 'dark' as const, contrast: 'more' },
    ];

    for (const theme of themes) {
      const ctx = await b.newContext({ colorScheme: theme.colorScheme });
      const page = await ctx.newPage();
      await page.setContent(`
        <html data-contrast="${theme.contrast}">
          <head><style>${TOKENS_CSS}\n${TABLE_CSS}</style></head>
          <body>
            <div class="table">
              <div class="stage-area">
                <div class="stage" style="--aspect: 1.5">
                  <div class="stage-canvas"></div>
                  <svg class="stage-svg"></svg>
                  <div class="mirror">
                    <button type="button" class="mirror-target" style="left:50%;top:50%;width:10%;height:10%">Card</button>
                  </div>
                </div>
              </div>
            </div>
          </body>
        </html>
      `);

      await page.keyboard.press('Tab');
      const info = await page.evaluate(() => {
        const rootStyle = getComputedStyle(document.documentElement);
        const area = getComputedStyle(document.querySelector('.stage-area')!);
        const stage = getComputedStyle(document.querySelector('.stage')!);
        const canvas = getComputedStyle(document.querySelector('.stage-canvas')!);
        const svg = getComputedStyle(document.querySelector('.stage-svg')!);
        const target = document.querySelector('.mirror-target')!;
        const targetStyle = getComputedStyle(target);
        return {
          ring: rootStyle.getPropertyValue('--bgc-focus-ring').trim(),
          halo: rootStyle.getPropertyValue('--bgc-focus-halo').trim(),
          areaPadding: area.paddingTop,
          stageOverflow: stage.overflow,
          canvasOverflow: canvas.overflow,
          canvasRadius: canvas.borderRadius,
          svgOverflow: svg.overflow,
          svgRadius: svg.borderRadius,
          matchesFocusVisible: target.matches(':focus-visible'),
          zIndex: targetStyle.zIndex,
          outlineWidth: targetStyle.outlineWidth,
          outlineStyle: targetStyle.outlineStyle,
          outlineColor: targetStyle.outlineColor,
          outlineOffset: targetStyle.outlineOffset,
          boxShadow: targetStyle.boxShadow,
        };
      });

      assert.ok(info.ring, `${theme.name}: --bgc-focus-ring defined`);
      assert.ok(info.halo, `${theme.name}: --bgc-focus-halo defined`);
      assert.equal(info.stageOverflow, 'visible', `${theme.name}: .stage overflow is visible`);
      assert.equal(info.canvasOverflow, 'hidden', `${theme.name}: .stage-canvas overflow is hidden`);
      assert.equal(info.canvasRadius, '18px', `${theme.name}: .stage-canvas border-radius is 18px`);
      assert.equal(info.svgOverflow, 'hidden', `${theme.name}: .stage-svg overflow is hidden`);
      assert.equal(info.svgRadius, '18px', `${theme.name}: .stage-svg border-radius is 18px`);
      assert.equal(info.areaPadding, '8px', `${theme.name}: .stage-area has 8px safe padding`);
      assert.equal(info.matchesFocusVisible, true, `${theme.name}: Tab triggers :focus-visible`);
      assert.ok(Number(info.zIndex) >= 2, `${theme.name}: focused target elevates z-index`);
      assert.equal(info.outlineStyle, 'solid', `${theme.name}: solid focus outline`);
      assert.equal(info.outlineWidth, '3px', `${theme.name}: 3px focus outline`);
      assert.equal(info.outlineOffset, '2px', `${theme.name}: 2px outline offset`);
      assert.notEqual(info.boxShadow, 'none', `${theme.name}: halo box-shadow present`);

      const pairContrast = contrastRatio(info.ring, info.halo);
      assert.ok(pairContrast >= 3, `${theme.name}: ring/halo contrast ${pairContrast.toFixed(2)}:1 < 3:1`);
      for (const [label, bg] of Object.entries(BOARD_FILLS)) {
        const best = Math.max(contrastRatio(info.ring, bg), contrastRatio(info.halo, bg));
        assert.ok(best >= 3, `${theme.name} on ${label} (${bg}): best contrast ${best.toFixed(2)}:1 < 3:1`);
      }

      await ctx.close();
    }

    // Forced-colors mode preserves a visible system focus outline even when box-shadow is stripped.
    const fcCtx = await b.newContext({ forcedColors: 'active' });
    const fcPage = await fcCtx.newPage();
    await fcPage.setContent(`
      <html>
        <head><style>${TOKENS_CSS}\n${TABLE_CSS}</style></head>
        <body>
          <div class="table">
            <div class="stage-area">
              <div class="stage" style="--aspect: 1.5">
                <div class="mirror">
                  <button type="button" class="mirror-target" style="left:50%;top:50%;width:10%;height:10%">Card</button>
                </div>
              </div>
            </div>
          </div>
        </body>
      </html>
    `);
    await fcPage.keyboard.press('Tab');
    const fc = await fcPage.evaluate(() => {
      const target = document.querySelector('.mirror-target')!;
      const s = getComputedStyle(target);
      return {
        matches: target.matches(':focus-visible'),
        outlineStyle: s.outlineStyle,
        outlineWidth: parseFloat(s.outlineWidth),
      };
    });
    assert.equal(fc.matches, true, 'forced-colors: Tab triggers :focus-visible');
    assert.equal(fc.outlineStyle, 'solid', 'forced-colors: outline remains solid');
    assert.ok(fc.outlineWidth >= 3, `forced-colors: outline width ${fc.outlineWidth}px < 3px`);
    await fcCtx.close();
  } finally {
    await b.close();
  }
});

test('Hearts bottom-row hand card focus ring renders without clipping at .stage boundaries', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hearts`);
    const { joinUrl } = await createTable(stack, linkToken, 4, [1, 2, 3]);
    const b = await browser();
    try {
      const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      await page.goto(joinUrl);
      await page.locator('input[name=nickname]').fill('focus');
      await page.locator('[data-testid=join]').click();
      await page.locator('[data-testid=seat-view][data-your-turn=true]').waitFor();
      const game = page.frames().find((f) => f !== page.mainFrame())!;
      await game.locator('.mirror-target[data-card]').first().waitFor();

      // Focus the last bottom-row hand card via keyboard Tab after focusing the second-to-last card.
      const cards = game.locator('.mirror-target[data-card]');
      const count = await cards.count();
      assert.ok(count > 0, 'Hearts rendered hand cards');
      await cards.nth(Math.max(0, count - 2)).focus();
      await page.keyboard.press('Tab');

      const geom = await game.evaluate(() => {
        const active = document.activeElement as HTMLElement | null;
        const area = document.querySelector('.stage-area')!;
        const stage = document.querySelector('.stage')!;
        const ar = area.getBoundingClientRect();
        const sr = stage.getBoundingClientRect();
        const tr = active!.getBoundingClientRect();
        const haloExtent = 7;
        return {
          isCard: Boolean(active?.matches('.mirror-target[data-card]:focus-visible')),
          stageOverflow: getComputedStyle(stage).overflow,
          // All four sides of the 7px focus halo must remain inside the visible stage-area viewport.
          topClear: tr.top - haloExtent >= ar.top - 0.5,
          bottomClear: tr.bottom + haloExtent <= ar.bottom + 0.5,
          leftClear: tr.left - haloExtent >= ar.left - 0.5,
          rightClear: tr.right + haloExtent <= ar.right + 0.5,
          areaScrollX: area.scrollWidth - area.clientWidth,
          areaScrollY: area.scrollHeight - area.clientHeight,
          stageBottom: sr.bottom,
          cardBottom: tr.bottom,
          areaBottom: ar.bottom,
        };
      });

      assert.equal(geom.isCard, true, 'last hand card has :focus-visible');
      assert.equal(geom.stageOverflow, 'visible', '.stage does not clip focus ring');
      assert.equal(geom.topClear, true, 'top of focus halo is unclipped');
      assert.equal(geom.bottomClear, true, `bottom of focus halo is unclipped (cardBottom=${geom.cardBottom}, stageBottom=${geom.stageBottom}, areaBottom=${geom.areaBottom})`);
      assert.equal(geom.leftClear, true, 'left of focus halo is unclipped');
      assert.equal(geom.rightClear, true, 'right of focus halo is unclipped');
      assert.ok(geom.areaScrollX <= 1, `no unwanted horizontal scroll in .stage-area (${geom.areaScrollX}px)`);
      assert.ok(geom.areaScrollY <= 1, `no unwanted vertical scroll in .stage-area (${geom.areaScrollY}px)`);

      await ctx.close();
    } finally {
      await b.close();
    }
  });
});
