// What a voice note at a table must never do: go out by surprise, in the wrong voice, to the wrong people or from someone blocked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Page } from 'playwright-core';
import { openDrawer, push, root, withStack } from '../../../checks/lib.ts';
import { hold, table, talkButton } from './voice/table.ts';

const phase = (page: Page, want: string) => page.locator(`[data-testid=talk][data-phase=${want}]`).waitFor();
const handsFree = async (page: Page) => {
  await talkButton(page).focus();
  await page.keyboard.press('Enter');
  await phase(page, 'free');
  await page.waitForTimeout(300);
};
/** Waits until the host has been sent this many, and then a moment for one too many. */
const sent = async (page: Page, host: { sent: unknown[] }, n: number) => {
  for (const end = Date.now() + 10_000; host.sent.length < n && Date.now() < end; ) await page.waitForTimeout(50);
  await page.waitForTimeout(200);
  assert.equal(host.sent.length, n);
};
const TONE = Buffer.from('no sound');
const said = (words: (string | null)[]) => ({ seconds: 2, levels: [0.5, 1], words });

test('a voice note never goes out by surprise', { timeout: 240_000 }, async (t) => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
    const phone = { viewport: { width: 390, height: 844 } };
    try {
      await t.test('Escape, a hidden page or the drawer over the button throws it away; a full one waits', async () => {
        const { host, open } = await table(stack, linkToken);
        const page = await open(b, 'Ana', phone);
        await handsFree(page);
        await page.keyboard.press('Escape');
        await phase(page, 'idle');
        await handsFree(page);
        await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); Object.defineProperty(document, 'hidden', { value: false, configurable: true }); });
        await phase(page, 'idle');
        await handsFree(page);
        await openDrawer(page);
        await phase(page, 'idle');
        assert.equal(await talkButton(page).isDisabled(), true);
        await page.locator('.side-close').click();
        await page.evaluate(() => {
          const time = performance.now.bind(performance);
          performance.now = () => time() + ((window as any).skip ?? 0);
        });
        await handsFree(page);
        await page.evaluate(() => ((window as any).skip = 30_000));
        await page.getByText('Recording is full').waitFor({ state: 'attached' });
        await page.waitForTimeout(500);
        assert.equal(host.sent.length, 0);
        await page.getByTestId('talk-send').click();
        await sent(page, host, 1);
      });

      await t.test('the game’s page hears that this player talks, not how loudly', async () => {
        const { ana, open } = await table(stack, linkToken);
        const page = await open(b, 'Ana', { before: (p) => p.addInitScript(() => {
          const post = MessagePort.prototype.postMessage;
          (window as any).told = [];
          MessagePort.prototype.postMessage = function (this: MessagePort, ...args: any) {
            if (args[0]?.t === 'talk') (window as any).told.push(args[0]);
            return post.apply(this, args);
          };
        }) });
        await handsFree(page);
        await page.waitForTimeout(500);
        await page.getByTestId('talk-delete').click();
        await phase(page, 'idle');
        assert.deepEqual(await page.evaluate(() => (window as any).told), [{ t: 'talk', seat: ana.seat, level: 0.6 }, { t: 'talk', seat: ana.seat, level: 0 }]);
      });

      await t.test('a new recording is safe from an old failure’s Try again', async () => {
        const { host, open } = await table(stack, linkToken);
        const page = await open(b, 'Ana');
        host.answers.push(() => ({ status: 503, body: { error: 'Not now.' } }));
        await hold(page);
        await page.getByTestId('talk-again').waitFor();
        await handsFree(page);
        assert.equal(await page.getByTestId('talk-again').count(), 0);
        await page.getByTestId('talk-delete').click();
        await page.getByTestId('talk-again').waitFor();
      });

      await t.test('a player can talk again while their last note is on its way, and neither is lost', async () => {
        const { host, open } = await table(stack, linkToken);
        const page = await open(b, 'Ana'), said = async (n: number) => { for (const end = Date.now() + 5000; host.sent.length < n; await page.waitForTimeout(20)) assert.ok(Date.now() < end, `${n} sent`); };
        let answer = (_: { status?: number; body: object }) => {};
        host.answers.push(() => new Promise((done) => (answer = done)));
        await hold(page);
        await said(1);
        await hold(page); // waits until it records
        assert.equal(await page.getByTestId('talk-status').innerText(), 'Checking words');
        assert.equal(host.sent.length, 1, 'they go out in order');
        host.answers.push(() => ({ status: 503, body: { error: 'And again.' } }));
        answer({ status: 503, body: { error: 'Try again soon.' } });
        await page.getByText('And again.').waitFor();
        assert.equal(await page.getByTestId('talk-problem').count(), 2, 'the first is still there to send');
        await page.getByTestId('talk-again').first().click();
        await page.getByText('Try again soon.').waitFor({ state: 'detached' });
        assert.deepEqual(host.sent.map((s) => host.sent.findIndex((o) => o.note.id === s.note.id)), [0, 1, 0]);

        // Pressed before the last of the sound is in: it starts once that is.
        await page.evaluate(() => {
          const stop = MediaRecorder.prototype.stop;
          MediaRecorder.prototype.stop = function () { setTimeout(() => stop.call(this), 600); };
        });
        await hold(page);
        await page.locator('[data-testid=talk][data-phase=ending]').waitFor();
        await hold(page);
        await said(5);
      });

      await t.test('trying again keeps the voice the note was recorded for', async () => {
        const { host, open } = await table(stack, linkToken);
        // Voices that are ready at once and turn every sound upside down.
        const page = await open(b, 'Ana', { before: async (p) => {
          await p.route('**/voice/worker.js', (r) => r.fulfill({ contentType: 'text/javascript', body: `onmessage = ({ data: m }) => postMessage(m.t === 'open' ? { t: 'ready' } : { t: 'changed', id: m.id, pcm: m.pcm.map((x) => -x) });` }));
          await p.addInitScript(() => { if (origin !== 'null' && !sessionStorage.on) localStorage.setItem('bgc:character-voice', (sessionStorage.on = '1')); });
        } });
        await page.getByTestId('talk-button').and(page.locator(':enabled')).waitFor();
        host.answers.push(() => ({ status: 503, body: { error: 'Not now.' } }));
        await hold(page);
        await page.getByTestId('talk-again').waitFor();
        await openDrawer(page);
        await page.getByTestId('tab-chat').click();
        await page.getByTestId('chat-settings-toggle').click();
        await page.getByTestId('character-voice-switch').click();
        await page.getByTestId('talk-again').click();
        await page.getByText('Character voice is off. Your voice note wasn’t sent.').waitFor();
        assert.equal(host.sent.length, 1, 'not in their own voice');
        await page.getByTestId('character-voice-switch').click();
        await page.locator('[data-testid=character-voice][data-state=ready]').waitFor();
        await page.getByTestId('talk-again').click();
        await sent(page, host, 2);
        assert.equal(await page.getByTestId('talk-problem').count(), 0);
      });

      await t.test('character voice turned on in another tab reaches this one', async () => {
        const { open } = await table(stack, linkToken);
        const page = await open(b, 'Ana');
        await talkButton(page).waitFor();
        const other = await page.context().newPage();
        await other.goto(new URL('/icon.svg', page.url()).href);
        await other.evaluate(() => localStorage.setItem('bgc:character-voice', '1'));
        await page.getByTestId('talk-voices').waitFor(); // it tried, and this host has no voices to load
        await other.evaluate(() => localStorage.removeItem('bgc:character-voice'));
        await page.getByTestId('talk-button').and(page.locator(':enabled')).waitFor();
      });

      await t.test('nobody’s note plays until the page knows whom this player has blocked', async () => {
        const { host, open, ben, tableId } = await table(stack, linkToken);
        let tell = () => {};
        const known = new Promise<void>((done) => (tell = done));
        const page = await open(b, 'Ana', { before: (p) => p.route(`**/api/v1/tables/${tableId}`, async (r) => {
          const res = await r.fetch(), body = await res.json();
          delete body.blocked;
          let ready = false;
          await Promise.race([known.then(() => (ready = true)), Promise.resolve()]);
          await r.fulfill({ response: res, json: ready ? { ...body, blocked: { [ben.seat]: 'b1' } } : body });
        }) });
        await talkButton(page).waitFor();
        host.say(ben.seat, 'early', TONE, said(['hello']), 'hello');
        await page.waitForTimeout(700);
        assert.equal(await page.getByTestId('voice-arrival').count(), 0);
        tell();
        await page.waitForTimeout(3000);
        assert.equal(await page.getByTestId('voice-arrival').count(), 0);
        assert.deepEqual(host.asked, []);
      });

      await t.test('a refusal this page can’t read is no success, and a word heard later is cut as well', async () => {
        const { host, open } = await table(stack, linkToken);
        const page = await open(b, 'Ana');
        host.answers.push(() => ({ body: { cut: 'somewhere' } }));
        await hold(page);
        await page.getByTestId('talk-problem').waitFor();
        assert.equal(await page.getByTestId('talk-again').count(), 0);
        // The second word is heard only once the first is a scream, so its time is in the longer recording.
        host.answers.push(() => ({ body: { cut: [[0.2, 0.3]] } }), (s) => {
          const late = s.note.screams[0][1] - 0.3 + 0.7;
          return { body: { cut: [[late, late + 0.1]] } };
        });
        await hold(page, 1200);
        await sent(page, host, 4);
        const [one, two] = host.sent[3].note.screams;
        assert.equal(one[0], 0.2);
        assert.ok(Math.abs(two[0] - one[1] - (0.58 - 0.3)) < 0.01, `the second is where that word was: ${JSON.stringify([one, two])}`);
      });

      await t.test('a screen reader hears one short line for a note', async () => {
        const { host, open, ben } = await table(stack, linkToken);
        const page = await open(b, 'Ana');
        await talkButton(page).waitFor();
        await page.waitForTimeout(500);
        host.say(ben.seat, 'n1/../x', TONE, said(['you', null]), 'you');
        await page.getByTestId('voice-arrival').waitFor();
        assert.equal(await page.getByTestId('talk-heard').textContent(), 'Ben, voice note: you scream');
        assert.equal(await page.locator('[role=status]').filter({ has: page.getByTestId('voice-arrival') }).count(), 0);
        await page.getByTestId('voice-arrival').getByTestId('note-play').click();
        await page.getByText('That voice note didn’t play. Try again.').first().waitFor();
        assert.match(host.paths.at(-1)!, /\/voice\/n1%2F\.\.%2Fx$/);
      });

      await t.test('a phone that moves while its player talks shakes nothing, and shakes the table again afterwards', async () => {
        const { host, open } = await table(stack, linkToken);
        const page = await open(b, 'Ana', { ...phone, before: (p) => p.addInitScript(() => {
          if (origin !== 'null') return;
          const post = MessagePort.prototype.postMessage;
          MessagePort.prototype.postMessage = function (this: MessagePort, ...args: any) {
            if (args[0]?.t === 'ready') (window as any).shell = this;
            return post.apply(this, args);
          };
        }) });
        await open(b, 'Ben');
        const board = page.frames().find((f) => f !== page.mainFrame())!;
        const piece = (on: boolean) => board.evaluate((on) => (window as any).shell.postMessage({ t: 'holding', on }), on);
        const swing = () => page.evaluate(async () => {
          for (let t = 0; t < 1200; t += 16) {
            const x = Math.sin((t / 1000) * 4 * 2 * Math.PI) * 25;
            dispatchEvent(Object.assign(new Event('devicemotion'), { accelerationIncludingGravity: { x, y: 0, z: 9.8 } }));
            await new Promise((done) => setTimeout(done, 16));
          }
        });
        const shakes = () => host.told.filter((m) => m.t === 'shake').length;
        await openDrawer(page);
        await page.getByTestId('shake-table').waitFor(); // this game can be shaken
        await page.locator('.side-close').click();

        const box = (await talkButton(page).boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await swing();
        await phase(page, 'held');
        await page.mouse.up();
        await sent(page, host, 1);
        assert.equal(shakes(), 0, 'while a finger holds the button');

        // Playing on while talking: the piece is down, and they talk on.
        await handsFree(page);
        await piece(true);
        await piece(false);
        await page.waitForTimeout(1200);
        await swing();
        assert.equal(shakes(), 0, 'hands-free, after a piece was put down');
        await page.getByTestId('talk-delete').click();
        await phase(page, 'idle');

        await page.waitForTimeout(1200);
        await swing();
        assert.equal(shakes(), 1, 'once they have stopped');
      });

      await t.test('the talk button and the table’s own gestures keep out of each other’s way on a phone', async () => {
        const { open } = await table(stack, linkToken);
        await open(b, 'Ben');
        for (const viewport of [phone.viewport, { width: 844, height: 390 }]) {
          const page = await open(b, 'Ana', { viewport, hasTouch: true, isMobile: true });
          await talkButton(page).waitFor();
          const shots = process.env.SHOTS;
          if (shots) await page.screenshot({ path: `${shots}/gestures-${viewport.width}-closed.png` });
          await openDrawer(page);
          const names = ['shake-table', 'high-five'];
          await page.getByTestId('high-five').scrollIntoViewIfNeeded();
          await page.waitForTimeout(400);
          if (shots) await page.screenshot({ path: `${shots}/gestures-${viewport.width}.png` });
          const seen = await page.evaluate((names) => names.map((id) => {
            const el = document.querySelector(`[data-testid=${id}]`)!, { left, top, right, bottom, height } = el.getBoundingClientRect();
            const corners = [[left + 4, top + 8], [right - 4, top + 8], [left + 4, bottom - 8], [right - 4, bottom - 8]];
            return { height, clear: corners.every(([x, y]) => el.contains(document.elementFromPoint(x, y))) };
          }), names);
          for (const s of seen) assert.ok(s.clear && s.height >= 44, `${viewport.width}: ${JSON.stringify(seen)}`);
          // The drawer goes to show the shake, and the button is ready again.
          await page.getByTestId('high-five').click();
          await page.locator('#table-drawer[data-open="true"]').waitFor({ state: 'detached' });
          await page.getByTestId('talk-button').and(page.locator(':enabled')).click({ trial: true });
          await page.context().close();
        }
      });

      await t.test('no button once the seat has gone to a bot', async () => {
        const { open } = await table(stack, linkToken);
        const page = await open(b, 'Ana');
        await talkButton(page).waitFor();
        await openDrawer(page);
        await page.getByTestId('leave-table').click();
        await page.getByTestId('confirm-leave').click();
        await page.getByText('Bot took over').first().waitFor();
        assert.equal(await page.getByTestId('talk-bar').count(), 0);
      });
    } finally {
      await b.close();
    }
  });
});

test('with the chat set to a team, nobody can talk to the whole table by mistake', { timeout: 120_000 }, async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/checks/fixtures/partners`);
    const b = await chromium.launch();
    try {
      const { open, host, ben } = await table(stack, linkToken, 4);
      const page = await open(b, 'Ana');
      await talkButton(page).waitFor();
      await openDrawer(page);
      await page.getByTestId('tab-chat').click();
      await page.getByTestId('chat-to-team').click();
      await talkButton(page).waitFor({ state: 'detached' });
      host.say(ben.seat, 'n1', TONE, said(['hello']), 'hello');
      await page.getByTestId('voice-arrival').waitFor(); // others are still heard
      await page.getByTestId('chat-to-table').click();
      await talkButton(page).waitFor();
    } finally {
      await b.close();
    }
  });
});
