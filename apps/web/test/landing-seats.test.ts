import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { api, browser, push, root, withStack } from '../../../checks/lib.ts';

const axeSource = readFileSync(join(root, 'node_modules/axe-core/axe.min.js'), 'utf8');

test('private game link landing supports Play with friends, custom bot mix, Solo with bots, and full-table Join states', async () => {
  await withStack(async (stack) => {
    const { link, linkToken } = await push(stack, `${root}/packages/games/hearts`);
    const b = await browser();
    try {
      // 1. Default "Play with friends" mode: bots: [], open seats, Invite QR, and friend joins with HTTP 200
      const hostCtx = await b.newContext({ viewport: { width: 1440, height: 900 } });
      const host = await hostCtx.newPage();
      let createBody: any = null;
      host.on('request', (req) => {
        if (req.method() === 'POST' && req.url().endsWith('/api/v1/tables')) {
          createBody = JSON.parse(req.postData() ?? 'null');
        }
      });

      await host.goto(link);
      await host.getByRole('heading', { name: /Start a table of Hearts/ }).waitFor();
      assert.equal(await host.locator('[data-testid=mode-friends]').getAttribute('aria-pressed'), 'true');
      assert.equal(await host.locator('[data-testid=mode-solo]').getAttribute('aria-pressed'), 'false');
      assert.equal(await host.locator('[data-testid=seat-2-open]').getAttribute('aria-pressed'), 'true');
      assert.equal(await host.locator('[data-testid=seat-3-open]').getAttribute('aria-pressed'), 'true');
      assert.equal(await host.locator('[data-testid=seat-4-open]').getAttribute('aria-pressed'), 'true');

      await host.locator('input[name=nickname]').fill('Alex');
      assert.equal(await host.locator('[data-testid=host-seat-label]').textContent(), 'Alex (Host)');
      await host.getByRole('button', { name: 'Start table' }).click();
      await host.locator('[data-testid=seated]').waitFor();

      assert.deepEqual(createBody?.bots, [], 'Play with friends sends bots: []');
      const tableUrl = host.url();
      const tableId = tableUrl.split('/t/')[1];
      assert.ok(tableId, 'navigated to /t/:tableId');

      await host.locator('#table-drawer[data-open="true"]').waitFor();
      await host.locator('[data-testid=open-seats-banner]').waitFor();
      await host.locator('[data-testid=invite-qr]').waitFor();

      // Friend joins via /t/:tableId and appears in host's seat list within 2 seconds
      const friendCtx = await b.newContext({ viewport: { width: 1280, height: 800 } });
      const friend = await friendCtx.newPage();
      let joinStatus = 0;
      friend.on('response', (res) => {
        if (res.request().method() === 'POST' && res.url().includes(`/tables/${tableId}/join`)) {
          joinStatus = res.status();
        }
      });
      await friend.goto(tableUrl);
      await friend.locator('[data-testid=invite-qr]').waitFor();
      await friend.locator('input[name=nickname]').fill('Sam');
      await friend.locator('[data-testid=join]').click();
      await friend.locator('[data-testid=seated]').waitFor();
      assert.equal(joinStatus, 200, 'invited friend joins with HTTP 200');

      await host.locator('[data-testid=seat]', { hasText: 'Sam' }).waitFor({ timeout: 3000 });
      await friendCtx.close();
      await hostCtx.close();

      // 2. Custom mix: Seats 3 and 4 as Bot, Seat 2 Open -> bots: [2, 3], friend takes Seat 2, then 5th visitor sees Table full
      const mixCtx = await b.newContext({ viewport: { width: 1440, height: 900 } });
      const mixHost = await mixCtx.newPage();
      createBody = null;
      mixHost.on('request', (req) => {
        if (req.method() === 'POST' && req.url().endsWith('/api/v1/tables')) {
          createBody = JSON.parse(req.postData() ?? 'null');
        }
      });

      await mixHost.goto(link);
      await mixHost.getByRole('heading', { name: /Start a table of Hearts/ }).waitFor();
      await mixHost.locator('input[name=nickname]').fill('Host');
      await mixHost.locator('[data-testid=seat-3-bot]').click();
      await mixHost.locator('[data-testid=seat-4-bot]').click();
      assert.equal(await mixHost.locator('[data-testid=mode-friends]').getAttribute('aria-pressed'), 'true');
      assert.match((await mixHost.locator('[data-testid=landing-helper]').textContent()) ?? '', /1 open seat.*2 bots/i);

      await mixHost.getByRole('button', { name: 'Start table' }).click();
      await mixHost.locator('[data-testid=seated]').waitFor();
      assert.deepEqual(createBody?.bots, [2, 3], 'custom mix sends only chosen bot seat indices');
      const mixUrl = mixHost.url();
      const mixId = mixUrl.split('/t/')[1];

      const meta = await api(stack, 'GET', `/api/v1/tables/${mixId}`);
      assert.equal(meta.body.seats[1].bot, false);
      assert.equal(meta.body.seats[2].bot, true);
      assert.equal(meta.body.seats[3].bot, true);

      // Friend claims Seat 2
      const f2Ctx = await b.newContext();
      const f2 = await f2Ctx.newPage();
      await f2.goto(mixUrl);
      await f2.locator('input[name=nickname]').fill('Jamie');
      await f2.locator('[data-testid=join]').click();
      await f2.locator('[data-testid=seated]').waitFor();
      await f2Ctx.close();

      // When the last open seat fills, the auto-opened drawer closes so play can begin; reopen it to verify Jamie and Table full
      await mixHost.locator('[data-testid=seat]', { hasText: 'Jamie' }).waitFor({ state: 'attached', timeout: 3000 });
      await mixHost.locator('#table-drawer[data-open="false"]').waitFor({ state: 'attached', timeout: 5000 });
      await mixHost.locator('.drawer-toggle').click();
      await mixHost.locator('#table-drawer[data-open="true"]').waitFor();
      await mixHost.locator('[data-testid=seat]', { hasText: 'Jamie' }).waitFor();
      await mixHost.locator('#table-drawer [data-testid=table-full]').waitFor();
      assert.equal(await mixHost.locator('#table-drawer [data-testid=invite-qr]').count(), 0);
      await mixCtx.close();

      // Late visitor opens full table link: clear full-table message, no Invite QR, links to /g/:linkToken and /queue
      const lateCtx = await b.newContext();
      const late = await lateCtx.newPage();
      await late.goto(mixUrl);
      await late.locator('[data-testid=table-full]').waitFor();
      assert.equal(await late.locator('[data-testid=invite-qr]').count(), 0, 'full table Join hides Invite QR');
      assert.equal(await late.locator(`a[href="/g/${linkToken}"]`).count(), 1, 'offers link to start a new table');
      assert.equal(await late.locator('main a[href="/queue"]').count(), 1, 'offers link back to queue');
      await lateCtx.close();

      // 3. Solo with bots mode: bots: [1, 2, 3], drawer does not render Invite QR
      const soloCtx = await b.newContext({ viewport: { width: 1440, height: 900 } });
      const soloHost = await soloCtx.newPage();
      createBody = null;
      soloHost.on('request', (req) => {
        if (req.method() === 'POST' && req.url().endsWith('/api/v1/tables')) {
          createBody = JSON.parse(req.postData() ?? 'null');
        }
      });

      await soloHost.goto(link);
      await soloHost.getByRole('heading', { name: /Start a table of Hearts/ }).waitFor();
      await soloHost.locator('input[name=nickname]').fill('Solo');
      await soloHost.locator('[data-testid=mode-solo]').click();
      assert.equal(await soloHost.locator('[data-testid=mode-solo]').getAttribute('aria-pressed'), 'true');
      assert.equal(await soloHost.locator('[data-testid=seat-2-bot]').getAttribute('aria-pressed'), 'true');
      assert.equal(await soloHost.locator('[data-testid=seat-3-bot]').getAttribute('aria-pressed'), 'true');
      assert.equal(await soloHost.locator('[data-testid=seat-4-bot]').getAttribute('aria-pressed'), 'true');
      assert.match((await soloHost.locator('[data-testid=landing-helper]').textContent()) ?? '', /Bots fill the other seats/i);

      await soloHost.getByRole('button', { name: 'Start table' }).click();
      await soloHost.locator('[data-testid=seated]').waitFor();
      assert.deepEqual(createBody?.bots, [1, 2, 3], 'Solo with bots fills all non-creator seats');

      // Open drawer manually and verify no Invite QR
      await soloHost.locator('.drawer-toggle').click();
      await soloHost.locator('#table-drawer[data-open="true"]').waitFor();
      await soloHost.locator('#table-drawer [data-testid=table-full]').waitFor();
      assert.equal(await soloHost.locator('#table-drawer [data-testid=invite-qr]').count(), 0, 'Solo with bots hides Invite QR');
      await soloCtx.close();

      // 4. Mobile (375x812) accessibility & >=44px touch target audit on /g/:linkToken
      const mobileCtx = await b.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, bypassCSP: true });
      const mobile = await mobileCtx.newPage();
      await mobile.goto(link);
      await mobile.getByRole('heading', { name: /Start a table of Hearts/ }).waitFor();
      await mobile.evaluate(axeSource);
      const axe = await mobile.evaluate(async () => (window as any).axe.run(document, { resultTypes: ['violations'] }));
      const bad = axe.violations.filter((v: any) => v.impact === 'critical' || v.impact === 'serious' || v.id === 'color-contrast');
      assert.deepEqual(bad, [], 'landing page has zero critical/serious/contrast axe violations');

      const layout = await mobile.evaluate(() => {
        const w = document.documentElement.clientWidth;
        const problems: string[] = [];
        if (document.documentElement.scrollWidth > w + 1) problems.push(`scrolls sideways (${document.documentElement.scrollWidth} > ${w})`);
        for (const el of document.querySelectorAll<HTMLElement>('button, a[href], input, select')) {
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height) continue;
          if (r.right > w + 1 || r.left < -1) problems.push(`clipped: ${el.tagName} ${el.textContent?.trim()}`);
          if (r.width < 44 || r.height < 44) problems.push(`small target: ${el.tagName} ${el.textContent?.trim()} ${Math.round(r.width)}x${Math.round(r.height)}`);
        }
        return problems;
      });
      assert.deepEqual(layout, [], 'landing page has no mobile clipping or <44px touch targets');
      await mobileCtx.close();
    } finally {
      await b.close();
    }
  });
});
