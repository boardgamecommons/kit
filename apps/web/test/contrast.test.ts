// Ticket 70: a host themes the shell by setting --bgc-* values, but the Kit's High Contrast values always win.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SEAT_SHAPES, TOKENS_CSS } from '@boardgamecommons/core';
import { browser } from '../../../checks/lib.ts';

const APP_CSS = readFileSync(resolve(import.meta.dirname, '../src/app.css'), 'utf8');

function relativeLuminance(hex: string): number {
  const m = hex.trim().match(/^#([0-9a-f]{6})$/i);
  assert.ok(m, `expected 6-digit hex colour, got ${JSON.stringify(hex)}`);
  const [r, g, b] = [0, 2, 4]
    .map((o) => parseInt(m[1].slice(o, o + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a: string, b: string): number {
  const [l1, l2] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

test('High Contrast overrides a host theme set on :root or on an ancestor of the shell', async () => {
  const b = await browser();
  try {
    const page = await b.newPage({ colorScheme: 'light' });
    const theme = '--bgc-bg: #0b2a22; --bgc-ink: #9fd8c2; --bgc-accent: #1f8a6b; --bgc-seat-4: #ff00ff;';
    await page.setContent(`<html data-contrast="more"><head><style>${TOKENS_CSS} :root { ${theme} } .play { ${theme} }</style></head>
      <body><div class="play"><div data-bgc-shell style="display: contents"><p id="in">x</p></div></div><p id="out">y</p></body></html>`);
    const prop = (id: string, name: string) => page.evaluate(([i, n]) => getComputedStyle(document.getElementById(i)!).getPropertyValue(n).trim(), [id, name] as const);
    assert.equal(await prop('in', '--bgc-bg'), '#ffffff', 'inside the shell, under a themed ancestor');
    assert.equal(await prop('out', '--bgc-bg'), '#ffffff', 'on the page, under a themed :root');
    assert.notEqual(await prop('in', '--bgc-seat-4'), '#ff00ff', 'High Contrast overrides host --bgc-seat-4 inside the shell');
    await page.evaluate(() => (document.documentElement.dataset.contrast = 'standard'));
    assert.equal(await prop('in', '--bgc-bg'), '#0b2a22', 'without High Contrast the host theme applies');
    assert.equal(await prop('in', '--bgc-seat-4'), '#ff00ff', 'without High Contrast host seat token applies');
  } finally {
    await b.close();
  }
});

test('all 8 seat tokens meet 4.5:1 WCAG contrast across light, dark, HC light, HC dark, and immersive themes', async () => {
  assert.equal(SEAT_SHAPES.length, 8, 'SEAT_SHAPES defines 8 seat markers');
  assert.equal(new Set(SEAT_SHAPES).size, 8, 'SEAT_SHAPES entries are distinct');

  const b = await browser();
  try {
    const cases: { name: string; colorScheme: 'light' | 'dark'; htmlAttrs: string; extraCss?: string }[] = [
      { name: 'standard light', colorScheme: 'light', htmlAttrs: '' },
      { name: 'standard dark', colorScheme: 'dark', htmlAttrs: '' },
      { name: 'high-contrast light', colorScheme: 'light', htmlAttrs: 'data-contrast="more"' },
      { name: 'high-contrast dark', colorScheme: 'dark', htmlAttrs: 'data-contrast="more"' },
      { name: 'immersive dark', colorScheme: 'dark', htmlAttrs: 'class="immersive"', extraCss: APP_CSS },
      { name: 'immersive high-contrast dark', colorScheme: 'dark', htmlAttrs: 'class="immersive" data-contrast="more"', extraCss: APP_CSS },
    ];

    for (const c of cases) {
      const page = await b.newPage({ colorScheme: c.colorScheme });
      await page.setContent(`<html ${c.htmlAttrs}><head><style>${TOKENS_CSS}\n${c.extraCss ?? ''}</style></head><body></body></html>`);
      const tokens = await page.evaluate(() => {
        const s = getComputedStyle(document.documentElement);
        return {
          bg: s.getPropertyValue('--bgc-bg').trim(),
          surface: s.getPropertyValue('--bgc-surface').trim(),
          seats: Array.from({ length: 8 }, (_, i) => s.getPropertyValue(`--bgc-seat-${i}`).trim()),
        };
      });
      await page.close();

      assert.equal(new Set(tokens.seats).size, 8, `${c.name}: all 8 seat colours are distinct`);
      tokens.seats.forEach((seat, i) => {
        const vsBg = contrastRatio(seat, tokens.bg);
        const vsSurface = contrastRatio(seat, tokens.surface);
        assert.ok(vsBg >= 4.5, `${c.name}: --bgc-seat-${i} (${seat}) vs --bgc-bg (${tokens.bg}) is ${vsBg.toFixed(2)}:1 (< 4.5:1)`);
        assert.ok(vsSurface >= 4.5, `${c.name}: --bgc-seat-${i} (${seat}) vs --bgc-surface (${tokens.surface}) is ${vsSurface.toFixed(2)}:1 (< 4.5:1)`);
      });
    }
  } finally {
    await b.close();
  }
});
