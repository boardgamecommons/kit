// Tests for human/bot seat setup on Landing and seat-aware Invite in the table drawer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { clampBotCount, inviteAvailability, landingSeatSummary, normalizeBotSeats, resizeBotSeats, seatPreviewEntries, toggleBotSeat, trailingBotIndices } from '../src/seats.ts';
import { api, browser, openDrawer, push, root, withStack } from '../../../checks/lib.ts';

test('seat helpers clamp bot count, compute trailing indices, and format summaries', () => {
  assert.equal(clampBotCount(4, 0), 0);
  assert.equal(clampBotCount(4, 2), 2);
  assert.equal(clampBotCount(4, 5), 3, 'never leaves seat s0 as a bot');
  assert.equal(clampBotCount(1, 2), 0, 'solo game clamps to 0 bots');
  assert.equal(clampBotCount(2, -1), 0);

  assert.deepEqual(trailingBotIndices(4, 0), []);
  assert.deepEqual(trailingBotIndices(4, 1), [3]);
  assert.deepEqual(trailingBotIndices(4, 2), [2, 3]);
  assert.deepEqual(trailingBotIndices(4, 3), [1, 2, 3]);
  assert.deepEqual(trailingBotIndices(1, 0), []);

  assert.equal(landingSeatSummary(4, 0), '3 open seats will wait for invited friends. Share the link from the table.');
  assert.equal(landingSeatSummary(2, 0), '1 open seat will wait for invited friends. Share the link from the table.');
  assert.equal(landingSeatSummary(4, 3), '3 bots will fill the remaining seats when the table starts.');
  assert.equal(landingSeatSummary(4, 2), '1 open seat for friends and 2 bots will fill the table.');
  assert.equal(landingSeatSummary(1, 0), 'Solo table with 1 seat for you.');

  const preview = seatPreviewEntries(4, 2, 'Alex');
  assert.deepEqual(
    preview.map((p) => p.label),
    ['Seat 1: Alex (Host)', 'Seat 2: Open for friend', 'Seat 3: Bot', 'Seat 4: Bot'],
  );

  assert.deepEqual(
    seatPreviewEntries(4, 3, 'Maya', 'easy').map((p) => p.label),
    ['Seat 1: Maya (Host)', 'Seat 2: Bot (Easy)', 'Seat 3: Bot (Easy)', 'Seat 4: Bot (Easy)'],
  );
  assert.deepEqual(
    seatPreviewEntries(4, 2, 'Maya', 'hard').map((p) => p.label),
    ['Seat 1: Maya (Host)', 'Seat 2: Open for friend', 'Seat 3: Bot (Hard)', 'Seat 4: Bot (Hard)'],
  );

  assert.deepEqual(normalizeBotSeats(4, [3, 1, 0, 4, 1, -1, 2.5]), [1, 3]);
  assert.deepEqual(toggleBotSeat(4, [], 1, true), [1]);
  assert.deepEqual(toggleBotSeat(4, [1], 3, true), [1, 3]);
  assert.deepEqual(toggleBotSeat(4, [1, 3], 1, false), [3]);
  assert.deepEqual(toggleBotSeat(4, [3], 0, true), [3], 'seat s0 can never be toggled to bot');
  assert.deepEqual(resizeBotSeats(4, 3, [1, 3]), [1]);
  assert.deepEqual(resizeBotSeats(4, 2, [3]), [1], 'keeps at least one bot when shrinking non-empty bot selection');
  assert.deepEqual(resizeBotSeats(2, 4, [1]), [1, 2, 3], 'all-bot table stays all-bot when growing');
  assert.deepEqual(resizeBotSeats(4, 1, [1, 2, 3]), []);

  const customPreview = seatPreviewEntries(4, [1, 3], 'Alex');
  assert.deepEqual(
    customPreview.map((p) => p.label),
    ['Seat 1: Alex (Host)', 'Seat 2: Bot', 'Seat 3: Open for friend', 'Seat 4: Bot'],
  );
  assert.deepEqual(
    seatPreviewEntries(4, [1, 3], 'Alex', 'hard').map((p) => p.label),
    ['Seat 1: Alex (Host)', 'Seat 2: Bot (Hard)', 'Seat 3: Open for friend', 'Seat 4: Bot (Hard)'],
  );

  assert.deepEqual(inviteAvailability(null), {
    loading: true,
    openSeats: 0,
    canInvite: false,
    message: 'Checking open seats…',
  });
  assert.deepEqual(
    inviteAvailability([
      { seat: 's0', bot: false, nickname: 'Alex' },
      { seat: 's1', bot: false, nickname: null },
      { seat: 's2', bot: true, nickname: null },
    ]),
    {
      loading: false,
      openSeats: 1,
      canInvite: true,
      message: '1 open seat waiting for a friend.',
    },
  );
  assert.deepEqual(
    inviteAvailability([
      { seat: 's0', bot: false, nickname: 'Alex' },
      { seat: 's1', bot: true, nickname: null },
      { seat: 's2', bot: true, nickname: null },
    ]),
    {
      loading: false,
      openSeats: 0,
      canInvite: false,
      message: 'All other seats belong to bots. No open friend seats remain.',
    },
  );
  assert.deepEqual(
    inviteAvailability([
      { seat: 's0', bot: false, nickname: 'Alex' },
      { seat: 's1', bot: false, nickname: 'Sam' },
    ]),
    {
      loading: false,
      openSeats: 0,
      canInvite: false,
      message: 'Every seat at this table is taken. No open friend seats remain.',
    },
  );
});

test('friend table defaults to 0 bots, lets a friend join s1 with 200, and supports mixed and all-bot setups', async () => {
  const axeSource = readFileSync(join(root, 'node_modules/axe-core/axe.min.js'), 'utf8');
  await withStack(async (stack) => {
    const { link } = await push(stack, `${root}/packages/games/hearts`);
    const b = await browser();
    try {
      // 1. Default "Play with friends" flow: 0 bots, friend joins s1 without 409, drawer shows open seat count.
      const hostCtx = await b.newContext({ viewport: { width: 1440, height: 900 } });
      const host = await hostCtx.newPage();
      await host.goto(link);
      await host.getByRole('heading', { name: /Hearts/ }).waitFor();
      assert.equal(await host.locator('[data-testid=mode-friends]').isChecked(), true);
      assert.equal(await host.locator('[data-testid=mode-bots]').isChecked(), false);
      assert.match(await host.locator('[data-testid=landing-helper]').innerText(), /3 open seats/);

      // Axe check on landing page
      await host.evaluate(axeSource);
      const axeRes = await host.evaluate(async () => (window as any).axe.run(document, { resultTypes: ['violations'] }));
      const bad = axeRes.violations.filter((v: any) => v.impact === 'critical' || v.impact === 'serious' || v.id === 'color-contrast');
      assert.deepEqual(bad.map((v: any) => v.id), [], 'landing page passes axe');

      await host.locator('input[name=nickname]').fill('Alex');
      await host.getByRole('button', { name: 'Start table' }).click();
      await host.locator('[data-testid=seated]').waitFor();

      const tableUrl = host.url();
      const tableId = tableUrl.match(/\/t\/([^/?#]+)/)?.[1];
      assert.ok(tableId, 'navigated to table URL');

      // The waiting table itself holds the invite: who is seated, the link and its QR code.
      await host.locator('[data-testid=invite-qr]').waitFor();
      assert.match(await host.locator('[data-testid=waiting-lobby]').innerText(), /1 of 4 seats taken/);
      assert.equal(await host.locator('[data-testid=invite-copy]').count(), 1);

      // Verify server table info has 0 bots and s0 taken by Alex.
      const info = await api(stack, 'GET', `/api/v1/tables/${tableId}`);
      assert.equal(info.status, 200);
      assert.equal(info.body.seats.filter((s: any) => s.bot).length, 0);

      // Friend opens /t/<tableId> in a separate browser context and joins s1 with HTTP 200.
      const friendCtx = await b.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
      const friend = await friendCtx.newPage();
      await friend.goto(tableUrl);
      await friend.locator('input[name=nickname]').fill('Sam');
      const [joinRes] = await Promise.all([
        friend.waitForResponse((r) => r.url().includes(`/tables/${tableId}/join`) && r.request().method() === 'POST'),
        friend.locator('[data-testid=join]').click(),
      ]);
      assert.equal(joinRes.status(), 200, 'friend joins open seat with HTTP 200 instead of 409');
      const joinBody = await joinRes.json();
      assert.equal(joinBody.seat, 's1', 'friend takes seat s1');
      await friend.locator('[data-testid=seated]').waitFor();
      await friendCtx.close();
      await hostCtx.close();

      // 2. Mixed bot table: 2 bots -> trailing indices [2, 3], s1 stays joinable.
      const mixedCtx = await b.newContext({ viewport: { width: 1280, height: 800 } });
      const mixed = await mixedCtx.newPage();
      await mixed.goto(link);
      await mixed.getByRole('heading', { name: /Hearts/ }).waitFor();
      await mixed.locator('input[name=nickname]').fill('Alex');
      await mixed.locator('[data-testid=mode-bots]').click();
      await mixed.locator('[data-testid=bot-count]').selectOption('2');
      assert.match(await mixed.locator('[data-testid=landing-helper]').innerText(), /1 open seat for friends and 2 bots/);

      const [createRes] = await Promise.all([
        mixed.waitForResponse((r) => r.url().endsWith('/api/v1/tables') && r.request().method() === 'POST'),
        mixed.getByRole('button', { name: 'Start table' }).click(),
      ]);
      const createPayload = createRes.request().postDataJSON();
      assert.deepEqual(createPayload.bots, [2, 3], 'passes trailing bot indices for mixed table');
      await mixed.locator('[data-testid=seated]').waitFor();
      await mixed.locator('[data-testid=invite-qr]').waitFor();
      assert.match(await mixed.locator('[data-testid=waiting-lobby]').innerText(), /3 of 4 seats taken/);

      const mixedTableId = mixed.url().match(/\/t\/([^/?#]+)/)?.[1]!;
      const joinMixed = await api(stack, 'POST', `/api/v1/tables/${mixedTableId}/join`, { nickname: 'Jordan' });
      assert.equal(joinMixed.status, 200);
      assert.equal(joinMixed.body.seat, 's1');
      await mixedCtx.close();

      // 3. All-bot table: 3 bots -> drawer hides QR & copy button and states all seats belong to bots.
      const botCtx = await b.newContext({ viewport: { width: 1280, height: 800 } });
      const solo = await botCtx.newPage();
      await solo.goto(link);
      await solo.getByRole('heading', { name: /Hearts/ }).waitFor();
      await solo.locator('input[name=nickname]').fill('Alex');
      await solo.locator('[data-testid=mode-bots]').click();
      await solo.getByRole('button', { name: 'Start table' }).click();
      await solo.locator('[data-testid=seated]').waitFor();

      // Open table menu drawer (closed by default when 0 open seats).
      await openDrawer(solo);
      await solo.locator('[data-testid=invite-status]').waitFor();
      assert.match(await solo.locator('[data-testid=invite-status]').innerText(), /bots/i);
      assert.equal(await solo.locator('[data-testid=invite-qr]').count(), 0, 'QR hidden when all other seats are bots');
      assert.equal(await solo.locator('[data-testid=invite-copy]').count(), 0, 'Copy button hidden when no open seats');
      await botCtx.close();

      // 4. Per-seat Open/Bot switch: pick non-trailing bots [1, 3], verify s2 stays joinable, and toggling back clears mode.
      const customCtx = await b.newContext({ viewport: { width: 1440, height: 900 } });
      const custom = await customCtx.newPage();
      await custom.goto(link);
      await custom.getByRole('heading', { name: /Hearts/ }).waitFor();
      await custom.locator('input[name=nickname]').fill('Alex');
      await custom.locator('[data-testid=seat-1-bot]').click();
      assert.equal(await custom.locator('[data-testid=mode-bots]').isChecked(), true);
      assert.equal(await custom.locator('[data-testid=bot-count]').inputValue(), '1');
      await custom.locator('[data-testid=seat-1-open]').click();
      assert.equal(await custom.locator('[data-testid=mode-friends]').isChecked(), true);

      await custom.locator('[data-testid=seat-1-bot]').click();
      await custom.locator('[data-testid=seat-3-bot]').click();
      assert.equal(await custom.locator('[data-testid=seat-1-bot]').getAttribute('aria-pressed'), 'true');
      assert.equal(await custom.locator('[data-testid=seat-2-open]').getAttribute('aria-pressed'), 'true');
      assert.equal(await custom.locator('[data-testid=seat-3-bot]').getAttribute('aria-pressed'), 'true');
      assert.equal(await custom.locator('[data-testid=bot-count]').inputValue(), '2');
      assert.match(await custom.locator('[data-testid=landing-helper]').innerText(), /1 open seat for friends and 2 bots/);

      const [customCreateRes] = await Promise.all([
        custom.waitForResponse((r) => r.url().endsWith('/api/v1/tables') && r.request().method() === 'POST'),
        custom.getByRole('button', { name: 'Start table' }).click(),
      ]);
      assert.deepEqual(customCreateRes.request().postDataJSON().bots, [1, 3], 'passes explicit per-seat bot indices');
      await custom.locator('[data-testid=seated]').waitFor();
      const customTableId = custom.url().match(/\/t\/([^/?#]+)/)?.[1]!;
      const joinCustom = await api(stack, 'POST', `/api/v1/tables/${customTableId}/join`, { nickname: 'Taylor' });
      assert.equal(joinCustom.status, 200);
      assert.equal(joinCustom.body.seat, 's2', 'friend takes the open middle seat s2');
      await customCtx.close();

      // 5. Lowering player count clamps bot count, and 1-player games hide the bot selector.
      const clampCtx = await b.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
      const clampPage = await clampCtx.newPage();
      await clampPage.route('**/api/v1/links/*', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ gameId: 'flex', name: 'Flex Game', versionId: 'flex@1.0.0', minSeats: 1, maxSeats: 4, publicListed: true, botDifficulty: true }),
        });
      });
      await clampPage.goto(link);
      await clampPage.getByRole('heading', { name: /Flex Game/ }).waitFor();
      // Starts at minSeats=1 -> bot selector hidden.
      assert.equal(await clampPage.locator('[data-testid=mode-bots]').count(), 0, '1-player game hides bot selector');
      assert.match(await clampPage.locator('[data-testid=landing-helper]').innerText(), /Solo table/);

      // Raise to 4 players, select 3 bots, then lower to 2 players -> clamped to 1 bot.
      await clampPage.locator('select#players').selectOption('4');
      await clampPage.locator('[data-testid=mode-bots]').click();
      assert.equal(await clampPage.locator('[data-testid=bot-count]').inputValue(), '3');
      // Check 44px touch targets on mobile for all three radio groups and per-seat toggles.
      const boxes = await Promise.all([
        clampPage.locator('[data-testid=visibility-private]').boundingBox(),
        clampPage.locator('[data-testid=visibility-public]').boundingBox(),
        clampPage.locator('[data-testid=mode-friends]').boundingBox(),
        clampPage.locator('[data-testid=mode-bots]').boundingBox(),
        clampPage.locator('[data-testid=difficulty-easy]').boundingBox(),
        clampPage.locator('[data-testid=difficulty-normal]').boundingBox(),
        clampPage.locator('[data-testid=difficulty-hard]').boundingBox(),
        clampPage.locator('[data-testid=seat-1-open]').boundingBox(),
        clampPage.locator('[data-testid=seat-1-bot]').boundingBox(),
      ]);
      for (const box of boxes) {
        assert.ok(box && box.width >= 44 && box.height >= 44, 'seat setup control meets 44x44px hit target');
      }
      const frame = (await clampPage.locator('[data-testid=seat-row-1] .seat-role-toggle').boundingBox())!;
      const open = boxes[7]!;
      assert.ok(Math.abs((open.y - frame.y) - (frame.y + frame.height - open.y - open.height)) < 1, 'the switch buttons sit centred in their frame');
      await clampPage.locator('select#players').selectOption('2');
      assert.match(await clampPage.locator('[data-testid=landing-helper]').innerText(), /1 bot will fill/);
      // Lower to 1 player -> bot selector hidden again.
      await clampPage.locator('select#players').selectOption('1');
      assert.equal(await clampPage.locator('[data-testid=mode-bots]').count(), 0);
      await clampCtx.close();

      // 6. Native radio groups: fieldset/legend semantics, arrow-key cycling, single tab stop per group, and axe-core checks on all three groups.
      const radioCtx = await b.newContext({ viewport: { width: 1280, height: 800 } });
      const radioPage = await radioCtx.newPage();
      await radioPage.route('**/api/v1/links/*', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ gameId: 'flex', name: 'Flex Game', versionId: 'flex@1.0.0', minSeats: 4, maxSeats: 4, publicListed: true, botDifficulty: true }),
        });
      });
      await radioPage.goto(link);
      await radioPage.getByRole('heading', { name: /Flex Game/ }).waitFor();

      // Verify semantic <fieldset>, <legend>, and native <input type="radio"> with unique group names.
      const activeTestId = () => radioPage.evaluate(() => document.activeElement?.getAttribute('data-testid'));
      assert.equal(await radioPage.locator('fieldset:has(> legend:text-is("Table visibility")) input[type="radio"][name="table-visibility"]').count(), 2);
      assert.equal(await radioPage.locator('fieldset:has(> legend:text-is("Who are you playing with?")) input[type="radio"][name="seat-mode"]').count(), 2);

      // Table visibility: arrow keys cycle Invite only <-> Public, and Tab moves past the group in one stop.
      assert.equal(await radioPage.locator('[data-testid=visibility-private]').isChecked(), true);
      await radioPage.locator('[data-testid=visibility-private]').focus();
      await radioPage.keyboard.press('ArrowRight');
      assert.equal(await radioPage.locator('[data-testid=visibility-public]').isChecked(), true);
      assert.equal(await activeTestId(), 'visibility-public');
      await radioPage.keyboard.press('ArrowLeft');
      assert.equal(await radioPage.locator('[data-testid=visibility-private]').isChecked(), true);
      await radioPage.keyboard.press('Tab');
      assert.equal(await activeTestId(), 'mode-friends', 'Tab skips unchecked Table visibility radio to land on seat-mode');

      // Who are you playing with?: arrow keys cycle Friends <-> Bots, and Tab moves past the group in one stop.
      assert.equal(await radioPage.locator('[data-testid=mode-friends]').isChecked(), true);
      await radioPage.keyboard.press('ArrowRight');
      assert.equal(await radioPage.locator('[data-testid=mode-bots]').isChecked(), true);
      assert.equal(await activeTestId(), 'mode-bots');
      await radioPage.keyboard.press('Tab');
      assert.equal(await activeTestId(), 'bot-count', 'Tab skips unchecked seat-mode radio to land on Bots select');

      // Bot difficulty: fieldset/legend, arrow keys cycle Normal -> Hard -> Easy, and Tab moves past the group in one stop.
      assert.equal(await radioPage.locator('fieldset:has(> legend:text-is("Bot difficulty")) input[type="radio"][name="bot-difficulty"]').count(), 3);
      await radioPage.keyboard.press('Tab');
      assert.equal(await activeTestId(), 'difficulty-normal', 'Tab lands directly on checked Bot difficulty radio');
      assert.equal(await radioPage.locator('[data-testid=difficulty-normal]').isChecked(), true);
      await radioPage.keyboard.press('ArrowRight');
      assert.equal(await radioPage.locator('[data-testid=difficulty-hard]').isChecked(), true);
      assert.equal(await activeTestId(), 'difficulty-hard');
      await radioPage.keyboard.press('ArrowRight');
      assert.equal(await radioPage.locator('[data-testid=difficulty-easy]').isChecked(), true);
      assert.equal(await activeTestId(), 'difficulty-easy');
      await radioPage.keyboard.press('Tab');
      assert.equal(await activeTestId(), 'seat-1-open', 'Tab skips remaining Bot difficulty radios to land on seat role toggle');

      // Axe check with all three native radio groups visible.
      await radioPage.evaluate(axeSource);
      const radioAxe = await radioPage.evaluate(async () => (window as any).axe.run(document, { resultTypes: ['violations'] }));
      const radioBad = radioAxe.violations.filter((v: any) => v.impact === 'critical' || v.impact === 'serious' || v.id === 'color-contrast');
      assert.deepEqual(radioBad.map((v: any) => v.id), [], 'landing page with all three radio groups passes axe');
      await radioCtx.close();

      // 7. Bot difficulty selector: defaults to Normal, supports keyboard arrows, and sends botDifficulty.
      const diffCtx = await b.newContext({ viewport: { width: 1280, height: 800 } });
      const diffPage = await diffCtx.newPage();
      await diffPage.goto(link);
      await diffPage.getByRole('heading', { name: /Hearts/ }).waitFor();
      await diffPage.locator('input[name=nickname]').fill('Maya');
      await diffPage.locator('[data-testid=mode-bots]').click();

      assert.equal(await diffPage.locator('[data-testid=difficulty-normal]').isChecked(), true);

      // Keyboard arrow navigation cycles Normal -> Hard -> Easy
      await diffPage.locator('[data-testid=difficulty-normal]').focus();
      await diffPage.keyboard.press('ArrowRight');
      assert.equal(await diffPage.locator('[data-testid=difficulty-hard]').isChecked(), true);

      await diffPage.keyboard.press('ArrowRight');
      assert.equal(await diffPage.locator('[data-testid=difficulty-easy]').isChecked(), true);

      // Axe check with Bot difficulty visible
      await diffPage.evaluate(axeSource);
      const diffAxe = await diffPage.evaluate(async () => (window as any).axe.run(document, { resultTypes: ['violations'] }));
      const diffBad = diffAxe.violations.filter((v: any) => v.impact === 'critical' || v.impact === 'serious' || v.id === 'color-contrast');
      assert.deepEqual(diffBad.map((v: any) => v.id), [], 'landing page with bot difficulty passes axe');

      const [diffCreateRes] = await Promise.all([
        diffPage.waitForResponse((r) => r.url().endsWith('/api/v1/tables') && r.request().method() === 'POST'),
        diffPage.getByRole('button', { name: 'Start table' }).click(),
      ]);
      const diffPayload = diffCreateRes.request().postDataJSON();
      assert.equal(diffPayload.botDifficulty, 'easy');
      const diffCreateBody = await diffCreateRes.json();
      assert.equal(diffCreateBody.botDifficulty, 'easy');
      const diffInfo = await api(stack, 'GET', `/api/v1/tables/${diffCreateBody.tableId}`);
      assert.equal(diffInfo.body.botDifficulty, 'easy');
      await diffCtx.close();
    } finally {
      await b.close();
    }
  });
});
