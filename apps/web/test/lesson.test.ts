// Every Reference game's lesson (ticket 119), in a real browser and by keyboard alone: no mouse, no script pressing a button. It keeps its
// place through a reload and with the host out of reach, stays out of the player's tables, and says why a move can't be played.
import { selectPart } from '../../../scripts/test-parts.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright-core';
import type { Json, Tutorial } from '@boardgamecommons/core';
import { browser, push, root, waitKept, withStack, type Stack } from '../../../checks/lib.ts';

const part = selectPart(import.meta.filename);

type Move = { kind: string; card?: string; cards?: string[]; q?: number; r?: number; tile?: string; x?: number; y?: number; path?: number[]; from?: string; to?: string; man?: string; promote?: true };
/** What a player presses to make a move, in order. */
const PRESSES: Record<string, (m: Move, point: string[]) => string[]> = {
  hearts: (m) => (m.cards ?? [m.card!]).map((c) => `hand:${c}`),
  hex: (m, point) => [m.kind === 'swap' ? point[0] : `cell:${m.q},${m.r}`],
  terraces: (m, point) => (m.kind === 'draw' ? ['bag'] : [...(m.tile ? [`tile:${m.tile}`] : point.filter((p) => p.startsWith('tile:')).slice(0, 1)), `cell:${m.x},${m.y}`]),
  xiangqi: ({ from, to }) => [`point:${from}`, `point:${to}`],
  shogi: ({ man, from, to, promote }, point) => [man ? `hand:${man}` : `square:${from}`, `square:${to}`, ...(promote && point.includes('choice:promote') ? ['choice:promote'] : [])],
  draughts: ({ path }) => [path![0], path!.at(-1)!].map((n) => `square:${n}`),
};
const lessonOf = (name: string) => JSON.parse(readFileSync(join(root, 'packages/games', name, 'tutorial.json'), 'utf8')) as Tutorial;

const panel = (page: Page) => page.getByTestId('lesson');
const onStep = (page: Page, n: number) => page.locator(`[data-testid=lesson][data-step="${n}"]`).waitFor();
const focused = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? '');
/** The thing on the board that has the keyboard, if the board has it at all. */
const held = async (page: Page) => ((await focused(page)) === 'game-holder' ? page.frameLocator('iframe[data-testid=game-frame]').locator('body').evaluate(() => document.activeElement?.getAttribute('data-item') ?? null) : null);

const onBoard = (page: Page) => page.frameLocator('iframe[data-testid=game-frame]').locator('[data-item]').evaluateAll((els) => els.map((el) => el.getAttribute('data-item')!));

async function tabTo(page: Page, id: string) {
  const order = await onBoard(page);
  const [from, to] = [order.indexOf((await held(page)) ?? ''), order.indexOf(id)];
  assert.ok(from >= 0 && to >= 0, `the keyboard can't get to ${id}`);
  for (let i = 0; i < Math.abs(to - from); i++) await page.keyboard.press(to > from ? 'Tab' : 'Shift+Tab');
  assert.equal(await held(page), id);
}

async function learn(page: Page, stack: Stack, name: string, linkToken: string, eachStep: (n: number) => Promise<void> = async () => {}) {
  const { steps } = lessonOf(name);
  await page.goto(`${stack.shellUrl}/g/${linkToken}/learn`);
  await page.waitForURL(new RegExp(`/t/local-learn-${name}$`));
  await page.locator('[data-testid=game-holder]:not([data-loading])').waitFor();
  for (const [i, step] of steps.entries()) {
    await onStep(page, i + 1);
    assert.equal(await page.getByTestId('lesson-text').textContent(), step.text);
    await eachStep(i + 1);
    await page.waitForFunction((want) => document.activeElement?.getAttribute('data-testid') === want, i === steps.length - 1 ? 'lesson-play' : step.moves ? 'lesson-show' : 'lesson-next');
    if (i === steps.length - 1) return;
    await page.keyboard.press('Enter');
    if (!step.moves) continue;
    await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'game-holder');
    // `Show me` has put the keyboard on something the step names.
    for (let k = 0; !(step.show ?? step.point!).includes((await held(page)) ?? ''); k++) await (assert.ok(k < 100, `step ${i + 1}: the keyboard went nowhere`), page.waitForTimeout(50));
    // Where several moves count, a card or tile that an earlier step used is gone. What a piece becomes is asked once it is there.
    const here = await onBoard(page);
    const presses = step.moves.map((m) => PRESSES[name](m as Json as Move, step.point!)).find((ids) => ids.every((id) => id.startsWith('choice:') || here.includes(id)))!;
    for (const id of presses) {
      await page.frameLocator('iframe[data-testid=game-frame]').locator(`[data-item="${id}"]`).waitFor({ state: 'attached' });
      await tabTo(page, id);
      await page.keyboard.press('Enter');
    }
    await page.frameLocator('iframe[data-testid=game-frame]').locator(`[data-item="${presses.at(-1)}"][aria-pressed=true]`).waitFor();
    await page.locator('[data-testid=confirm-move]:not([disabled])').first().waitFor();
    await page.keyboard.press('Enter');
  }
}

if (part('keyboard')) for (const name of Object.keys(PRESSES))
  test(`the ${name} lesson is finished by keyboard alone`, async () => {
    await withStack(async (stack) => {
      const { linkToken } = await push(stack, `${root}/packages/games/${name}`);
      const b = await browser();
      try {
        const page = await (await b.newContext({ reducedMotion: 'reduce' })).newPage();
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await learn(page, stack, name, linkToken, async (n) => {
          // Nothing it points at is missing from the board.
          const point = lessonOf(name).steps[n - 1].point ?? [];
          if (point.length) await page.frameLocator('iframe[data-testid=game-frame]').locator('[data-point]').first().waitFor({ state: 'attached' });
        });
        assert.equal(await page.getByTestId('lesson-play').getAttribute('href'), `/g/${linkToken}?local`, 'it ends by offering a real game');
        assert.equal(await page.getByTestId('post-game-summary').count(), 0);
        await page.goto(`${stack.shellUrl}/queue`);
        await page.getByRole('heading').first().waitFor();
        assert.equal(await page.locator('[data-table-id^="local-learn"]').count(), 0, "a lesson is not one of the player's tables");
        assert.deepEqual(errors, []);
      } finally {
        await b.close();
      }
    });
  });

if (part('progress')) test('a lesson keeps its place, refuses other moves with a reason, and can be skipped or started again', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const b = await browser();
    try {
      const ctx = await b.newContext({ reducedMotion: 'reduce' });
      const page = await ctx.newPage();
      await page.goto(`${stack.shellUrl}/g/${linkToken}/learn`);
      await onStep(page, 1);
      assert.equal(await page.getByTestId('lesson-skip').getAttribute('href'), `/g/${linkToken}?local`);
      await page.getByTestId('lesson-next').click();
      await onStep(page, 2);

      const course = page.url();
      await page.goto(`${stack.shellUrl}/g/${linkToken}?local`);
      await page.getByTestId('try-link').click();
      await onStep(page, 2);
      assert.notEqual(page.url(), course);
      await page.getByRole('progressbar', { name: 'Step 1 of 2' }).waitFor();
      const board = page.frameLocator('iframe[data-testid=game-frame]');
      const cell = (at: string) => board.locator(`[data-item="cell:${at}"]`);
      const selectCell = async (at: string) => {
        await cell(at).press('Enter');
        // Enter confirms only after the board has received the selection back from the shell.
        await board.locator(`[data-item="cell:${at}"][aria-pressed=true]`).waitFor();
        await page.locator('[data-testid=confirm-move]:enabled').waitFor();
      };
      await selectCell('3,3');
      await cell('3,3').press('Enter');
      await page.getByTestId('lesson-play').waitFor();
      await page.getByRole('progressbar', { name: 'Step 2 of 2' }).waitFor();
      await page.getByRole('link', { name: 'Full lesson' }).click();
      await onStep(page, 2);
      assert.equal(page.url(), course);

      // Legal, but not what is being taught; then not legal at all.
      await selectCell('0,0');
      await cell('0,0').press('Enter');
      await page.getByTestId('message').waitFor();
      assert.equal(await panel(page).getAttribute('data-step'), '2');
      await page.getByTestId('lesson-show').click();
      await selectCell('3,3');
      // The answer to a move comes with it: a lesson has no pause before the other player's move, as a table with bots has.
      await page.evaluate(() => {
        const view = document.querySelector('[data-testid=seat-view]')!;
        const seqs: number[] = ((window as any).__seqs = [Number(view.getAttribute('data-seq'))]);
        new MutationObserver(() => {
          const seq = Number(view.getAttribute('data-seq'));
          if (seq > seqs.at(-1)!) seqs.push(seq);
        }).observe(view, { attributes: true, attributeFilter: ['data-seq'] });
      });
      await cell('3,3').press('Enter');
      await onStep(page, 3);
      await page.waitForFunction(() => (window as any).__seqs.at(-1) >= 3);
      assert.deepEqual(await page.evaluate(() => (window as any).__seqs), [1, 3]);
      await cell('3,3').press('Enter');
      await page.getByTestId('message').getByText('That cell is already taken. Stones never move.').waitFor();

      // The link opens it where it was, with the host gone.
      await waitKept(page);
      await ctx.route((url) => url.origin === new URL(stack.sandboxUrl).origin || url.pathname.startsWith('/api/'), (route) => route.abort('internetdisconnected'));
      const resume = async () => {
        await page.goto(`${stack.shellUrl}/g/${linkToken}/learn`);
        await onStep(page, 3);
        await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'lesson-show');
        await page.keyboard.press('Enter');
        await page.locator('[data-testid=game-holder]:not([data-loading])').waitFor();
        await page.frameLocator('iframe[data-testid=game-frame]').locator('[data-item="cell:5,2"]:focus').waitFor({ timeout: 5000 });
        assert.equal(await held(page), 'cell:5,2');
      };
      await resume();

      // The player can press Enter before the first board. In another renderer, the board can receive focus later still.
      await page.addInitScript(() => {
        if (window !== top) return;
        const order: string[] = [];
        Object.assign(window, { order });
        const focus = HTMLIFrameElement.prototype.focus;
        HTMLIFrameElement.prototype.focus = function () {
          if (this.dataset.testid !== 'game-frame') return focus.call(this);
          requestAnimationFrame(() => {
            order.push('board');
            focus.call(this);
          });
        };
        const post = MessagePort.prototype.postMessage;
        const released = new Promise<void>((done) => addEventListener('keyup', () => done(), { once: true }));
        MessagePort.prototype.postMessage = function (this: MessagePort, m: { t?: string; focus?: boolean }, ...rest: never[]) {
          if (m?.t === 'frame') {
            order.push('frame');
            void released.then(() => post.call(this, m, ...rest));
          } else {
            if (m?.t === 'point' && m.focus) order.push('item');
            post.call(this, m, ...rest);
          }
        } as typeof post;
      });
      await resume();
      assert.deepEqual(await page.evaluate(() => (window as any).order), ['frame', 'board', 'item']);
    } finally {
      await b.close();
    }
  });
});

if (part('progress')) test("a game's page offers its lesson, and a game without one says so", async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hex`);
    const cwd = mkdtempSync(join(tmpdir(), 'bgc-lesson-'));
    const b = await browser();
    try {
      cpSync(join(root, 'packages/games/hex'), join(cwd, 'hex'), { recursive: true, filter: (from) => !/node_modules|tutorial\.json$/.test(from) });
      symlinkSync(join(root, 'node_modules'), join(cwd, 'node_modules'));
      const manifest = join(cwd, 'hex/bgc.json');
      writeFileSync(manifest, JSON.stringify({ ...JSON.parse(readFileSync(manifest, 'utf8')), id: 'untaught' }));
      const bare = await push(stack, join(cwd, 'hex'));

      const page = await b.newPage();
      // Whether there is a lesson is known last. Its link must not push the choices out from under a finger.
      let answer = () => {};
      const held = new Promise<void>((done) => (answer = done));
      await page.route('**/local.json', async (route) => (await held, route.continue()));
      await page.goto(`${stack.shellUrl}/g/${linkToken}?local`);
      const bots = page.getByTestId('mode-bots');
      const before = await bots.boundingBox();
      assert.equal(await page.getByTestId('learn-link').count(), 0);
      answer();
      assert.equal(await page.getByTestId('learn-link').getAttribute('href'), `/g/${linkToken}/learn`);
      assert.equal(await page.getByTestId('try-link').getAttribute('href'), `/g/${linkToken}/learn?turn=1`);
      assert.deepEqual(await bots.boundingBox(), before);
      await page.goto(`${stack.shellUrl}/g/${bare.linkToken}/learn`);
      await page.getByTestId('learn').getByText('has no lesson yet').waitFor();
    } finally {
      await b.close();
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});
