// Voice notes at a real table, with a stand-in for the host's part (voice/table.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, firefox, webkit } from 'playwright-core';
import { FIGURE_IDS } from '@boardgamecommons/core';
import { api, createTable, drawn, join, openDrawer, push, root, withStack } from '../../../checks/lib.ts';
import { game, hold, table, talkButton } from './voice/table.ts';

const shots = process.env.CAPTURE_SCREENSHOTS; // a folder to put pictures in
const launch = { chromium: () => chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] }), firefox: () => firefox.launch(), webkit: () => webkit.launch() };

test('voice notes at a table', { timeout: 240_000 }, async (t) => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const b = await launch.chromium();
    try {
      await t.test('one player talks, and the other hears it from their figure and reads it', async () => {
        const { host, open, ana } = await table(stack, linkToken);
        const from = await open(b, 'Ana'), to = await open(b, 'Ben');
        await Promise.all([from, to].map((p) => talkButton(p).waitFor()));
        assert.equal(await from.evaluate(() => (window as any).asked), 0, 'nobody is asked for a microphone before they hold the button');
        // Keep what the game's own figures are told.
        await game(to).locator('.figure[data-seat] svg').first().waitFor();
        await game(to).locator('.figures').evaluate((el) => {
          const seen: string[] = ((window as any).talked = []);
          new MutationObserver((all) => all.forEach((m) => (m.target as Element).hasAttribute('data-talk') && seen.push((m.target as Element).closest('[data-seat]')!.getAttribute('data-seat')!))).observe(el, { subtree: true, attributeFilter: ['data-talk'] });
        });
        await to.mouse.click(5, 5); // a browser plays nothing before the first touch
        await hold(from);
        const arrival = to.getByTestId('voice-arrival');
        await arrival.waitFor();
        assert.match(await arrival.innerText(), /Ana[\s\S]*nice move/);
        await arrival.locator('[data-playing]').waitFor();
        if (shots) await to.screenshot({ path: `${shots}/voice-arrival-1280.png` });
        await arrival.waitFor({ state: 'detached' });
        assert.deepEqual([...new Set(await game(to).locator('.figures').evaluate(() => (window as any).talked))], [ana.seat], 'the sender’s figure talks, and no other');
        assert.equal(await game(to).locator('svg[data-talk]').count(), 0, 'and stops with the sound');
        assert.equal(await from.getByTestId('voice-arrival').count(), 0, 'nobody hears themselves back');
        assert.equal(host.sent.length, 1);
        assert.equal(host.sent[0].token, ana.token);
        assert.equal(host.sent[0].note.levels.length, 32);
        assert.match(host.asked[0], / Bearer \S+$/);

        await openDrawer(to);
        await to.getByTestId('tab-chat').click();
        const inChat = to.getByTestId('chat-message').getByTestId('voice-note');
        assert.match((await inChat.getByTestId('note-play').getAttribute('aria-label'))!, /^Play voice note from Ana, 1 seconds?$/);
        assert.equal((await inChat.getByTestId('note-words').innerText()).trim(), 'nice move');
        await to.getByTestId('chat-settings-toggle').click();
        await to.getByTestId('voice-words').click();
        assert.equal(await inChat.getByTestId('note-words').count(), 0);
        if (shots) { await drawn(to); await to.screenshot({ path: `${shots}/voice-chat-1280.png` }); }

        // Only when tapped: the note comes, and waits.
        await to.getByTestId('voice-play').click();
        const asked = host.asked.length;
        await hold(from);
        await arrival.waitFor();
        await to.waitForTimeout(500);
        assert.equal(host.asked.length, asked);
      });

      await t.test('a refused word is cut out, and a scream goes in at its own length', async () => {
        const { host, open } = await table(stack, linkToken);
        const page = await open(b, 'Ana');
        host.answers.push(() => ({ body: { cut: [[0.3, 0.6]] } }), () => ({ body: { cut: [[0.3, 0.6]] } }));
        await hold(page, 1200);
        await openDrawer(page);
        await page.getByTestId('tab-chat').click();
        await page.getByTestId('note-scream').waitFor();
        assert.equal(host.sent.length, 3, 'the recording, a cut the host could still hear, and a wider one');
        assert.equal(new Set(host.sent.map((s) => s.note.id)).size, 1);
        const [first, second, third] = host.sent.map((s) => s.note.screams);
        assert.deepEqual(first, []);
        assert.equal(second[0][0], 0.3);
        assert.ok(third[0][0] < 0.3);
        assert.equal((second[0][1] - second[0][0]).toFixed(3), (third[0][1] - third[0][0]).toFixed(3));
        const own = await page.evaluate(async (figure) => Promise.all([1, 2].map(async (n) => {
          const res = await fetch(`/voice/screams/${figure}-${n}.mp3`);
          return (await new AudioContext().decodeAudioData(await res.arrayBuffer())).duration;
        })), FIGURE_IDS[0]);
        const long = second[0][1] - second[0][0];
        assert.ok(own.some((s) => Math.abs(s - long) < 0.01), `${long} s is one of the player’s own figure’s screams: ${own}`);
      });

      await t.test('a note that fails says so and can be sent again; one that is refused can’t', async () => {
        const { host, open } = await table(stack, linkToken);
        const page = await open(b, 'Ana');
        host.answers.push(() => ({ status: 503, body: { error: 'Try again soon.' } }));
        await hold(page);
        await page.getByTestId('talk-problem').waitFor();
        assert.match(await page.getByTestId('talk-problem').innerText(), /Try again soon\./);
        await page.getByTestId('talk-again').click();
        await page.getByTestId('talk-problem').waitFor({ state: 'detached' });
        assert.equal(host.sent[0].note.id, host.sent[1].note.id);
        host.answers.push(() => ({ status: 422, body: { error: 'That wasn’t sent.' } }));
        await hold(page);
        await page.getByTestId('talk-problem').waitFor();
        assert.equal(await page.getByTestId('talk-again').count(), 0);
        await page.evaluate(() => ((window as any).mic = 'blocked'));
        await talkButton(page).hover();
        await page.mouse.down(); // it never starts
        await page.getByText('The microphone is blocked. Allow it for this site, then hold again.').waitFor();
        await page.mouse.up();
        await openDrawer(page);
        await page.getByTestId('tab-chat').click();
        await page.getByTestId('chat-input').fill('Hello');
        await page.getByTestId('chat-send').click();
        await page.getByText('Hello', { exact: true }).waitFor();
      });

      await t.test('a player who is muted is neither shown nor heard', async () => {
        const { host, open } = await table(stack, linkToken);
        const from = await open(b, 'Ana'), to = await open(b, 'Ben');
        await to.mouse.click(5, 5);
        await hold(from);
        await to.getByTestId('voice-arrival').waitFor();
        await openDrawer(to);
        await to.getByTestId('tab-chat').click();
        await to.getByTestId('chat-person').first().click();
        await to.getByTestId('mute-player').click();
        await to.getByTestId('voice-arrival').waitFor({ state: 'detached' });
        assert.equal(await to.getByTestId('voice-note').count(), 0);
        const asked = host.asked.length;
        await hold(from);
        await from.getByTestId('talk-status').filter({ hasText: /^$/ }).waitFor({ state: 'attached' });
        await to.waitForTimeout(500);
        assert.equal(await to.getByTestId('voice-arrival').count(), 0);
        assert.equal(host.asked.length, asked);
      });

      await t.test('a player waiting for a character’s voice is never sent in their own', async () => {
        const { open } = await table(stack, linkToken);
        const page = await open(b, 'Ana');
        await talkButton(page).waitFor();
        await page.evaluate(() => localStorage.setItem('bgc:character-voice', '1'));
        await page.reload();
        await page.getByTestId('talk-voices').waitFor(); // this host has no voices to load
        assert.equal(await talkButton(page).isDisabled(), true);
        await page.getByTestId('talk-voices').getByRole('button').click();
        await page.getByTestId('character-voice').waitFor();
      });

      await t.test('no button for a watcher, or where the host offers no voice, and no code for it either', async () => {
        const { open, joinUrl, host } = await table(stack, linkToken);
        const asked: string[] = [];
        const page = await open(b, 'Ana', { voice: false });
        page.on('request', (r) => asked.push(r.url()));
        await page.reload();
        await game(page).locator('.stage').waitFor();
        await page.waitForTimeout(500);
        assert.equal(await page.getByTestId('talk-bar').count(), 0);
        assert.equal(asked.some((u) => u.endsWith('/voice-kit.js')), false);
        const watcher = await (await b.newContext()).newPage();
        await host.stand(watcher);
        await watcher.goto(`${joinUrl}?watch=1`);
        await game(watcher).locator('.stage').waitFor();
        await watcher.waitForTimeout(500);
        assert.equal(await watcher.getByTestId('talk-bar').count(), 0);
      });

      await t.test('the button fits every size, beside the turn’s own buttons, and a hold leaves the board alone', async () => {
        for (const [width, height] of [[390, 844], [844, 390], [1440, 900]]) {
          const { open, host, ben } = await table(stack, linkToken);
          const page = await open(b, 'Ana', { viewport: { width, height } });
          await talkButton(page).waitFor();
          const seq = await page.getByTestId('seat-view').getAttribute('data-seq');
          const button = (await talkButton(page).boundingBox())!, board = (await page.getByTestId('game-holder').boundingBox())!;
          assert.ok(button.x + button.width <= width && button.y + button.height <= height, `${width}: on the page, not at ${JSON.stringify(button)}`);
          assert.ok(button.y >= board.y + board.height - 1 || button.x >= board.x + board.width - 1, `${width}: clear of the board`);
          if (shots) await page.screenshot({ path: `${shots}/voice-${width}.png` });
          await page.mouse.move(button.x + 28, button.y + 28);
          await page.mouse.down();
          await page.locator('[data-testid=talk][data-phase=held]').waitFor();
          await page.waitForTimeout(500);
          if (shots) await page.screenshot({ path: `${shots}/voice-${width}-held.png` });
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
          // A note that comes in meanwhile stays clear of the bottom, where a player's own pieces are.
          host.say(ben.seat, `n${width}`, Buffer.from('no sound'), { seconds: 2, levels: [0.5, 1], words: ['your', 'turn'] }, 'your turn');
          const card = (await page.getByTestId('voice-arrival').boundingBox())!;
          assert.ok(card.x >= 0 && card.x + card.width <= width && card.y + card.height < height * 0.6, `${width}: the note is at ${JSON.stringify(card)}`);
          if (shots) await page.screenshot({ path: `${shots}/voice-${width}-both.png` });
          await page.mouse.move(button.x - 140, button.y + 28, { steps: 6 });
          await page.locator('[data-testid=talk][data-deleting]').waitFor();
          await page.mouse.up();
          await page.locator('[data-testid=talk][data-phase=idle]').waitFor();
          await page.waitForTimeout(300);
          assert.equal(host.sent.length, 0, 'deleted, so never sent');
          assert.equal(await page.getByTestId('seat-view').getAttribute('data-seq'), seq);
          await page.context().close();
        }
      });
    } finally {
      await b.close();
    }
  });
});

test('a game’s page can’t reach the microphone, even once the shell may', { timeout: 120_000 }, async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const b = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
    try {
      const { tableId, joinUrl } = await createTable(stack, linkToken, 2);
      const { token } = await join(stack, tableId, 'Ana');
      await join(stack, tableId, 'Ben');
      const context = await b.newContext({ permissions: ['microphone'] });
      const page = await context.newPage();
      await page.addInitScript(([id, seat]) => {
        if (origin !== 'null') localStorage.setItem('bgc:seats', JSON.stringify({ [id]: JSON.parse(seat) }));
      }, [tableId, JSON.stringify({ token, nickname: 'Ana', game: 'hex' })]);
      await page.goto(joinUrl);
      await game(page).locator('.stage').waitFor();
      const ask = async () => {
        if (!navigator.mediaDevices) return 'nothing to ask';
        return navigator.mediaDevices.getUserMedia({ audio: true }).then(() => 'opened', (e: Error) => e.name);
      };
      assert.equal(await page.evaluate(ask), 'opened');
      assert.notEqual(await game(page).locator('body').evaluate(ask), 'opened');
    } finally {
      await b.close();
    }
  });
});

for (const engine of ['firefox', 'webkit'] as const) {
  test(`${engine}: a note goes from one player to the other`, { timeout: 120_000 }, async () => {
    await withStack(async (stack) => {
      const { linkToken } = await push(stack, `${root}/packages/games/hex`);
      const b = await launch[engine]();
      try {
        const { open, host } = await table(stack, linkToken);
        const from = await open(b, 'Ana'), to = await open(b, 'Ben');
        await talkButton(from).waitFor();
        await hold(from);
        await to.getByTestId('voice-arrival').waitFor();
        assert.match(await to.getByTestId('voice-arrival').innerText(), /Ana[\s\S]*nice move/);
        assert.equal(host.sent.length, 1);
      } finally {
        await b.close();
      }
    });
  });
}

test('two players and a real host: a note goes from one to the other, and a refused word goes to nobody', { timeout: 120_000 }, async () => {
  const written = [
    { seconds: 1.2, words: [{ text: 'lovely', from: 0.1, to: 0.5 }, { text: 'move', from: 0.6, to: 1 }] },
    { seconds: 1.2, words: [{ text: 'what', from: 0, to: 0.2 }, { text: 'a', from: 0.2, to: 0.3 }, { text: 'shit', from: 0.4, to: 0.6 }, { text: 'move', from: 0.7, to: 1 }] },
    { seconds: 2.3, words: [{ text: 'what', from: 0, to: 0.2 }, { text: 'a', from: 0.2, to: 0.3 }, { text: 'move', from: 1.9, to: 2.1 }] },
    { seconds: 1.2, words: [{ text: 'listen', from: 0.1, to: 0.5 }] },
  ];
  const kinds: string[] = [];
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const b = await launch.chromium();
    try {
      const { open, tableId, ana, ben } = await table(stack, linkToken);
      const [from, to] = [await open(b, 'Ana', { voice: false }), await open(b, 'Ben', { voice: false })];
      const heard: string[] = [];
      to.on('websocket', () => assert.fail('the page connected again'));
      to.on('response', (r) => void (/\/voice\//.test(r.url()) && r.url().includes(tableId) && heard.push(`${r.status()} ${r.headers()['content-type']}`)));
      await to.mouse.click(5, 5);
      for (const [n, words] of [[1, /lovely move/], [2, /what a[\s\S]*move/]] as const) {
        await hold(from, 1200);
        const arrival = to.getByTestId('voice-arrival');
        await arrival.waitFor();
        assert.match(await arrival.innerText(), words);
        assert.equal(await arrival.getByTestId('note-scream').count(), n - 1);
        await arrival.locator('[data-playing]').waitFor(); // it could be decoded
        await arrival.waitFor({ state: 'detached' });
      }
      assert.deepEqual(heard, ['200 audio/webm', '200 audio/ogg']);
      assert.deepEqual(kinds, ['audio/webm', 'audio/webm', 'audio/ogg']);
      assert.equal((await to.content()).includes('shit'), false);

      // Ben blocks Ana. Her next note is neither played, shown nor fetched.
      const testerId = await to.evaluate(() => localStorage.getItem('bgc:testerId'));
      const blocked = await api(stack, 'POST', `/api/v1/tables/${tableId}/block`, { token: ben.token, seat: ana.seat, testerId });
      assert.equal(blocked.status, 200, JSON.stringify(blocked.body));
      to.removeAllListeners('websocket');
      await to.reload();
      await talkButton(to).waitFor();
      heard.length = 0;
      await hold(from, 1200);
      await from.waitForTimeout(3000);
      assert.equal(kinds.length, 4, 'it was sent');
      assert.equal(await to.getByTestId('voice-arrival').count(), 0);
      assert.equal((await to.content()).includes('listen'), false);
      assert.deepEqual(heard, []);
    } finally {
      await b.close();
    }
  }, { transcribe: async (_, type) => (kinds.push(type), written.shift()!) });
});
