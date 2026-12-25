// Gin rummy in a browser: a whole match on a 390 px phone, and every kind of move by dragging, tapping and keyboard on a phone held either way and on
// a wide screen, on both renderers and in every theme. Both share one host.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser, FrameLocator, Page } from 'playwright-core';
import { api, browser, confirmMove, createTable, push, root, waitSeq, waitYourTurn, withStack, type Stack } from '../../../checks/lib.ts';

const GAME = join(root, 'packages/games/gin-rummy');

/** The same game without its lesson and with the hands dealt on purpose, so that every kind of move comes up in a few turns: the first hand and every other one is one you can knock
 * with, and in the rest the bot knocks and four of your cards fit. */
function arranged(): string {
  const dir = mkdtempSync(join(tmpdir(), 'gin-rummy-'));
  cpSync(GAME, dir, { recursive: true, filter: (path) => !/node_modules|\/test$|tutorial\.json$/.test(path) });
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  const manifest = JSON.parse(readFileSync(join(dir, 'bgc.json'), 'utf8'));
  writeFileSync(join(dir, 'bgc.json'), JSON.stringify({ ...manifest, id: 'gin-rummy-arranged', rules: 'src/arranged.ts' }));
  writeFileSync(join(dir, 'src/arranged.ts'), `import game, { type State } from './index.ts';
const HANDS = [['4C 5C 6C 9D 9H 9S KC KD KH 2S', 'JD QS 8H 10S 7D 6H 5S 3H AH JC'], ['7C 3C 9C KS JD 5H 8S AD QH 7D', '4C 5C 6C 9D 9H 9S KC KD KH 2S']].map((h) => h.map((c) => c.split(' ')));
const deal = (st: State): State => {
  const [mine, theirs] = HANDS[st.handNo % 2];
  const rest = Object.values(st.zones).flat().filter((c) => !mine.includes(c) && !theirs.includes(c)).sort();
  return { ...st, zones: { ...st.zones, 'hand:s0': mine, 'hand:s1': theirs, pile: rest.slice(0, 1), stock: rest.slice(1) } };
};
export default {
  ...game,
  setup: (o) => deal(game.setup(o)),
  applyMove(st, seat, move, rng) {
    const res = game.applyMove(st, seat, move, rng);
    return res.ok && res.state.handNo !== st.handNo ? { ...res, state: deal(res.state) } : res;
  },
} as typeof game;
`);
  return dir;
}

let [stack, b, link, arrangedLink, done]: [Stack, Browser, string, string, () => void] = [] as never;
let stopped: Promise<void>;
before(async () => {
  await new Promise<void>((ready, fail) => {
    stopped = withStack(async (s) => {
      const dir = arranged();
      [link, arrangedLink] = (await Promise.all([GAME, dir].map((d) => push(s, d))).finally(() => rmSync(dir, { recursive: true }))).map((p) => p.linkToken);
      [stack, b] = [s, await browser()];
      ready();
      await new Promise<void>((end) => (done = end));
      await b.close();
    });
    stopped.catch(fail);
  });
}, { timeout: 180_000 });
after(async () => (done?.(), await stopped));

async function sit(game: string, options: object, context: object): Promise<{ page: Page; game: FrameLocator; tableId: string; errors: string[] }> {
  const { joinUrl, tableId } = await createTable(stack, game, 2, [1], { botDelayMs: 0, options });
  const page = await (await b.newContext(context)).newPage();
  // Pieces move at double speed, so a match takes a minute.
  await page.addInitScript(() => window === top && localStorage.setItem('bgc:settings', JSON.stringify({ motion: '2x' })));
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(joinUrl);
  await page.locator('input[name=nickname]').fill('Priya');
  await page.locator('[data-testid=join]').click();
  return { page, game: page.frameLocator('iframe[data-testid=game-frame]'), tableId, errors };
}
const seqOf = async (page: Page) => Number(await page.locator('[data-testid=seat-view]').getAttribute('data-seq'));

/** Words over other words or cut off by the edge, and pieces too small to press. */
const unreadable = (game: FrameLocator) => game.locator('.stage').evaluate(() => {
  const out: string[] = [];
  const words = [...document.querySelectorAll<HTMLElement>('.label')].filter((e) => e.textContent).map((e) => ({ text: e.textContent!, at: e.getBoundingClientRect() }));
  for (const [i, { text, at }] of words.entries()) {
    if (at.left < -1 || at.right > innerWidth + 1 || at.top < -1 || at.bottom > innerHeight + 1) out.push(`${text} is cut off`);
    // A line's box is taller than its letters.
    for (const o of words.slice(i + 1)) if (Math.min(at.right, o.at.right) - Math.max(at.left, o.at.left) > 2 && Math.min(at.bottom, o.at.bottom) - Math.max(at.top, o.at.top) > at.height * 0.4) out.push(`${text} and ${o.text} lie over each other`);
  }
  for (const e of document.querySelectorAll<HTMLElement>('.mirror-target[data-legal=true]')) {
    const { width, height } = e.getBoundingClientRect();
    if (Math.min(width, height) < 43.9) out.push(`${e.getAttribute('aria-label')} is ${width} by ${height}`);
  }
  return out;
});

const press = (game: FrameLocator, name: RegExp) => game.getByRole('button', { name });

describe('a table for two', { concurrency: 2 }, () => {
  test('a match plays through on a 390 px phone', { timeout: 240_000 }, async () => {
    const { page, game, tableId, errors } = await sit(link, { target: 50 }, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const over = game.locator('#board-facts', { hasText: 'Final scores: ' });
    const mine = page.locator('[data-testid=seat-view][data-your-turn=true]');
    const legal = game.locator('.mirror-target[data-legal=true]');
    for (;;) {
      const ended = await Promise.race([mine.waitFor({ timeout: 60_000 }).then(() => false), over.waitFor({ state: 'attached', timeout: 60_000 }).then(() => true)]);
      if (ended) break;
      await legal.first().waitFor();
      const at = await seqOf(page);
      // The plate knocks when it can, and otherwise names the card to let go.
      const plate = press(game, /^(Knock|Gin) with the/);
      const best = (await plate.count()) ? /with the (.*), leaving/.exec((await plate.getAttribute('aria-label'))!)![1] : '';
      const card = press(game, new RegExp(`^${best}, `));
      if (!best) await legal.last().tap();
      else if ((await plate.getAttribute('data-legal')) === 'true') await plate.tap();
      else await card.tap({ position: { x: 8, y: 12 } });
      await confirmMove(page);
      await waitSeq(page, at + 1, 9999);
    }
    const { log } = (await api(stack, 'GET', `/api/v1/tables/${tableId}/log`)).body;
    assert.equal(log.at(-1).events.at(-1).type, 'gin-rummy.game-over');
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/end.png` });
    assert.deepEqual(errors, []);
  });

  const SIZES = [
    { name: 'phone', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
    { name: 'sideways', viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true },
    { name: 'wide', viewport: { width: 1440, height: 900 } },
  ];
  const THEMES = [{ colorScheme: 'dark', contrast: 'no-preference' }, { colorScheme: 'light', contrast: 'no-preference' }, { colorScheme: 'dark', contrast: 'more' }, { colorScheme: 'light', contrast: 'more' }] as const;
  const ALL = { take: 3, draw: 3, discard: 3, knock: 3, lay: 3, pass: 2, done: 2, next: 2 };
  type Kind = keyof typeof ALL;

  for (const graphics of ['Compatibility', 'Ultra'])
    test(`every move is made by dragging, tapping and keyboard at every size and in every theme on ${graphics}`, { timeout: 300_000 }, async () => {
      await Promise.all(SIZES.map(async ({ name, ...context }) => {
        const { page, game, tableId, errors } = await sit(arrangedLink, { target: 150 }, context);
        await waitYourTurn(page);
        const legal = game.locator('.mirror-target[data-legal=true]');
        await legal.first().waitFor();
        const display = page.getByRole('button', { name: 'Display' });
        if (!(await display.isVisible())) await page.locator('.settings summary').click();
        await display.click();
        await game.getByRole('radio', { name: graphics, exact: true }).click();
        await page.keyboard.press('Escape');
        await game.locator(`.stage[data-renderer=${graphics === 'Ultra' ? 'pixi' : 'compat'}]`).waitFor();
        const used = Object.fromEntries(Object.keys(ALL).map((k) => [k, 0])) as Record<Kind, number>;
        const left = (...kinds: Kind[]) => kinds.some((k) => used[k] < ALL[k]);
        const made: Kind[] = [];
        for (let n = 0; left('knock', 'lay', 'done'); n++) {
          assert.ok(n < 90, `${name}: ${JSON.stringify(used)}`);
          const theme = THEMES[n % THEMES.length];
          await page.emulateMedia(theme);
          await waitYourTurn(page);
          await legal.first().waitFor();
          // Pieces settle before they are measured.
          await page.waitForTimeout(500);
          const can = async (name: RegExp) => (await press(game, name).and(game.locator('[data-legal=true]')).count()) > 0;
          const plate = press(game, /^(Knock|Gin) with the/);
          let kind: Kind;
          if (await can(/^Deal the next hand/)) kind = 'next';
          else if (await can(/^Count, with/)) kind = used.lay < 3 && (await can(/, lay off$/)) ? 'lay' : 'done';
          else if (await plate.count()) kind = (await can(/^(Knock|Gin) with the/)) && !left('draw', 'take', 'discard') ? 'knock' : 'discard';
          else if ((await can(/^Discards: .*take it$/)) && used.take <= used.draw && used.take < 3) kind = 'take';
          else kind = (await can(/^Pass$/)) ? 'pass' : 'draw';
          const best = (await plate.count()) ? /with the (.*), leaving/.exec((await plate.getAttribute('aria-label'))!)![1] : '';
          const card = press(game, kind === 'lay' ? /, lay off$/ : new RegExp(`^${best}, `)).first();
          const [piece, onto] = {
            take: [press(game, /^Discards: /), 'hand'], draw: [press(game, /^Stock: /), 'hand'], discard: [card, 'cloth'], knock: [card, 'plate'], lay: [card, 'meld'],
            pass: [press(game, /^Pass$/), ''], done: [press(game, /^Count, with/), ''], next: [press(game, /^Deal/), ''],
          }[kind] as [ReturnType<typeof press>, string];
          const way = (ALL[kind] === 3 ? ['drag', 'tap', 'keyboard'] : ['tap', 'keyboard'])[used[kind]++ % ALL[kind]];
          const where = `${name}, ${kind} by ${way}, ${theme.colorScheme} ${theme.contrast}`;
          assert.deepEqual(await unreadable(game), [], where);
          const shot = async (more = '') => process.env.SHOTS && (await page.screenshot({ path: `${process.env.SHOTS}/${graphics}-${name}-${String(n).padStart(2, '0')}-${kind}-${way}${more}.png` }));
          await shot();
          const at = await seqOf(page);
          if (way === 'drag') {
            // The card the keyboard left its ring on lies over its neighbours, and would be the one picked up.
            await game.locator('body').evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
            const from = (await piece.boundingBox())!;
            const board = (await game.locator('.mirror').boundingBox())!;
            await page.mouse.move(from.x + from.width * 0.2, from.y + from.height * 0.2);
            await page.mouse.down();
            await page.mouse.move(from.x + from.width * 0.2 + 12, from.y + from.height * 0.2 - 12, { steps: 3 });
            const target = onto === 'plate' ? await plate.boundingBox() : onto === 'meld' ? await press(game, /^Lay the /).first().boundingBox() : null;
            const to = target ? { x: target.x + target.width / 2, y: target.y + target.height / 2 } : { x: board.x + board.width / 2, y: board.y + board.height * (onto === 'hand' ? 0.85 : 0.45) };
            await page.mouse.move(to.x, to.y, { steps: 12 });
            // A busy machine draws the place it will land a while after the hand is over it, and a piece let go before that goes back.
            await game.locator('.landing [data-over]').waitFor({ timeout: 5000 }).catch(async (e) => (await shot('-lost'), assert.fail(`${where}: ${e.message}`)));
            await shot('-held');
            await page.mouse.up();
          } else {
            const press_ = async (what: typeof piece, twice: boolean) => {
              if (way === 'tap') {
                const box = (await what.boundingBox())!;
                await what.click({ position: { x: box.width * 0.2, y: box.height * 0.2 } });
                if (twice) await confirmMove(page);
                return;
              }
              await what.focus();
              await page.keyboard.press('Enter');
              if (!twice) return;
              await game.locator('.mirror-target[aria-pressed=true]').first().waitFor();
              await page.locator('[data-testid=confirm-move]:enabled').waitFor();
              await page.keyboard.press('Enter');
            };
            await press_(kind === 'knock' ? plate : piece, true);
          }
          await waitSeq(page, at + 1, 9999).catch(async (e) => (await shot('-stuck'), assert.fail(`${where}: ${e.message}`)));
          made.push(kind);
        }
        // What was meant is what was played.
        const { log } = (await api(stack, 'GET', `/api/v1/tables/${tableId}/log`)).body;
        const TOLD: Record<string, Kind> = { 'gin-rummy.take': 'take', 'gin-rummy.draw': 'draw', 'gin-rummy.discard': 'discard', 'gin-rummy.knock': 'knock', 'gin-rummy.lay': 'lay', 'gin-rummy.pass': 'pass', 'gin-rummy.deal': 'next' };
        const played = log.filter((e: any) => e.seat === 's0').map((e: any) => TOLD[e.events[0].type] ?? 'done');
        assert.deepEqual(played, made, name);
        assert.deepEqual(errors, [], name);
      }));
    });
});
