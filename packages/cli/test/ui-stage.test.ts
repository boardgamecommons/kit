// A bgc init game's UI is ADR 0005's stack, not a plain page: on the Reference host it draws a PixiJS stage with
// card art uploaded from assets/ inside the sandboxed frame, falls back to the Compatibility renderer without
// WebGL, and its accessibility mirror passes axe with 44 px targets. So do the Reference games. All of them import
// the shared table UI from @boardgamecommons/presentation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browser, cli, createTable, GAMES, push, root, withStack } from '../../../checks/lib.ts';
import { bundleGame } from '../src/bundle.ts';

const axeSource = readFileSync(join(root, 'node_modules/axe-core/axe.min.js'), 'utf8');
const STARTERS = ['cards', 'grid', 'bluff'];

/** Seats one player at a new table and returns the game frame once it shows its stage. */
async function seat(b: any, stack: any, linkToken: string, seats: number, bypassCSP = false) {
  const ctx = await b.newContext({ viewport: { width: 1024, height: 900 }, bypassCSP });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('console', (m: any) => m.type() === 'error' && errors.push(`${m.text()} (${m.location()?.url || 'no url'})`));
  page.on('pageerror', (e: Error) => errors.push(String(e)));
  page.on('response', (r: any) => r.status() >= 400 && errors.push(`${r.status()} ${r.url()}`));
  const { joinUrl } = await createTable(stack, linkToken, seats, Array.from({ length: seats - 1 }, (_, i) => i + 1));
  await page.goto(joinUrl);
  await page.locator('input[name=nickname]').fill('stage');
  await page.locator('[data-testid=join]').click();
  await page.locator('[data-testid=seat-view][data-your-turn=true]').waitFor();
  const frame = page.frames().find((f: any) => f !== page.mainFrame())!;
  await frame.locator('.stage').waitFor();
  return { ctx, page, frame, errors };
}

test('a bgc init game draws PixiJS with assets/ textures, falls back to Compatibility, and its mirror passes axe', { timeout: 300_000 }, async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'bgc-ui-'));
  try {
    assert.equal((await cli(['init', 'stage-game'], { cwd })).code, 0);
    // Stands in for the Designer's `npm install`: the workspace already holds the stack the template names.
    symlinkSync(join(root, 'node_modules'), join(cwd, 'stage-game/node_modules'), 'junction');
    await withStack(async (stack) => {
      const { linkToken } = await push(stack, join(cwd, 'stage-game'));

      // Headless browsers draw WebGL in software (SwiftShader), which Adaptive Quality sends to Compatibility.
      const soft = await browser();
      try {
        // bypassCSP lets axe into the frame; everything after runs under the real frame CSP.
        const audited = await seat(soft, stack, linkToken, 3, true);
        assert.equal(await audited.frame.locator('.stage').getAttribute('data-renderer'), 'compat', 'software WebGL starts on Compatibility');
        assert.ok((await audited.frame.locator('[data-move-index]').count()) > 0, 'the mirror offers the legal moves');
        // The frame's status line now rides in the shell's banner, over the hud bridge.
        await audited.page.locator('[data-testid=seated] .banner-text').filter({ hasNotText: /^(Connecting|Your turn$|Waiting for)/ }).waitFor();
        await audited.frame.evaluate(axeSource);
        const axe = await audited.frame.evaluate(async () => (window as any).axe.run(document, { resultTypes: ['violations'] }));
        assert.deepEqual(axe.violations.filter((v: any) => v.impact === 'critical' || v.impact === 'serious').map((v: any) => v.id), [], 'axe on the Compatibility table');
        // High Contrast from shell Settings switches the tokens live and still passes axe.
        await audited.page.locator('.settings summary').click();
        await audited.page.getByLabel('Contrast').selectOption('more');
        await audited.page.keyboard.press('Escape');
        await audited.frame.waitForFunction(() => document.documentElement.dataset.contrast === 'more', null, { timeout: 5000 });
        assert.equal(await audited.frame.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bgc-ink').trim()), '#000000', 'High Contrast ink');
        const hc = await audited.frame.evaluate(async () => (window as any).axe.run(document, { resultTypes: ['violations'] }));
        assert.deepEqual(hc.violations.filter((v: any) => v.impact === 'critical' || v.impact === 'serious').map((v: any) => v.id), [], 'axe on the High Contrast table');
        await audited.ctx.close();

        const { page, frame, errors } = await seat(soft, stack, linkToken, 3);

        // PixiJS takes a while to start, and longer on a phone. The painting must stay up until its canvas is there.
        await frame.evaluate(() => {
          const w = window as any;
          w.blanks = 0;
          const look = () => {
            if (!document.querySelector('.stage-paint, .stage-canvas canvas')) w.blanks++;
          };
          new MutationObserver(look).observe(document.querySelector('.stage')!, { childList: true, subtree: true });
        });
        // The shell's Display tool opens the Graphics dialog inside the frame: Ultra brings up the PixiJS stage.
        await page.getByRole('button', { name: 'Display' }).click();
        await frame.getByRole('radio', { name: 'Ultra' }).click();
        await frame.locator('.stage[data-renderer=pixi] .stage-canvas canvas').waitFor();
        await frame.locator('.stage-paint').waitFor({ state: 'detached' });
        assert.equal(await frame.evaluate(() => (window as any).blanks), 0, 'the table went blank while PixiJS started');
        // The stage counts textures only after a frame rendered with them, so a refused (tainted) upload never counts.
        await frame.waitForFunction(() => Number(document.querySelector('.stage-canvas')?.getAttribute('data-textures')) > 0, null, { timeout: 20_000 });
        // Let any remaining initial card images finish decoding before measuring the idle window.
        await frame.waitForFunction(
          () => Number(document.querySelector('.stage-canvas')?.getAttribute('data-textures')) >= document.querySelectorAll('[data-move-index]').length,
          null,
          { timeout: 20_000 },
        );
        const idleMutations = await frame.evaluate(
          () =>
            new Promise<number>((resolve) => {
              const el = document.querySelector('.stage-canvas')!;
              let mutations = 0;
              const observer = new MutationObserver((records) => {
                mutations += records.length;
              });
              observer.observe(el, { attributes: true, attributeFilter: ['data-textures'] });
              setTimeout(() => {
                observer.disconnect();
                resolve(mutations);
              }, 1000);
            }),
        );
        assert.equal(idleMutations, 0, 'idle stage does not mutate data-textures');
        const box = await frame.locator('[data-move-index]').first().boundingBox();
        assert.ok(box && box.width >= 44 && box.height >= 44, 'mirror targets are at least 44 px');
        await frame.locator('[data-move-index]').first().click();
        await page.locator('[data-testid=confirm-move]:enabled').waitFor();
        assert.equal(await frame.locator('[data-move-index]').first().getAttribute('aria-pressed'), 'true', 'the chosen card shows as selected');
        // A played card plays the bundled tap sound: Howler decodes its data: URI with Web Audio, with no XHR and no
        // media element, both of which the frame CSP refuses (they would log errors below).
        await page.locator('[data-testid=confirm-move]').click();
        await frame.waitForFunction(() => (window as any).Howler?._howls?.[0]?.state() === 'loaded', null, { timeout: 10_000 });
        assert.deepEqual(errors, [], 'no errors in the frame or the shell');
      } finally {
        await soft.close();
      }

      const none = await browser(['--disable-webgl', '--disable-3d-apis']);
      try {
        const { page, frame } = await seat(none, stack, linkToken, 2);
        assert.equal(await frame.locator('.stage').getAttribute('data-renderer'), 'compat', 'no WebGL draws the Compatibility renderer');
        assert.equal(await frame.locator('.stage-canvas').count(), 0, 'no GPU stage');
        assert.equal(await frame.locator('.stage-paint').count(), 1, 'the painting is on a 2D canvas');
        // A keyboard player never has to Tab past the rest of the board to confirm.
        await frame.locator('[data-move-index]').first().focus();
        await page.keyboard.press('Enter');
        // The shell's Confirm wakes a message before the board shows the choice, and only a card shown as chosen confirms.
        await frame.locator('[data-move-index][aria-pressed=true]').first().waitFor();
        await page.keyboard.press('Enter');
        const id = new URL(page.url()).pathname.split('/')[2];
        const moves = async () => ((await (await fetch(`${stack.shellUrl}/api/v1/tables/${id}/log`)).json()) as { log: { seat: string }[] }).log.filter((m) => m.seat === 's0').length;
        for (let i = 0; i < 50 && (await moves()) === 0; i++) await page.waitForTimeout(100);
        assert.equal(await moves(), 1, 'Enter on the chosen card confirms it, once');
        // PixiJS is lazy: a Compatibility device never downloads the chunks that hold it.
        const { files } = await bundleGame(join(cwd, 'stage-game'));
        const pixi = Object.keys(files).filter((f) => f.endsWith('.js') && /WebGLRenderer|PixiJS/.test(new TextDecoder().decode(files[f])));
        assert.ok(pixi.length > 0 && !pixi.includes('ui/main.js'), 'PixiJS is bundled in chunks of its own');
        const fetched: string[] = await frame.evaluate(() => performance.getEntriesByType('resource').map((e) => new URL(e.name).pathname));
        assert.deepEqual(pixi.filter((f) => fetched.some((u) => u.endsWith(`/${f}`))), [], 'no PixiJS chunk fetched on Compatibility');
      } finally {
        await none.close();
      }
    });
  } finally {
    rmSync(cwd, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('each Reference game draws PixiJS on request and Compatibility without WebGL, with no errors', { timeout: 300_000 }, async () => {
  await withStack(async (stack) => {
    for (const game of GAMES) {
      const { linkToken } = await push(stack, join(root, 'packages/games', game));
      const seats = game === 'hearts' ? 4 : 2;
      const soft = await browser();
      try {
        const { page, frame, errors } = await seat(soft, stack, linkToken, seats);
        assert.equal(await frame.locator('.stage').getAttribute('data-renderer'), 'compat', `${game}: software WebGL starts on Compatibility`);
        await page.getByRole('button', { name: 'Display' }).click();
        await frame.getByRole('radio', { name: 'Ultra' }).click();
        await frame.locator('.stage[data-renderer=pixi] .stage-canvas canvas').waitFor();
        // data-textures is written after a rendered frame, so it proves the stage drew without throwing.
        await frame.waitForFunction(() => document.querySelector('.stage-canvas')?.hasAttribute('data-textures'), null, { timeout: 20_000 });
        assert.ok((await frame.locator('[data-move-index]').count()) > 0, `${game}: the mirror offers the legal moves`);
        assert.deepEqual(errors, [], `${game}: no errors`);
      } finally {
        await soft.close();
      }
      const none = await browser(['--disable-webgl', '--disable-3d-apis']);
      try {
        const { frame } = await seat(none, stack, linkToken, seats);
        assert.equal(await frame.locator('.stage').getAttribute('data-renderer'), 'compat', `${game}: no WebGL draws Compatibility`);
      } finally {
        await none.close();
      }
    }
  });
});

test('the grid and bluff starters draw on both renderers, pass axe in High Contrast too, and play a move made in steps', { timeout: 300_000 }, async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'bgc-starters-'));
  try {
    for (const template of ['grid', 'bluff']) {
      assert.equal((await cli(['init', template, '--template', template], { cwd })).code, 0);
      symlinkSync(join(root, 'node_modules'), join(cwd, template, 'node_modules'), 'junction');
    }
    await withStack(async (stack) => {
      const soft = await browser();
      try {
        // What a player taps, in order: a piece, then where it goes.
        let bluff = '';
        for (const [template, piece, target] of [['grid', '[data-lamp]', '[data-cell][data-legal=true]'], ['bluff', '[aria-label^="Card"]', '[data-wreck][data-legal=true]']]) {
          const { linkToken } = await push(stack, join(cwd, template));
          if (template === 'bluff') bluff = linkToken;
          const { ctx, page, frame, errors } = await seat(soft, stack, linkToken, 2, true);
          assert.equal(await frame.locator('.stage').getAttribute('data-renderer'), 'compat', `${template}: software WebGL starts on Compatibility`);
          await frame.evaluate(axeSource);
          for (const contrast of ['standard', 'more']) {
            await frame.evaluate((c: string) => ((document.documentElement.dataset.contrast = c), window.dispatchEvent(new Event('bgc:settings'))), contrast);
            const axe = await frame.evaluate(async () => (window as any).axe.run(document, { resultTypes: ['violations'] }));
            assert.deepEqual(axe.violations.filter((v: any) => v.impact === 'critical' || v.impact === 'serious').map((v: any) => v.id), [], `${template}: axe, contrast ${contrast}`);
          }
          await page.getByRole('button', { name: 'Display' }).click();
          await frame.getByRole('radio', { name: 'Ultra' }).click();
          await frame.locator('.stage[data-renderer=pixi] .stage-canvas canvas').waitFor();
          assert.equal(await frame.locator('[data-legal=true]').count(), 0, `${template}: nothing is a whole move yet`);
          // By keyboard, so the steps never depend on a pointer.
          await frame.locator(piece).first().press('Enter');
          await frame.locator(target).first().press('Enter');
          await page.locator('[data-testid=confirm-move]:enabled').click();
          await page.locator('[data-testid=confirm-move]:disabled').waitFor();
          assert.deepEqual(errors, [], `${template}: no errors`);
          await ctx.close();
        }

        // Everyone chooses at once: a rival's move takes neither the card in your hand nor the bid you have yet to confirm.
        const { joinUrl } = await createTable(stack, bluff, 3, []);
        const [ada, ben, cat] = await Promise.all(
          ['Ada', 'Ben', 'Cat'].map(async (name) => {
            const page = await (await soft.newContext({ viewport: { width: 1024, height: 900 } })).newPage();
            await page.goto(joinUrl);
            await page.locator('input[name=nickname]').fill(name);
            await page.locator('[data-testid=join]').click();
            await page.locator('[data-testid=seat-view][data-your-turn=true]').waitFor();
            const frame = page.frames().find((f: any) => f !== page.mainFrame())!;
            await frame.locator('.stage').waitFor();
            const confirm = page.locator('[data-testid=confirm-move]:enabled');
            const pick = async (selector: string) => frame.locator(selector).first().press('Enter');
            return { frame, confirm, pick, bid: async () => (await pick('[aria-label^="Card"]'), await pick('[data-wreck][data-legal=true]'), await confirm.click()) };
          }),
        );
        assert.match((await ada.frame.locator('#board-facts').textContent()) ?? '', /Wreck 1, a galleon, \d coin/, 'the wrecks can be heard before a card is chosen');
        const ready = (n: number) => ada.frame.waitForFunction((n: number) => [...document.querySelectorAll('#board-facts')].some((e) => (e.textContent!.match(/, ready/g) ?? []).length === n), n);
        await ada.pick('[aria-label^="Card"]');
        await ben.bid();
        await ready(1);
        await ada.pick('[data-wreck][data-legal=true]');
        await ada.confirm.waitFor();
        await cat.bid();
        await ready(2);
        await ada.confirm.click();
        await ada.frame.locator('[aria-label*=" sent "], #board-facts').filter({ hasText: / sent / }).first().waitFor({ state: 'attached' });
      } finally {
        await soft.close();
      }
    });
  } finally {
    rmSync(cwd, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('each starter imports the shared table UI from @boardgamecommons/presentation and carries no copy of it', () => {
  // Ticket 60: a new game gets the package, at the Kit's version. A Designer who forks a file copies it in by hand.
  for (const template of STARTERS) {
    const ui = join(root, 'packages/cli/templates', template, 'ui');
    assert.deepEqual(readdirSync(ui).sort(), ['art.ts', 'index.html', 'main.ts', 'model.ts', 'style.css'], `${template}: a starter is one model and one painting; shared code goes in packages/presentation`);
    assert.match(readFileSync(join(ui, 'main.ts'), 'utf8'), /from '@boardgamecommons\/presentation'/);
    assert.match(readFileSync(join(ui, 'index.html'), 'utf8'), /href="\.\/main\.css"/, 'index.html links the shared styles esbuild emits as main.css');
  }
});
