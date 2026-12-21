// A bgc init game's UI is ADR 0005's stack, not a plain page: on the Reference host it draws a PixiJS stage with
// card art uploaded from assets/ inside the sandboxed frame, falls back to the Compatibility renderer without
// WebGL, and its accessibility mirror passes axe with 44 px targets. So do the Reference games. All of them import
// the shared table UI from @boardgamecommons/presentation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browser, cli, createTable, GAMES, push, root, withStack } from '../../../checks/lib.ts';
import { bundleGame } from '../src/bundle.ts';

const axeSource = readFileSync(join(root, 'node_modules/axe-core/axe.min.js'), 'utf8');
const ui = join(root, 'packages/cli/templates/cards/ui');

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
        // High Contrast from the Display menu switches the tokens live and still passes axe.
        await audited.frame.getByRole('button', { name: 'Display' }).click();
        await audited.frame.getByRole('menuitemcheckbox', { name: 'High contrast' }).click();
        await audited.page.keyboard.press('Escape');
        // The open menu is modal and hides the table from screen readers; axe must wait until it has gone.
        await audited.frame.locator('.menu').waitFor({ state: 'detached' });
        await audited.frame.waitForFunction(() => !document.querySelector('[aria-hidden=true] [data-move-index]'), null, { timeout: 5000 });
        assert.equal(await audited.frame.evaluate(() => document.documentElement.dataset.contrast), 'more');
        assert.equal(await audited.frame.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bgc-ink').trim()), '#000000', 'High Contrast ink');
        const hc = await audited.frame.evaluate(async () => (window as any).axe.run(document, { resultTypes: ['violations'] }));
        assert.deepEqual(hc.violations.filter((v: any) => v.impact === 'critical' || v.impact === 'serious').map((v: any) => v.id), [], 'axe on the High Contrast table');
        await audited.ctx.close();

        const { page, frame, errors } = await seat(soft, stack, linkToken, 3);

        // The player's Display menu (Base UI) overrides the tier: Ultra brings up the PixiJS stage.
        await frame.getByRole('button', { name: 'Display' }).click();
        await frame.getByRole('menuitemradio', { name: 'Ultra' }).click();
        await frame.locator('.stage[data-renderer=pixi] canvas').waitFor();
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
        const { frame } = await seat(none, stack, linkToken, 2);
        assert.equal(await frame.locator('.stage').getAttribute('data-renderer'), 'compat', 'no WebGL draws the Compatibility renderer');
        assert.equal(await frame.locator('canvas').count(), 0);
        assert.ok((await frame.locator('.stage-svg').count()) === 1);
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
        const { frame, errors } = await seat(soft, stack, linkToken, seats);
        assert.equal(await frame.locator('.stage').getAttribute('data-renderer'), 'compat', `${game}: software WebGL starts on Compatibility`);
        await frame.getByRole('button', { name: 'Display' }).click();
        await frame.getByRole('menuitemradio', { name: 'Ultra' }).click();
        await frame.locator('.stage[data-renderer=pixi] canvas').waitFor();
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

test('the template imports the shared table UI from @boardgamecommons/presentation and carries no copy of it', () => {
  // Ticket 60: a new game gets the package, at the Kit's version. A Designer who forks a file copies it in by hand.
  assert.ok(!existsSync(join(ui, 'lib')), 'packages/cli/templates/cards/ui/lib/ is back: change packages/presentation instead');
  assert.match(readFileSync(join(ui, 'main.ts'), 'utf8'), /from '@boardgamecommons\/presentation'/);
  assert.match(readFileSync(join(ui, 'index.html'), 'utf8'), /href="\.\/main\.css"/, 'index.html links the shared styles esbuild emits as main.css');
});
