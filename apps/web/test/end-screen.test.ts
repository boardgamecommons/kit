// The end-of-game screen on a real host: how it was won, what swung it, everyone's best moment, a board to share, and the way to another game.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Browser, Page } from 'playwright-core';
import { Seat, browser, createTable, drawn, push, root, withStack, type Stack } from '../../../checks/lib.ts';

const axeSource = readFileSync(join(root, 'node_modules/axe-core/axe.min.js'), 'utf8');
const shots = process.env.BGC_END_SHOTS;
const id = (page: Page, testId: string) => page.locator(`[data-testid=${testId}]`);

async function sitDown(b: Browser, url: string, nickname: string, viewport = { width: 1440, height: 900 }) {
  const page = await (await b.newContext({ viewport, acceptDownloads: true, bypassCSP: true })).newPage();
  await page.goto(url);
  await page.locator('input[name=nickname]').fill(nickname);
  await id(page, 'join').click();
  await id(page, 'seat-view').waitFor();
  return { page, token: await page.evaluate(() => (window as any).__bgcToken as string) };
}

/** Presses the rematch button and waits for the new table. When none opens, says what the host answered and what the player was told. */
async function rematch(page: Page, label: string, tableId: string) {
  const heard: string[] = [];
  page.on('response', (r) => r.request().method() === 'POST' && heard.push(`${r.status()} ${new URL(r.url()).pathname.replace(/^.*\//, '')}`));
  page.on('requestfailed', (r) => heard.push(`${r.failure()?.errorText} ${new URL(r.url()).pathname.replace(/^.*\//, '')}`));
  await page.locator('[data-testid=summary-rematch]', { hasText: label }).click();
  await page.waitForURL((u) => !u.pathname.includes(tableId)).catch(async (e: Error) => {
    const told = await page.evaluate(() => [...document.querySelectorAll('[role=alert], [role=status], [data-testid=summary-rematch]')].map((el) => el.textContent?.trim()).filter(Boolean));
    throw new Error(`no rematch opened: the host answered ${JSON.stringify(heard)}, the page says ${JSON.stringify(told)}`, { cause: e });
  });
}

/** Plays every person's seat to the end, over the sockets. */
async function playOut(stack: Stack, tableId: string, tokens: string[]) {
  const seats = tokens.map((t) => new Seat(stack, tableId, t));
  const frames = await Promise.all(seats.map((s) => s.connect()));
  for (let n = 0; !frames[0].outcome; n++) {
    assert.ok(n < 600, 'the match ended');
    const i = frames.findIndex((f) => f.legalMoves.length > 0);
    seats[i].send({ t: 'move', move: frames[i].legalMoves[(n * 7) % frames[i].legalMoves.length], clientMoveId: `m${n}` });
    // Bots' moves come one frame each, with nothing to play until the last.
    let { seq } = frames[i];
    do {
      seq++;
      await Promise.all(seats.map(async (s, k) => (frames[k] = await s.frameAtLeast(seq, 30_000))));
      seq = Math.max(...frames.map((f) => f.seq));
    } while (!frames.some((f) => f.legalMoves.length > 0 || f.outcome));
  }
  for (const s of seats) s.close();
  return frames[0];
}

/** Colours ease from one setting to the next, for longer than any fixed wait on a busy machine. */
const eased = (page: Page) => page.evaluate(async () => {
  const easing = () => document.getAnimations().filter((a) => a instanceof CSSTransition);
  while (easing().length) await Promise.allSettled(easing().map((a) => a.finished));
});

async function audit(page: Page, where: string) {
  await page.evaluate(axeSource);
  const bad = await page.evaluate(async () => (await (window as any).axe.run(document.querySelector('[data-testid=post-game-summary]'), { resultTypes: ['violations'], iframes: false })).violations.map((v: any) => `${v.id}: ${v.nodes.map((n: any) => n.target).join(' ')}`));
  assert.deepEqual(bad, [], `${where}: axe`);
  const wide = await page.evaluate(() => [document.documentElement.scrollWidth - innerWidth, ...[...document.querySelectorAll('.summary-dialog, .summary-dialog *')].map((e) => e.scrollWidth - e.clientWidth && getComputedStyle(e).overflowX !== 'visible' ? e.scrollWidth - e.clientWidth : 0)].filter((n) => n > 1));
  assert.deepEqual(wide, [], `${where}: nothing runs off the side`);
  const small = await page.evaluate(() => [...document.querySelectorAll('.summary-dialog :is(button, a[href], select, label.summary-share-names)')].map((e) => ({ t: e.textContent, h: e.getBoundingClientRect().height })).filter((x) => x.h && x.h < 43.5));
  assert.deepEqual(small, [], `${where}: small targets`);
}

test('two people finish Hex, see what swung it, share the board without a name, and are both in the rematch in two taps', async () => {
  await withStack(async (stack) => {
    const b = await browser();
    try {
      const { linkToken } = await push(stack, `${root}/packages/games/hex`);
      const { tableId, joinUrl } = await createTable(stack, linkToken, 2, [], { options: { size: 7 } });
      const ann = await sitDown(b, joinUrl, 'Quixotic Zebra');
      const ben = await sitDown(b, joinUrl, 'Ben');
      const names = /Quixotic|Ben/;
      const last = await playOut(stack, tableId, [ann.token, ben.token]);
      const { page } = ann;

      await id(page, 'summary-how').waitFor();
      assert.match((await id(page, 'summary-how').textContent())!, /^A chain of \d+ from .+, on stone \d+$/);
      assert.match((await id(page, 'best-s0').textContent())!, /\w/);
      assert.match((await id(page, 'best-s1').textContent())!, /\w/);
      const turns = id(page, 'summary-turn');
      assert.ok((await turns.count()) >= 2);
      assert.match((await id(page, 'summary-turns').textContent())!, names, 'players are named on their own screen');
      assert.doesNotMatch((await id(page, 'post-game-summary').textContent())!, /\{s\d\}/);
      assert.equal(await id(page, 'summary-other').count(), 0, 'a shell with nowhere to send people has no such link');

      // Sharing: no name until it is asked for, and then a different picture.
      await id(page, 'summary-share').click();
      const image = id(page, 'share-image');
      await image.waitFor();
      const plain = await image.getAttribute('src');
      assert.equal(await id(page, 'share-names').isChecked(), false);
      const download = page.waitForEvent('download');
      await id(page, 'share-save').click();
      assert.equal((await download).suggestedFilename(), 'hex.jpg');
      await id(page, 'share-names').check();
      assert.equal(await page.locator(`img[src="${plain}"]`).count(), 0, 'the plain image goes at once');
      await image.waitFor();
      assert.match((await image.getAttribute('alt'))!, /with names/);
      assert.notEqual(await image.getAttribute('src'), plain);
      await id(page, 'share-names').uncheck();
      await page.locator('img[alt="The final board, without names"]').waitFor();
      await id(page, 'share-back').click();
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'summary-share', 'focus comes back to where it was');

      // A turning point opens the replay there.
      const label = (await turns.first().textContent())!;
      await turns.first().click();
      await id(page, 'replay-bar').waitFor();
      const at = Number(/Move (\d+)/.exec(label)![1]);
      assert.match((await id(page, 'replay-bar').textContent())!, new RegExp(`\\b${at}\\b`));
      assert.ok(at > 0 && at <= last.log.length);
      await page.keyboard.press('Escape');

      // One tap each, two at most, and both are at the same new table.
      await id(page, 'view-summary').click();
      await drawn(page);
      await rematch(page, 'Rematch', tableId);
      await rematch(ben.page, 'Join rematch', tableId);
      assert.equal(new URL(ben.page.url()).pathname, new URL(page.url()).pathname);
      for (const p of [page, ben.page]) await p.locator('[data-testid=seat-view][data-seq]').first().waitFor();
    } finally {
      await b.close();
    }
  });
});

test('Hearts and Terraces show the same screen on a phone, on its side and on a desktop, and a private game tells nothing', async () => {
  await withStack(async (stack) => {
    const b = await browser();
    try {
      await Promise.all(([['hearts', 4], ['terraces', 3]] as const).map(async ([game, seats]) => {
        const { linkToken } = await push(stack, `${root}/packages/games/${game}`);
        const { tableId, joinUrl } = await createTable(stack, linkToken, seats, Array.from({ length: seats - 1 }, (_, i) => i + 1));
        const { page, token } = await sitDown(b, joinUrl, 'Priya', { width: 390, height: 844 });
        await playOut(stack, tableId, [token]);
        await id(page, 'summary-how').waitFor();
        for (const [where, width, height] of [['phone', 390, 844], ['side', 844, 390], ['desktop', 1440, 900]] as const) {
          await page.setViewportSize({ width, height });
          for (const contrast of ['standard', 'more']) {
            await page.evaluate((c) => (document.documentElement.dataset.contrast = c), contrast);
            await eased(page);
            await audit(page, `${game} ${where} ${contrast}`);
            if (shots) mkdirSync(shots, { recursive: true }), await page.screenshot({ path: join(shots, `${game}-${where}-${contrast}.png`) });
          }
          await page.evaluate(() => (document.documentElement.dataset.contrast = 'standard'));
          await eased(page);
          await id(page, 'summary-share').click();
          await id(page, 'share-image').waitFor();
          await audit(page, `${game} share ${where}`);
          if (shots) await page.screenshot({ path: join(shots, `${game}-${where}-share.png`) });
          await id(page, 'share-back').click();
        }
        // The story comes late, or never, as for a game with publicReplay: false. Rematch stays under the finger either way.
        for (const [width, height] of [[390, 844], [844, 390], [1440, 900]]) {
          await page.setViewportSize({ width, height });
          for (const told of [true, false]) {
            const asked = Promise.withResolvers<void>();
            const held = Promise.withResolvers<void>();
            await page.unroute('**/replay/frame**');
            await page.route('**/replay/frame**', async (r) => {
              asked.resolve();
              await held.promise;
              await (told ? r.continue() : r.fulfill({ status: 403, json: { error: 'This game keeps its raw replay private.' } }));
            });
            await page.reload();
            await asked.promise;
            // Measured inside the backdrop: the top bar above it can differ by a pixel or two with what it shows.
            const place = () => id(page, 'summary-rematch').evaluate((el) => {
              const [button, backdrop] = [el, el.closest('.summary-backdrop')!].map((e) => e.getBoundingClientRect());
              return [button.x - backdrop.x, button.y - backdrop.y];
            });
            const before = await place();
            assert.equal(await id(page, 'summary-how').count(), 0);
            held.resolve();
            await (told ? id(page, 'summary-how').waitFor() : id(page, 'summary-turns').waitFor({ state: 'detached' }));
            assert.deepEqual(await place(), before, `${game} ${width}x${height}: Rematch moved when the story ${told ? 'came' : 'did not come'}`);
          }
        }
        await id(page, 'summary-turns').waitFor({ state: 'detached' });
        for (const t of ['summary-how', 'summary-share', 'summary-turn', 'best-s0']) assert.equal(await id(page, t).count(), 0, t);
        assert.ok(await id(page, 'summary-rematch').isVisible());
      }));
    } finally {
      await b.close();
    }
  });
});
