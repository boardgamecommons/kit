// Ticket 70: a host themes the shell by setting --bgc-* values, but the Kit's High Contrast values always win.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOKENS_CSS } from '@boardgamecommons/core';
import { browser } from '../../../checks/lib.ts';

test('High Contrast overrides a host theme set on :root or on an ancestor of the shell', async () => {
  const b = await browser();
  try {
    const page = await b.newPage({ colorScheme: 'light' });
    const theme = '--bgc-bg: #0b2a22; --bgc-ink: #9fd8c2; --bgc-accent: #1f8a6b;';
    await page.setContent(`<html data-contrast="more"><head><style>${TOKENS_CSS} :root { ${theme} } .play { ${theme} }</style></head>
      <body><div class="play"><div data-bgc-shell style="display: contents"><p id="in">x</p></div></div><p id="out">y</p></body></html>`);
    const bg = (id: string) => page.evaluate((i) => getComputedStyle(document.getElementById(i)!).getPropertyValue('--bgc-bg').trim(), id);
    assert.equal(await bg('in'), '#ffffff', 'inside the shell, under a themed ancestor');
    assert.equal(await bg('out'), '#ffffff', 'on the page, under a themed :root');
    await page.evaluate(() => (document.documentElement.dataset.contrast = 'standard'));
    assert.equal(await bg('in'), '#0b2a22', 'without High Contrast the host theme applies');
  } finally {
    await b.close();
  }
});
