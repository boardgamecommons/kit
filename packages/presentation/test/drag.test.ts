// Every Reference game played by dragging, with a finger and with a mouse, on the real shell: a drop is the whole move.
import { selectPart } from '../../../scripts/test-parts.ts';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { firefox, webkit, type Frame, type Page } from 'playwright-core';
import { browser, confirmMove, createTable, push, root, waitSeq, waitYourTurn, withStack, type GameName, type Stack } from '../../../checks/lib.ts';

const part = selectPart(import.meta.filename);

type At = { x: number; y: number };
interface Finger { down(p: At): Promise<void>; to(p: At, steps?: number): Promise<void>; up(): Promise<void>; cancel?(): Promise<void> }

/** Each game pushed to a stack, once: a game with options takes a while to admit. */
const pushed = new WeakMap<Stack, Map<GameName, Promise<string>>>();
function linkTo(stack: Stack, name: GameName): Promise<string> {
  const links = pushed.get(stack) ?? new Map();
  pushed.set(stack, links);
  if (!links.has(name)) links.set(name, push(stack, `${root}/packages/games/${name}`).then((p) => p.linkToken));
  return links.get(name);
}

async function table(stack: Stack, page: Page, name: GameName, seats: number): Promise<Frame> {
  const link = await linkTo(stack, name);
  const { joinUrl } = await createTable(stack, link, seats, Array.from({ length: seats - 1 }, (_, i) => i + 1));
  // `deaf` makes the shell miss what the frame sends, as when it refuses a move or is slow. `missed` says that a move was among it.
  await page.addInitScript(() => {
    const Channel = window.MessageChannel;
    window.MessageChannel = class extends Channel {
      constructor() {
        super();
        this.port1.addEventListener('message', (e) => {
          // React wakes itself through a channel too, and never draws again if it loses one message.
          if (!(window as any).deaf || !e.data?.t) return;
          e.stopImmediatePropagation();
          if (e.data?.t === 'propose') (window as any).missed = true;
        });
      }
    };
  });
  await page.goto(joinUrl);
  await page.locator('input[name=nickname]').fill('drag-test');
  await page.locator('[data-testid=join]').click();
  await waitYourTurn(page);
  const game = page.frames().find((f) => f !== page.mainFrame())!;
  await game.locator('.mirror').waitFor();
  return game;
}

const seq = async (page: Page) => Number(await page.locator('[data-testid=seat-view]').getAttribute('data-seq'));
const spot = async (game: Frame, selector: string, fx = 0.5, fy = 0.5): Promise<At> => {
  const b = (await game.locator(selector).first().boundingBox())!;
  return { x: b.x + b.width * fx, y: b.y + b.height * fy };
};
/** A point of the stage, by its share of the width and height. */
const stage = (game: Frame, fx: number, fy: number) => spot(game, '.mirror', fx, fy);

function mouse(page: Page): Finger {
  return {
    down: async (p) => (await page.mouse.move(p.x, p.y), page.mouse.down()),
    to: (p, steps = 12) => page.mouse.move(p.x, p.y, { steps }),
    up: () => page.mouse.up(),
  };
}

async function finger(page: Page): Promise<Finger> {
  const cdp = await page.context().newCDPSession(page);
  let at: At = { x: 0, y: 0 };
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', p?: At) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [p] : [] });
  return {
    down: async (p) => void (await send('touchStart', (at = p))),
    async to(p, steps = 12) {
      const from = at;
      for (let i = 1; i <= steps; i++) await send('touchMove', (at = { x: from.x + ((p.x - from.x) * i) / steps, y: from.y + ((p.y - from.y) * i) / steps }));
    },
    up: async () => void (await send('touchEnd')),
    cancel: async () => void (await send('touchCancel')),
  };
}

async function drag(page: Page, f: Finger, from: At, to: At, hold = 250) {
  await f.down(from);
  await f.to(to);
  await page.waitForTimeout(hold);
  await f.up();
}

/** A stone brought to the finger by an empty space was never picked up, so it is chosen where it lands and asks for Confirm. */
async function aimed(page: Page, at: number) {
  await page.locator('[data-testid=confirm-move]:not([disabled])').waitFor();
  await page.waitForTimeout(400);
  assert.equal(await seq(page), at, 'a slide over empty spaces plays nothing by itself');
  await confirmMove(page);
}

type Play = (stack: Stack, page: Page, f: Finger, small: boolean) => Promise<void>;

/** How far below a place a finger must be for a piece it holds to be over it. A mouse holds a piece where it is. */
const under = (small: boolean, w: number) => (!small ? 0 : w < 76 ? 34 + w * 0.725 : w * 0.28);
const shot = (page: Page, name: string) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });

/** A stone from the heap, one brought to the finger by an empty space, and two drags that are called off. */
const hex: Play = async (stack, page, f, small) => {
  const game = await table(stack, page, 'hex', 2);
  // Any of the three stones in the heap can be picked up.
  const [heap, second, third] = [0, 1, 2].map((n) => `.mirror-handle[data-drag] >> nth=${n}`);
  const clear = under(small, (await game.locator(heap).boundingBox())!.width);
  const below = async (cell: string) => {
    const p = await spot(game, `[data-cell="${cell}"]`);
    return { x: p.x, y: p.y + clear };
  };
  const label = (cell: string) => game.locator(`[data-cell="${cell}"]`).getAttribute('aria-label');
  const at = await seq(page);
  // A phone takes the finger away for a call or its own Back gesture; a mouse has Esc.
  await f.down(await spot(game, heap));
  await f.to(await below('5,5'));
  await page.waitForTimeout(250);
  if (f.cancel) await f.cancel();
  else await page.keyboard.press('Escape').then(() => f.up());
  // Let go beside the board, it goes home.
  await drag(page, f, await spot(game, second), await stage(game, 0.1, small ? 0.97 : 0.3));
  await page.waitForTimeout(400);
  assert.equal(await seq(page), at, 'a drag that is called off plays nothing');
  assert.equal(await game.locator('.mirror[data-holding]').count(), 0);
  // A drop the shell never took is not a confirmation of the tap that comes after it.
  await page.evaluate(() => ((window as any).deaf = true));
  await drag(page, f, await spot(game, third), await below('5,5'));
  // A slow page can still have the drop on its way to the shell, which would play it if it listened again now.
  await page.waitForFunction(() => (window as any).missed);
  // The drag library stops any click for 50 ms after a drag, longer if the page is busy. Nobody taps that fast, and this is asked after it.
  await game.evaluate(() => new Promise((done) => setTimeout(done, 100)));
  await page.evaluate(() => ((window as any).deaf = false));
  await game.locator('[data-cell="5,5"]').click();
  await page.locator('[data-testid=confirm-move]:not([disabled])').waitFor();
  await page.waitForTimeout(400);
  assert.equal(await seq(page), at, 'the tap still asks for Confirm');
  await confirmMove(page);
  await waitSeq(page, at + 1, at + 2);
  assert.match((await label('5,5'))!, /occupied by/);
  await waitYourTurn(page);
  // The shell says whose turn it is before the board has drawn it.
  await game.locator('[data-cell][aria-label*="empty, legal"]').first().waitFor();
  const then = await seq(page);
  const cells = await game.locator('[data-cell][aria-label*="empty, legal"]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.cell!));
  const [start, to] = [cells.includes('3,7') ? '3,7' : '2,7', cells.includes('7,3') ? '7,3' : '8,3'];
  await f.down(await spot(game, `[data-cell="${start}"]`));
  await f.to(await below(to));
  await page.waitForTimeout(250);
  await shot(page, `hex-${small ? 'finger' : 'mouse'}`);
  await f.up();
  await aimed(page, then);
  await waitSeq(page, then + 1, then + 2);
  assert.match((await label(to))!, /occupied by/);
};

const terraces: Play = async (stack, page, f, small) => {
  const game = await table(stack, page, 'terraces', 2);
  const at = await seq(page);
  const cell = await spot(game, '[data-cell][data-legal=true]');
  const w = (await game.locator('[data-tile]').first().boundingBox())!.width;
  await drag(page, f, await spot(game, '[data-tile]'), { x: cell.x, y: cell.y + under(small, w) });
  await waitSeq(page, at + 1);
  await game.locator('[data-action=draw][data-legal=true]').waitFor();
  await f.down(await spot(game, '[data-action=draw]'));
  await f.to(small ? await stage(game, 0.3, 0.85) : await stage(game, 0.9, 0.3));
  await page.waitForTimeout(250);
  await shot(page, `terraces-${small ? 'finger' : 'mouse'}`);
  await f.up();
  await waitSeq(page, at + 2, at + 9);
  assert.equal(await game.locator('[data-tile]').count(), 2, 'the rack is full again');
};

/** Three cards to pass, one of them taken back, then a card the rules refuse and one they allow. */
const hearts: Play = async (stack, page, f, small) => {
  const game = await table(stack, page, 'hearts', 4);
  const cloth = await stage(game, 0.5, 0.35);
  const names = await Promise.all([0, 4, 8].map((n) => game.locator('[data-card]').nth(n).getAttribute('data-card')));
  const staged = (n: number) => game.waitForFunction((n) => document.querySelectorAll('[data-card][aria-pressed=true]').length === n, n);
  const take = async (selector: string) => {
    // A card slides along the hand as others leave it.
    await page.waitForTimeout(100);
    return spot(game, selector, 0.2, 0.2);
  };
  for (const [i, c] of names.entries()) {
    await drag(page, f, await take(`[data-card="${c}"]`), cloth);
    await staged(i + 1);
  }
  await drag(page, f, await take(`[data-card="${names[1]}"]`), await stage(game, 0.5, 0.85));
  await staged(2);
  await drag(page, f, await take(`[data-card="${names[1]}"]`), cloth);
  await staged(3);
  await confirmMove(page);
  // While three cards wait to be passed none can be played, so one that can means the pass is over. Until then "your turn" may be the pass.
  await game.locator('[data-card][data-legal=true]').first().waitFor();
  await waitYourTurn(page);
  const at = await seq(page);
  await drag(page, f, await take('[data-card][data-legal=false]'), cloth);
  await page.locator('[data-testid=message]').filter({ hasText: /\w/ }).waitFor();
  assert.equal(await seq(page), at, 'a card the rules refuse is not played');
  await f.down(await take('[data-card][data-legal=true]'));
  await f.to(cloth);
  await game.locator('.landing [data-over]').waitFor();
  await shot(page, `hearts-${small ? 'finger' : 'mouse'}`);
  await f.up();
  await waitSeq(page, at + 1, at + 9);
};

const reversi: Play = async (stack, page, f, small) => {
  const game = await table(stack, page, 'reversi', 2);
  const heap = '.mirror-handle[data-drag]';
  const clear = under(small, (await game.locator(heap).boundingBox())!.width);
  const over = async (id: string) => {
    const p = await spot(game, `[data-item="${id}"]`);
    return { x: p.x, y: p.y + clear };
  };
  const label = (id: string) => game.locator(`[data-item="${id}"]`).getAttribute('aria-label');
  // From the heap, where letting go plays it, then brought to the pointer by an empty square, where it only chooses.
  let at = await seq(page);
  await drag(page, f, await spot(game, heap), await over('square:2,3'));
  await waitSeq(page, at + 1, at + 2);
  assert.equal(await label('square:2,3'), 'c4, Black');
  await waitYourTurn(page);
  at = await seq(page);
  const open = (await game.locator('[data-item][data-legal=true]').first().getAttribute('data-item'))!;
  const p = await spot(game, `[data-item="${open}"]`);
  await drag(page, f, { x: p.x, y: p.y + 12 }, await over(open));
  await aimed(page, at);
  await waitSeq(page, at + 1, at + 2);
  assert.notEqual(await label(open), null);
  await waitYourTurn(page);
};

/** A bid laid on your own plate, one let go on the bare cloth, then a card. */
const spades: Play = async (stack, page, f, small) => {
  const game = await table(stack, page, 'spades', 4);
  const at = await seq(page);
  await drag(page, f, await spot(game, '[data-bid="3"]'), await stage(game, 0.5, 0.05));
  await page.waitForTimeout(400);
  assert.equal(await seq(page), at, 'a bid let go anywhere else goes back');
  const plate = await spot(game, '.mirror-zone');
  const w = (await game.locator('[data-bid="3"]').boundingBox())!.width;
  await drag(page, f, await spot(game, '[data-bid="3"]'), { x: plate.x, y: plate.y + under(small, w) });
  await waitSeq(page, at + 1, at + 9);
  await waitYourTurn(page);
  await game.locator('[data-card][data-legal=true]').first().waitFor();
  const then = await seq(page);
  await f.down(await spot(game, '[data-card][data-legal=true]', 0.2, 0.2));
  await f.to(await stage(game, 0.5, 0.35));
  await game.locator('.landing [data-over]').waitFor();
  await shot(page, `spades-${small ? 'finger' : 'mouse'}`);
  await f.up();
  await waitSeq(page, then + 1, then + 9);
};

/** A call laid on your own plate, one let go on the bare cloth, then a card to the trick. */
const euchre: Play = async (stack, page, f, small) => {
  const game = await table(stack, page, 'euchre', 4);
  const at = await seq(page);
  const call = '[data-call]:not([data-call=pass])';
  await drag(page, f, await spot(game, call), await stage(game, 0.5, 0.05));
  await page.waitForTimeout(400);
  assert.equal(await seq(page), at, 'a call let go anywhere else goes back');
  const plate = await spot(game, '.mirror-zone');
  const w = (await game.locator(call).first().boundingBox())!.width;
  await drag(page, f, await spot(game, call), { x: plate.x, y: plate.y + under(small, w) });
  await waitSeq(page, at + 1, at + 9);
  await waitYourTurn(page);
  await game.locator('[data-card][data-legal=true]').first().waitFor();
  const then = await seq(page);
  await f.down(await spot(game, '[data-card][data-legal=true]', 0.2, 0.2));
  await f.to(await stage(game, 0.5, 0.35));
  await game.locator('.landing [data-over]').waitFor();
  await shot(page, `euchre-${small ? 'finger' : 'mouse'}`);
  await f.up();
  await waitSeq(page, then + 1, then + 9);
};

/** A bid laid on your own plate. If the bots let it stand, three cards for the kitty, one of them taken back. Then a card to the trick. */
const fiveHundred: Play = async (stack, page, f, small) => {
  const game = await table(stack, page, 'five-hundred', 4);
  const at = await seq(page);
  // Open misère outranks all but two bids, so the bots nearly always let it stand and the kitty comes here.
  const bid = '[data-call=open-misere]';
  const plate = await spot(game, '.mirror-zone');
  const w = (await game.locator(bid).boundingBox())!.width;
  await drag(page, f, await spot(game, bid), { x: plate.x, y: plate.y + under(small, w) });
  await waitSeq(page, at + 1, at + 12);
  await waitYourTurn(page);
  const cloth = await stage(game, 0.5, small ? 0.45 : 0.4);
  const staged = (n: number) => game.waitForFunction((n) => document.querySelectorAll('[data-card][aria-pressed=true]').length === n, n);
  const names = await Promise.all([0, 5, 9].map((n) => game.locator('[data-card]').nth(n).getAttribute('data-card')));
  const lay = async (n: number, to: At, then: number) => {
    // A card slides along the hand as others leave it.
    await page.waitForTimeout(200);
    await drag(page, f, await spot(game, `[data-card="${names[n]}"]`, 0.2, 0.2), to);
    await staged(then);
  };
  await lay(0, cloth, 1);
  await lay(0, await stage(game, 0.5, 0.9), 0);
  await lay(0, cloth, 1);
  await lay(1, cloth, 2);
  await lay(2, cloth, 3);
  await confirmMove(page);
  await game.locator('[data-card][data-legal=true]:not([data-card=X])').first().waitFor();
  await waitYourTurn(page);
  const then = await seq(page);
  await f.down(await spot(game, '[data-card][data-legal=true]:not([data-card=X])', 0.2, 0.2));
  await f.to(await stage(game, 0.5, 0.35));
  await game.locator('.landing [data-over]').waitFor();
  await shot(page, `five-hundred-${small ? 'finger' : 'mouse'}`);
  await f.up();
  await waitSeq(page, then + 1, then + 12);
};

/** A bid of seven laid on your own plate, in a suit your partner hasn't named, so that this player always plays the hand. Then a card to the trick. */
const bridge: Play = async (stack, page, f, small) => {
  const game = await table(stack, page, 'bridge', 4);
  const at = await seq(page);
  const theirs = await game.locator('[data-call][aria-label*="bid by Bot 2"]').evaluateAll((all) => all.map((e) => (e as HTMLElement).dataset.call!.slice(2)));
  const bid = `[data-call="7-${['N', 'S', 'H', 'D', 'C'].find((s) => !theirs.includes(s))}"]`;
  await drag(page, f, await spot(game, bid), await stage(game, 0.5, 0.05));
  await page.waitForTimeout(400);
  assert.equal(await seq(page), at, 'a bid let go anywhere else goes back');
  const plate = await spot(game, '.mirror-zone');
  const w = (await game.locator(bid).boundingBox())!.width;
  await drag(page, f, await spot(game, bid), { x: plate.x, y: plate.y + under(small, w) });
  await waitSeq(page, at + 1, at + 9);
  await waitYourTurn(page);
  // A bot may have doubled it.
  if (await game.locator('[data-call=pass]').count()) {
    const doubled = await seq(page);
    await game.locator('[data-call=pass]').click();
    await confirmMove(page);
    await waitSeq(page, doubled + 1, doubled + 9);
    await waitYourTurn(page);
  }
  await game.locator('[data-card][data-legal=true]').first().waitFor();
  const then = await seq(page);
  await f.down(await spot(game, '[data-card][data-legal=true]', 0.2, 0.2));
  await f.to(await stage(game, 0.5, 0.4));
  await game.locator('.landing [data-over]').waitFor();
  await shot(page, `bridge-${small ? 'finger' : 'mouse'}`);
  await f.up();
  await waitSeq(page, then + 1, then + 9);
};

/** Two cards for the crib, one of them taken back, then a card to the count. */
const cribbage: Play = async (stack, page, f, small) => {
  const game = await table(stack, page, 'cribbage', 2);
  const cloth = await stage(game, 0.5, small ? 0.45 : 0.4);
  const names = await Promise.all([0, 5].map((n) => game.locator('[data-card]').nth(n).getAttribute('data-card')));
  const card = (n: number) => `[data-card="${names[n]}"]`;
  const staged = (n: number) => game.waitForFunction((n) => document.querySelectorAll('[data-card][aria-pressed=true]').length === n, n);
  const move = async (n: number, to: At, then: number) => {
    // A card slides along the hand as others leave it.
    await page.waitForTimeout(200);
    await drag(page, f, await spot(game, card(n), 0.2, 0.2), to);
    await staged(then);
  };
  await move(0, cloth, 1);
  await move(0, await stage(game, 0.5, 0.9), 0);
  await move(0, cloth, 1);
  await move(1, cloth, 2);
  await confirmMove(page);
  await waitYourTurn(page);
  await game.locator('[data-card][data-legal=true]').first().waitFor();
  const at = await seq(page);
  await f.down(await spot(game, '[data-card][data-legal=true]', 0.2, 0.2));
  await f.to(cloth);
  await game.locator('.landing [data-over]').waitFor();
  await shot(page, `cribbage-${small ? 'finger' : 'mouse'}`);
  await f.up();
  await waitSeq(page, at + 1, at + 9);
};

/** A card moved along the hand while it lies there, then three turns: a card drawn from the stock into the hand, and one let go on the cloth. */
const ginRummy: Play = async (stack, page, f, small) => {
  const game = await table(stack, page, 'gin-rummy', 2);
  const cards = () => game.locator('.mirror [data-card]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.card!));
  const names = await cards();
  await page.waitForTimeout(500);
  await drag(page, f, await spot(game, `[data-card="${names[0]}"]`, 0.2, 0.2), await spot(game, `[data-card="${names[4]}"]`, 0.4, small ? 0.75 : 0.5));
  await game.waitForFunction((first) => document.querySelector<HTMLElement>('.mirror [data-card]')?.dataset.card !== first, names[0]);
  assert.deepEqual((await cards()).sort(), [...names].sort(), 'the same cards in another order');
  for (let n = 0; n < 3; ) {
    await waitYourTurn(page);
    await game.locator('.mirror [data-legal=true]').first().waitFor();
    await page.waitForTimeout(500);
    const at = await seq(page);
    // A bot can knock before the third discard. Any legal cards then go on melds, so count and deal another hand.
    const action = game.getByRole('button', { name: /^(Pass$|Count,|Deal the next hand$)/ });
    if (await action.count()) {
      await action.click();
      await confirmMove(page);
      await waitSeq(page, at + 1, at + 9);
      continue;
    }
    if (!(await game.locator('[data-card][data-legal=true]').count())) {
      await f.down(await spot(game, '[data-item=stock]'));
      await f.to(await stage(game, 0.5, 0.85));
      await game.locator('.landing [data-over]').waitFor();
      await shot(page, `gin-rummy-draw-${small ? 'finger' : 'mouse'}`);
      await f.up();
      await waitSeq(page, at + 1, at + 9);
      continue;
    }
    await f.down(await spot(game, '[data-card][data-legal=true]', 0.2, 0.2));
    await f.to(await stage(game, 0.5, 0.4));
    await game.locator('.landing [data-over]').waitFor();
    await f.up();
    await waitSeq(page, at + 1, at + 9);
    n++;
  }
};

/** Whatever each turn asks for, until every kind of move has been made: a tile let go anywhere on the table, one that fits both ends put at the
 * end it is held over, a tile drawn from the boneyard into the hand, and one that does not fit and comes back. */
const dominoes: Play = async (stack, page, f, small) => {
  const game = await table(stack, page, 'dominoes', 2);
  const made = new Set<string>();
  for (let turn = 0; turn < 90 && !['play', 'end', 'draw', 'refused'].every((kind) => made.has(kind)); turn++) {
    await game.locator('.mirror [data-move-index]').first().waitFor();
    // The last tile has to come to rest before the next is picked up.
    await page.waitForTimeout(500);
    const at = await seq(page);
    const [loose, fits] = await Promise.all(['[data-tile]:not([data-move-index])', '[data-tile][data-move-index]'].map((q) => game.locator(`.mirror ${q}`).evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.tile!))));
    if (await game.getByRole('button', { name: 'Deal the next hand' }).count()) {
      await game.getByRole('button', { name: 'Deal the next hand' }).click();
      await confirmMove(page);
    } else if (loose.length && !made.has('refused') && fits.length) {
      await drag(page, f, await spot(game, `[data-tile="${loose[0]}"]`), await stage(game, 0.5, 0.45));
      await page.waitForTimeout(400);
      assert.equal(await seq(page), at, 'a tile that does not fit is not played');
      assert.equal(await game.locator('.mirror[data-holding]').count(), 0);
      made.add('refused');
      continue;
    } else if (!fits.length) {
      const [draw, pass] = [game.getByRole('button', { name: /^Boneyard/ }), game.getByRole('button', { name: /^Pass/ })];
      if (await pass.count()) await pass.click().then(() => confirmMove(page));
      else {
        const box = (await draw.boundingBox())!;
        // The drawn tile rides above a finger. Aim at the bottom of the last tile, even when eight fit in one short row.
        const rack = await spot(game, '.mirror [data-tile] >> nth=-1', 0.5, 1);
        await drag(page, f, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, rack);
        made.add('draw');
      }
    } else {
      const from = await spot(game, `[data-tile="${fits[0]}"]`);
      await f.down(from);
      await f.to(await stage(game, 0.5, 0.45));
      await page.waitForTimeout(150);
      if (await game.locator('[data-end]').count()) {
        const end = (await game.locator('[data-end=right]').boundingBox())!;
        const clear = under(small, (await game.locator(`[data-tile="${fits[0]}"]`).boundingBox())!.width);
        await f.to({ x: end.x + end.width / 2, y: end.y + end.height / 2 + clear });
        await page.waitForTimeout(250);
        made.add('end');
      } else made.add('play');
      await shot(page, `dominoes-${small ? 'finger' : 'mouse'}`);
      await f.up();
      await game.locator(`[data-tile="${fits[0]}"]`).waitFor({ state: 'detached' });
    }
    await waitSeq(page, at + 1, at + 40);
  }
  assert.deepEqual([...made].sort(), ['draw', 'end', 'play', 'refused']);
};

const PHONE = { viewport: { width: 412, height: 860 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
const WIDE = { viewport: { width: 1280, height: 800 } };

const GAMES: Record<string, Play> = { Hex: hex, Terraces: terraces, Hearts: hearts, Reversi: reversi };

for (const [name, small, engine, games] of [
  ['a finger', true, null, ['Hex', 'Terraces', 'Hearts', 'Reversi']],
  ['a mouse', false, null, ['Hex', 'Terraces', 'Hearts', 'Reversi']],
  ['a mouse in Firefox', false, firefox, ['Hex', 'Terraces', 'Hearts']],
  ['a mouse in WebKit', false, webkit, ['Hex', 'Terraces', 'Hearts']],
] as const) {
  if (!part(engine?.name() ?? (small ? 'finger' : 'mouse'))) continue;
  const skip = engine !== null && !process.env.CI && !existsSync(engine.executablePath()) && `${engine.name()} is not installed: npx playwright-core install ${engine.name()}`;
  for (const game of games)
    test(`${game} is played by dragging with ${name}`, { timeout: 180_000, skip }, () =>
      withStack(async (stack) => {
        const b = engine ? await engine.launch({ headless: true }) : await browser();
        try {
          const page = await (await b.newContext(small ? PHONE : WIDE)).newPage();
          await GAMES[game](stack, page, small ? await finger(page) : mouse(page), small);
        } finally {
          await b.close();
        }
      }),
    );
}

for (const [name, play] of [['Spades', spades], ['Cribbage', cribbage], ['Euchre', euchre], ['Bridge', bridge], ['500', fiveHundred], ['Dominoes', dominoes], ['Gin rummy', ginRummy]] as const)
  if (part(name)) test(`${name} is played by dragging with a finger and with a mouse`, { timeout: 180_000 }, () =>
    withStack(async (stack) => {
      const b = await browser();
      try {
        await Promise.all([true, false].map(async (small) => {
          const page = await (await b.newContext(small ? PHONE : WIDE)).newPage();
          await play(stack, page, small ? await finger(page) : mouse(page), small);
        }));
      } finally {
        await b.close();
      }
    }),
  );

// A phone that is busy may draw nothing between the lift and the letting go. The piece still goes where it was let go.
if (part('frames')) test('a stone let go before the page could draw it held lands where the finger was', { timeout: 120_000 }, () =>
  withStack(async (stack) => {
    const b = await browser();
    try {
      const page = await (await b.newContext(WIDE)).newPage();
      const game = await table(stack, page, 'hex', 2);
      const at = await seq(page);
      const [heap, cell] = [await spot(game, '.mirror-handle[data-drag]'), await spot(game, '[data-cell="5,5"]')];
      await game.evaluate(() => {
        const draw = window.requestAnimationFrame;
        window.requestAnimationFrame = (f) => draw((t) => ((window as any).busy ? window.requestAnimationFrame(f) : f(t)));
        (window as any).busy = true;
      });
      await drag(page, mouse(page), heap, cell);
      await game.evaluate(() => ((window as any).busy = false));
      await waitSeq(page, at + 1, at + 2);
      assert.match((await game.locator('[data-cell="5,5"]').getAttribute('aria-label'))!, /occupied by/);
    } finally {
      await b.close();
    }
  }));

/** ADR 0005's budget for one frame, in ms. */
const FRAME = 16.6;

// What the page itself does for each frame while a piece is held: its script, styles and layout. Drawing the picture is left out, because
// a test machine has no graphics card, and draws in software what a phone's own chip would; that still has to be measured on real phones.
if (part('frames')) test("the page's own work stays within the frame budget while a piece is held", { timeout: 180_000 }, () =>
  withStack(async (stack) => {
    const b = await browser();
    try {
      for (const [name, seats, piece] of [['hex', 2, '.mirror-handle[data-drag]'], ['terraces', 2, '[data-tile]'], ['hearts', 4, '[data-card]']] as const) {
        const page = await (await b.newContext(PHONE)).newPage();
        const game = await table(stack, page, name, seats);
        const f = await finger(page);
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Performance.enable');
        const work = async () => (await cdp.send('Performance.getMetrics')).metrics.reduce((ms, m) => ms + (/^(Script|Layout|RecalcStyle)Duration$/.test(m.name) ? m.value * 1000 : 0), 0);
        // The renderer for machines with no graphics card, then PixiJS, which phones use.
        for (const [renderer, graphics] of [['compat', 'compatibility'], ['pixi', 'standard']]) {
          await game.evaluate((g) => dispatchEvent(new CustomEvent('bgc:settings', { detail: { graphics: g } })), graphics);
          await game.locator(renderer === 'pixi' ? '.stage-canvas canvas' : '.stage-paint').waitFor();
          // The pictures are loaded and drawn once first.
          await page.waitForTimeout(1500);
          await f.down(await spot(game, piece, 0.2, 0.2));
          await f.to(await stage(game, 0.5, 0.5));
          await game.locator('.mirror[data-holding]').waitFor();
          await game.evaluate(() => {
            const w = window as any;
            w.beats = [];
            const beat = (t: number) => w.beats && (w.beats.push(t), requestAnimationFrame(beat));
            requestAnimationFrame(beat);
          });
          const before = await work();
          // In and out of the places it could go, which is the most a held piece asks of the page.
          for (let i = 0; i < 6; i++) await f.to(await stage(game, i % 2 ? 0.25 : 0.75, 0.35 + (i % 3) * 0.12), 20);
          const spent = (await work()) - before;
          const frames: number = await game.evaluate(() => {
            const n = (window as any).beats.length;
            (window as any).beats = null;
            return n;
          });
          assert.equal(await game.locator('.mirror[data-holding]').count(), 1, 'it was held all along');
          await f.cancel!();
          await game.locator('.mirror[data-holding]').waitFor({ state: 'detached' });
          const each = spent / frames;
          console.log(`${name}, ${renderer}: ${each.toFixed(1)} ms of the page's own work a frame, over ${frames} frames`);
          assert.ok(frames > 20, `only ${frames} frames`);
          assert.ok(each < FRAME, `${name}: ${each.toFixed(1)} ms of work a frame`);
        }
        await page.close();
      }
    } finally {
      await b.close();
    }
  }),
);
