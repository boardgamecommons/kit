// A table played by keyboard and by ear: the arrow keys, where the keyboard goes when its piece leaves, and every rival's move said aloud.
import { selectPart } from '../../../scripts/test-parts.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Frame, GameEvent } from '@boardgamecommons/core';
import { api, browser, createTable, push, root, waitSeq, waitYourTurn, withStack } from '../../../checks/lib.ts';
import { nearestTo, towards } from '../src/keys.ts';
import type { Item } from '../src/scene.ts';
import { newMoves } from '../src/speak.ts';

const part = selectPart(import.meta.filename);

const at = (id: string, x: number, y: number, move: unknown = id): Item => ({ id, kind: 'cell', x, y, w: 10, h: 10, label: id, move: move as Item['move'] });

if (part('keys')) test('an arrow key goes to the nearest thing to press that way, and nowhere at the edge', () => {
  const a = at('a1', 0, 0);
  const items = [a, at('b1', 10, 0), at('fact', 11, 0, undefined), at('a2', 0, 10), at('b2', 10, 10), at('bag', 80, 25)];
  delete items[2].move;
  const go = (from: string, way: [number, number]) => towards(items, items.find((i) => i.id === from)!, way)?.id;
  assert.equal(go('a1', [1, 0]), 'b1');
  assert.equal(go('a1', [0, 1]), 'a2');
  assert.equal(go('b2', [1, 0]), 'bag', 'across a gap');
  assert.equal(go('bag', [-1, 0]), 'b2', 'and back');
  assert.equal(go('a1', [-1, 0]), undefined);
  assert.equal(go('a1', [0, -1]), undefined);
});

if (part('keys')) test('a card a little higher in a fanned hand is beside, never above', () => {
  const hand = [at('left', 0, 2), at('mid', 8, 0), at('right', 16, 2)];
  assert.equal(towards(hand, hand[0], [0, -1]), undefined);
  assert.equal(towards(hand, hand[0], [1, 0])?.id, 'mid');
  assert.equal(nearestTo([hand[0], hand[2]], { ...hand[1], x: 9 })?.id, 'right');
});

const frame = (seq: number, log: Frame['log'], seat: string | null = 's0') => ({ seq, log, seat, seats: ['s0', 's1'], bots: ['s1'] }) as unknown as Frame;
const words = (e: GameEvent) => (typeof e.say === 'string' ? e.say : null);
const entry = (seq: number, seat: string, ...say: (string | null)[]) => ({ seq, seat, events: say.map((s) => ({ type: 'x', say: s })) }) as Frame['log'][number];

if (part('keys')) test('new moves are said once: a rival’s in full, yours only for what it led to', () => {
  const first = frame(1, [entry(0, 's1', 'played A')]);
  assert.equal(newMoves(null, first, words), '', 'joining does not read the past');
  const next = frame(3, [...first.log, entry(1, 's0', 'played B', 'You won the trick'), entry(2, 's1', 'played C')]);
  assert.equal(newMoves(first, next, words), 'You won the trick. Bot 1 played C.');
  assert.equal(newMoves(next, next, words), '');
  assert.equal(newMoves(next, first, words), '', 'a replay going back');
  assert.equal(newMoves(first, frame(2, [...first.log, entry(1, 's1', null)]), words), '', 'an event with no words');
  assert.equal(newMoves(frame(0, []), frame(9, [1, 2, 3, 4].map((n) => entry(n, 's1', `played ${n}`))), words), 'Bot 1 played 3. Bot 1 played 4.', 'one round after a gap');
});

const GAMES = [
  { game: 'hex', seats: 2, moves: 4, said: /^Bot 1 placed at [A-K]\d+\.$/ },
  { game: 'terraces', seats: 2, moves: 6, said: /^Bot 1 (placed \w+ at Row \d, Column \d|drew a tile)/ },
  { game: 'reversi', seats: 2, moves: 4, said: /^Bot 1 placed at [a-h][1-8] and turned \d+\.$/ },
  { game: 'chess', seats: 2, moves: 4, said: /^Bot 1 moved the \w+ from [a-h][1-8] to [a-h][1-8]/ },
  { game: 'xiangqi', seats: 2, moves: 4, said: /^Bot 1 moved the \w+ on file [1-9] (across to file|forward( to file)?|back( to file)?) [1-9]/ },
  { game: 'shogi', seats: 2, moves: 4, said: /^Bot 1 (moved the [\w ]+ from [1-9][a-i] to [1-9][a-i]|dropped a \w+ on [1-9][a-i])/ },
  { game: 'hearts', seats: 4, moves: 5, said: /Bot \d played \w+ of (clubs|diamonds|spades|hearts)\./ },
  { game: 'spades', seats: 4, moves: 4, said: /Bot \d played \w+ of (clubs|diamonds|spades|hearts)/ },
  { game: 'euchre', seats: 4, moves: 4, said: /Bot \d (passed|ordered up|named|played \w+ of) ?(clubs|diamonds|spades|hearts)?/ },
  { game: 'five-hundred', seats: 4, moves: 4, said: /Bot \d (passed|bid|played \w+ of|laid)/ },
  { game: 'dominoes', seats: 2, moves: 4, said: /Bot 1 (played the (double )?\d|drew a tile)/ },
  { game: 'cribbage', seats: 2, moves: 4, said: /Bot 1 played \w+ of (clubs|diamonds|spades|hearts)/ },
  { game: 'bridge', seats: 4, moves: 4, said: /Bot \d (passed|bid|doubled|played \w+ of)/ },
  { game: 'gin-rummy', seats: 2, moves: 4, said: /Bot 1 (passed on the first card|drew from the stock|(discarded|took|laid off|knocked with \d+, discarding|went gin, discarding) \w+ of (clubs|diamonds|spades|hearts))/ },
  { game: 'oh-hell', seats: 7, moves: 4, said: /Bot \d played \w+ of (clubs|diamonds|spades|hearts)/ },
] as const;

// One after another, each with its own limit: together they were more pages than the machine could keep up with.
for (const { game: name, seats, moves, said } of GAMES.filter(({ game }) => part(game)))
  test(`${name} plays by keyboard alone, keeps the keyboard on the board, and says each rival’s move`, { timeout: 120_000 }, async () => {
    await withStack(async (stack) => {
      const b = await browser();
      try {
        const { linkToken } = await push(stack, `${root}/packages/games/${name}`);
        const { tableId, joinUrl } = await createTable(stack, linkToken, seats, Array.from({ length: seats - 1 }, (_, i) => i + 1));
        const page = await b.newPage();
        await page.goto(joinUrl);
        await page.locator('input[name=nickname]').fill('Sam');
        await page.locator('[data-testid=join]').click();
        await waitYourTurn(page);
        const game = page.frames().find((f) => f !== page.mainFrame())!;
        await game.locator('.mirror [data-move-index]').first().waitFor();
        // TalkBack reads what is written in the button, not its aria-label.
        assert.deepEqual(await game.evaluate(() => [...document.querySelectorAll<HTMLElement>('.mirror button')].filter((el) => !el.textContent?.includes(el.ariaLabel!)).map((el) => el.ariaLabel)), [], `${name}: a button with no words in it`);
        await game.evaluate(() => {
          const heard: string[] = ((window as any).heard = []);
          const region = document.querySelector('[data-live-announcer=polite]')!;
          new MutationObserver(() => region.textContent && heard.push(region.textContent)).observe(region, { childList: true, characterData: true, subtree: true });
        });
        const on = () => game.evaluate(() => (document.activeElement as HTMLElement).dataset.item);
        await game.locator('.mirror [data-move-index]').first().focus();
        const played = async () => (await api(stack, 'GET', `/api/v1/tables/${tableId}/log`)).body.log.filter((e: { seat: string }) => e.seat === 's0').length;
        const heard = (): Promise<string[]> => game.evaluate(() => (window as any).heard);
        const rivals = async () => (await heard()).filter((h) => said.test(h)).length;
        // The deal is random, and a Gin rummy hand can end before the rival has moved twice. Then play on into the next.
        for (let n = 1; n <= moves || (n <= moves * 3 && (await rivals()) < 2); n++) {
          await waitYourTurn(page);
          // A trick just won stays on show for a moment, and no card can be played until it has gone.
          await game.locator('.mirror [data-move-index]').first().waitFor();
          const seq = Number(await page.locator('[data-testid=seat-view]').getAttribute('data-seq'));
          const tried: string[] = [];
          // Hearts asks for three cards first.
          for (let i = 0; (await played()) < n; i++) {
            assert.ok(i < 60, `${name}, move ${n}: the arrow keys never reached a legal move`);
            assert.ok(await on(), `${name}, move ${n}: the keyboard left the board`);
            if (await page.locator('[data-testid=confirm-move]:not([disabled])').isVisible()) {
              await page.keyboard.press('Enter');
              // On a busy machine the host takes a while to answer. A second press before it has would be another move.
              for (let ms = 0; ms < 10_000 && (await played()) < n; ms += 100) await page.waitForTimeout(100);
              continue;
            }
            // As a person does it: press towards the nearest legal place, and from a spot already tried, another way than last time.
            const [x, y] = await game.evaluate(() => {
              const middle = (el: Element) => { const r = el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; };
              const [x, y] = middle(document.activeElement!);
              // A man of chess is picked up before it has anywhere to go. Resigning is not a place.
              const legal = [...document.querySelectorAll<HTMLElement>('.mirror [data-move-index][aria-pressed=false]')].filter((el) => !el.dataset.item!.startsWith('tag:'));
              const ways = (legal.length ? legal : [...document.querySelectorAll('.mirror button[data-lifts]')]).map(middle).map(([a, b]) => [a - x, b - y]);
              return ways.sort((p, q) => Math.hypot(p[0], p[1]) - Math.hypot(q[0], q[1]))[0] ?? [0, 0];
            });
            if (Math.hypot(x, y) < 1) {
              await page.keyboard.press('Enter');
              await game.waitForFunction(() => document.activeElement?.ariaPressed === 'true');
              continue;
            }
            const at = await on();
            const used = (key: string) => tried.filter((t) => t === `${at} ${key}`).length;
            const [[key]] = ([['ArrowLeft', -x], ['ArrowRight', x], ['ArrowUp', -y], ['ArrowDown', y]] as const).toSorted((p, q) => used(p[0]) - used(q[0]) || q[1] - p[1]);
            tried.push(`${at} ${key}`);
            await page.keyboard.press(key);
          }
          // The host has the move before the page shows it: until then the table still offers the turn just taken.
          await waitSeq(page, seq + 1, Infinity);
        }
        await waitYourTurn(page);
        // As above: with a won trick on show there is nothing to press, and the keyboard comes back once there is.
        await game.locator('.mirror [data-move-index]').first().waitFor();
        assert.ok(await on(), `${name}: the keyboard is still on the board`);
        const all = await heard();
        assert.ok(all.filter((h) => said.test(h)).length >= 2, `${name} said: ${all.join(' | ')}`);
        assert.ok(all.every((h) => !/You (placed|played|drew)/.test(h)), `${name} repeats your own move: ${all.join(' | ')}`);
        await page.close();
      } finally {
        await b.close();
      }
    });
  });
