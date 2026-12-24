// T-1 (proxy): guest join from link or QR into a seat, nickname only. Median under 30 s from tap to seated on a phone.
// Proxy: headless Edge with a 375x812 touch viewport and a throttled 4G-like network; no real phone or person.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browser, createTable, median, push, root, withStack } from './lib.ts';

test('five guests join from the QR on a phone-sized, throttled browser; median tap-to-seated under 30 s', async () => {
  const jsQR = (await import('jsqr')).default as unknown as (data: Uint8ClampedArray, w: number, h: number) => { data: string } | null;
  const { PNG } = await import('pngjs');
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hearts`);
    const b = await browser();
    const times: number[] = [];
    try {
      for (let i = 0; i < 5; i++) {
        const { tableId, joinUrl } = await createTable(stack, linkToken, 4, [2, 3]);
        // The host's screen shows the QR; decode it like a phone camera would.
        const host = await b.newPage();
        await host.goto(joinUrl);
        await host.locator('input[name=nickname]').fill('host');
        await host.locator('[data-testid=join]').click();
        // Its place is on the page before the picture has loaded.
        await host.waitForFunction(() => {
          const img = document.querySelector<HTMLImageElement>('[data-testid=invite-qr]');
          return img?.complete && img.naturalWidth > 0;
        });
        const qr = PNG.sync.read(await host.locator('[data-testid=invite-qr]').screenshot());
        const code = jsQR(new Uint8ClampedArray(qr.data), qr.width, qr.height);
        assert.ok(code, 'QR decodes');
        assert.ok(code!.data.includes(tableId), `QR points at the table: ${code!.data}`);
        await host.close();

        const phone = await b.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
        const page = await phone.newPage();
        const cdp = await phone.newCDPSession(page);
        await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 200_000, uploadThroughput: 90_000 });
        const started = Date.now();
        await page.goto(code!.data);
        await page.locator('input[name=nickname]').fill(`guest${i}`);
        await page.locator('[data-testid=join]').tap();
        await page.locator('[data-testid=seated]').waitFor({ timeout: 60_000 });
        times.push(Date.now() - started);
        assert.equal(await page.locator('input[type=password], input[type=email]').count(), 0, 'nickname only, no account');
        await phone.close();
      }
    } finally {
      await b.close();
    }
    console.log(`tap-to-seated ms: ${times.join(', ')}; median ${median(times)}`);
    assert.ok(median(times) < 30_000);
  });
});
