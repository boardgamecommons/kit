// Reactive shared text scaling (WCAG 2.2 SC 1.4.4) across PixiStage, Compatibility renderers, and stage labels.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readTextScale, scaleFontSize } from '../src/text-scale.ts';
import { browser, createTable, push, root, withStack } from '../../../checks/lib.ts';

test('scaleFontSize scales linearly to 200%+ without a 140% cap and guards invalid scales', () => {
  assert.equal(scaleFontSize(16, 1), 16);
  assert.equal(scaleFontSize(16, 1.5), 24);
  assert.equal(scaleFontSize(16, 2), 32);
  assert.equal(scaleFontSize(14, 2.5), 35);
  assert.equal(scaleFontSize(16, 0), 16);
  assert.equal(scaleFontSize(16, -2), 16);
  assert.equal(scaleFontSize(16, Number.NaN), 16);
  assert.equal(scaleFontSize(16, Number.POSITIVE_INFINITY), 16);
});

test('readTextScale defaults to 1 outside a browser', () => {
  assert.equal(readTextScale(undefined), 1);
});

test('hidden 1rem probe reacts to direct root fontSize changes without bgc:settings in Compatibility and PixiJS stages', { timeout: 120_000 }, async () => {
  await withStack(async (stack) => {
    const link = (await push(stack, `${root}/packages/games/hearts`)).linkToken;
    const { joinUrl } = await createTable(stack, link, 4, [1, 2, 3]);
    const b = await browser();
    try {
      const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      await page.goto(joinUrl);
      await page.locator('input[name=nickname]').fill('scale-test');
      await page.locator('[data-testid=join]').click();
      await page.locator('[data-testid=seat-view][data-your-turn=true]').waitFor();

      const game = page.frames().find((f) => f !== page.mainFrame())!;

      // 1. Verify the hidden 1rem probe is present inside .table with zero layout/a11y impact.
      const probeInfo = await game.evaluate(() => {
        const probe = document.querySelector<HTMLElement>('.table [data-bgc-text-probe]');
        if (!probe) return null;
        const s = getComputedStyle(probe);
        return {
          ariaHidden: probe.getAttribute('aria-hidden'),
          pointerEvents: s.pointerEvents,
          visibility: s.visibility,
          position: s.position,
          height: parseFloat(s.height),
          width: parseFloat(s.width),
        };
      });
      assert.ok(probeInfo, 'hidden 1rem probe exists inside .table');
      assert.equal(probeInfo.ariaHidden, 'true');
      assert.equal(probeInfo.pointerEvents, 'none');
      assert.equal(probeInfo.visibility, 'hidden');
      assert.equal(probeInfo.position, 'fixed');
      assert.equal(probeInfo.height, 0);
      assert.equal(probeInfo.width, 16);

      const labelFontSize = () =>
        game.evaluate(() => {
          const el = document.querySelector<HTMLElement>('.labels .label');
          return el ? parseFloat(getComputedStyle(el).fontSize) : 0;
        });

      const size100 = await labelFontSize();
      assert.ok(size100 > 0, 'stage labels render at 100%');

      // 2. Simulate browser text-only zoom / user stylesheet by mutating root fontSize directly (NO bgc:settings).
      await game.evaluate(() => {
        document.documentElement.style.fontSize = '150%';
      });
      await game.waitForFunction(
        (minPx: number) => {
          const el = document.querySelector<HTMLElement>('.labels .label');
          return el !== null && parseFloat(getComputedStyle(el).fontSize) >= minPx;
        },
        size100 * 1.45,
        { timeout: 5000 },
      );
      const size150 = await labelFontSize();
      assert.ok(size150 >= size100 * 1.45, `150% label size (${size150}) scales above 100% (${size100})`);

      await game.evaluate(() => {
        document.documentElement.style.fontSize = '200%';
      });
      await game.waitForFunction(
        (minPx: number) => {
          const el = document.querySelector<HTMLElement>('.labels .label');
          return el !== null && parseFloat(getComputedStyle(el).fontSize) >= minPx;
        },
        size100 * 1.9,
        { timeout: 5000 },
      );
      const size200 = await labelFontSize();
      assert.ok(size200 >= size100 * 1.9, `200% label size (${size200}) scales to ~200% of 100% (${size100})`);

      // 3. Switch to PixiJS (Standard tier) and verify direct root fontSize mutation redraws the canvas cleanly.
      await page.getByRole('button', { name: 'Display' }).click();
      await game.getByRole('radio', { name: 'Standard' }).click();
      await game.locator('.stage[data-renderer=pixi] .stage-canvas canvas').waitFor({ timeout: 10_000 });

      await game.evaluate(() => {
        document.documentElement.style.fontSize = '100%';
      });
      await game.waitForFunction(
        (maxPx: number) => {
          const el = document.querySelector<HTMLElement>('.labels .label');
          return el !== null && parseFloat(getComputedStyle(el).fontSize) <= maxPx;
        },
        size100 * 1.05,
        { timeout: 5000 },
      );

      await game.evaluate(() => {
        document.documentElement.style.fontSize = '200%';
      });
      await game.waitForFunction(
        (minPx: number) => {
          const el = document.querySelector<HTMLElement>('.labels .label');
          return el !== null && parseFloat(getComputedStyle(el).fontSize) >= minPx;
        },
        size100 * 1.9,
        { timeout: 5000 },
      );

      const probeAt200 = await game.evaluate(() => {
        const probe = document.querySelector<HTMLElement>('.table [data-bgc-text-probe]');
        return probe ? parseFloat(getComputedStyle(probe).width) : 0;
      });
      assert.equal(probeAt200, 32, '1rem probe width tracks 200% root font size (32px)');

      await ctx.close();
    } finally {
      await b.close();
    }
  });
});

test('useTextScale drives live PixiStage redraws and Compat SVG fontSize scaling at 100%, 150%, and 200%', { timeout: 60_000 }, async () => {
  const bundled = await build({
    stdin: {
      resolveDir: `${root}/packages/presentation/src`,
      loader: 'tsx',
      contents: `
        import { useRef } from 'react';
        import { createRoot } from 'react-dom/client';
        import { PixiStage } from './pixi-stage.tsx';
        import { makePointer } from './pointer.ts';
        import { scaleFontSize, useTextScale } from './text-scale.ts';

        const scene = { width: 320, height: 200, status: 'Ready', items: [] };
        const pointer = makePointer();
        const draws = [];
        window.__draws = draws;
        const draw = (_layer, _scene, ctx) => { draws.push(ctx.textScale); };

        function SvgCompat({ textScale }) {
          return (
            <svg width="320" height="200">
              <text id="compat-label" x="20" y="40" fontSize={scaleFontSize(16, textScale)}>Score</text>
            </svg>
          );
        }

        function Harness() {
          const hostRef = useRef(null);
          const textScale = useTextScale(hostRef);
          return (
            <div ref={hostRef} style={{ width: 320, height: 200 }}>
              <SvgCompat textScale={textScale} />
              <div style={{ width: 320, height: 200 }}>
                <PixiStage scene={scene} draw={draw} tier="standard" drag={null} contrast={false} pointer={pointer} textScale={textScale} onSlower={() => {}} onDrawn={() => {}} />
              </div>
            </div>
          );
        }

        createRoot(document.getElementById('app')).render(<Harness />);
      `,
    },
    bundle: true,
    format: 'esm',
    write: false,
    jsx: 'automatic',
  });

  const code = bundled.outputFiles[0].text;
  const b = await browser();
  try {
    const ctx = await b.newContext({ viewport: { width: 800, height: 600 } });
    const page = await ctx.newPage();
    await page.setContent('<!doctype html><html><body><div id="app"></div></body></html>');
    await page.addScriptTag({ type: 'module', content: code });

    // Wait for initial PixiStage draw and Compat SVG mount at 100%.
    await page.waitForFunction(() => (window as any).__draws?.length >= 1, null, { timeout: 10_000 });
    assert.equal(await page.locator('#compat-label').getAttribute('font-size'), '16');
    assert.equal(await page.evaluate(() => (window as any).__draws.at(-1)), 1);

    // 150% without dispatching bgc:settings.
    const countBefore150 = await page.evaluate(() => (window as any).__draws.length);
    await page.evaluate(() => { document.documentElement.style.fontSize = '150%'; });
    await page.waitForFunction((n: number) => (window as any).__draws.length > n && (window as any).__draws.at(-1) === 1.5, countBefore150, { timeout: 5000 });
    assert.equal(await page.locator('#compat-label').getAttribute('font-size'), '24');

    // 200% without dispatching bgc:settings.
    const countBefore200 = await page.evaluate(() => (window as any).__draws.length);
    await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
    await page.waitForFunction((n: number) => (window as any).__draws.length > n && (window as any).__draws.at(-1) === 2, countBefore200, { timeout: 5000 });
    assert.equal(await page.locator('#compat-label').getAttribute('font-size'), '32');

    await ctx.close();
  } finally {
    await b.close();
  }
});
