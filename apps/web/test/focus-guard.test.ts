// Unit and browser E2E tests for aria-disabled boundary controls, inert focus restoration,
// and polite status announcements across LessonStudio, LessonPanel, and ReplayBar.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import esbuild from 'esbuild';
import { ariaDisabledButton, politeStatusProps } from '../src/focus-guard.ts';
import { browser, confirmMove, createTable, openDrawer, push, root, waitSeq, waitYourTurn, withStack } from '../../../checks/lib.ts';

test('ariaDisabledButton guards click and Enter/Space activation when disabled', () => {
  let clicks = 0;
  const enabled = ariaDisabledButton(false, () => { clicks += 1; });
  assert.equal(enabled['aria-disabled'], undefined);
  assert.equal(enabled.onKeyDown, undefined);

  let prevented = false;
  let stopped = false;
  const makeEvent = (key = '') => ({
    key,
    preventDefault() { prevented = true; },
    stopPropagation() { stopped = true; },
  }) as never;

  enabled.onClick(makeEvent());
  assert.equal(clicks, 1);
  assert.equal(prevented, false);

  const disabled = ariaDisabledButton(true, () => { clicks += 1; });
  assert.equal(disabled['aria-disabled'], 'true');
  disabled.onClick(makeEvent());
  assert.equal(clicks, 1);
  assert.equal(prevented, true);
  assert.equal(stopped, true);

  for (const key of ['Enter', ' ']) {
    prevented = false;
    stopped = false;
    disabled.onKeyDown?.(makeEvent(key));
    assert.equal(prevented, true, `${key} should call preventDefault`);
    assert.equal(stopped, true, `${key} should call stopPropagation`);
  }

  prevented = false;
  stopped = false;
  disabled.onKeyDown?.(makeEvent('Tab'));
  assert.equal(prevented, false, 'Tab should not be blocked');
  assert.equal(stopped, false);
});

test('politeStatusProps exposes persistent polite status attributes', () => {
  assert.deepEqual(politeStatusProps(), {
    role: 'status',
    'aria-live': 'polite',
    'aria-atomic': 'true',
  });
});

test('ReplayBar keeps focus on boundary transport buttons and restores focus after failed Try from here', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/hearts`);
    const { tableId, joinUrl } = await createTable(stack, linkToken, 4, [0, 1, 2, 3]);
    const logRes = await fetch(`${stack.apiUrl}/api/v1/tables/${tableId}/log`);
    const { log } = (await logRes.json()) as { log: { seq: number }[] };
    assert.ok(log.length > 5, 'expected multiple moves in Hearts match');

    const b = await browser();
    try {
      const ctx = await b.newContext({ viewport: { width: 1280, height: 860 }, reducedMotion: 'reduce' });
      const page = await ctx.newPage();
      await page.goto(`${joinUrl}?watch=1`);
      await page.locator('[data-testid=seat-view]').waitFor();
      await page.locator('iframe[data-testid=game-frame]').waitFor();
      await page.locator('[data-testid=summary-close]').click();
      await page.locator('[data-testid=post-game-summary]').waitFor({ state: 'detached' });
      await openDrawer(page);
      await page.locator('[data-testid=watch-replay]').click();
      await page.locator('[data-testid=replay-bar]').waitFor({ state: 'visible', timeout: 15_000 });

      // At move 0, First move and Step back use aria-disabled="true" (not native disabled).
      for (const id of ['replay-first', 'replay-prev']) {
        const state = await page.getByTestId(id).evaluate((el) => ({
          ariaDisabled: el.getAttribute('aria-disabled'),
          nativeDisabled: (el as HTMLButtonElement).disabled,
        }));
        assert.equal(state.ariaDisabled, 'true', `${id} should have aria-disabled="true" at move 0`);
        assert.equal(state.nativeDisabled, false, `${id} should not use native disabled`);
      }

      // Step to move 1, then step back to move 0 via keyboard on Step back: focus stays on replay-prev.
      await page.getByTestId('replay-next').click();
      await page.waitForFunction((n) => document.querySelector('[data-testid=replay-counter]')?.textContent === `Move 1 of ${n}`, log.length);

      await page.getByTestId('replay-first').focus();
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'replay-prev');
      await page.keyboard.press('Enter');
      await page.waitForFunction((n) => document.querySelector('[data-testid=replay-counter]')?.textContent === `Move 0 of ${n}`, log.length);

      const prevBoundary = await page.evaluate(() => {
        const el = document.activeElement as HTMLButtonElement | null;
        const style = el ? getComputedStyle(el) : null;
        return {
          testId: el?.getAttribute('data-testid'),
          ariaDisabled: el?.getAttribute('aria-disabled'),
          nativeDisabled: el?.disabled,
          focusVisible: el?.matches(':focus-visible') ?? false,
          borderStyle: style?.borderTopStyle,
          cursor: style?.cursor,
          opacity: style?.opacity,
          outlineStyle: style?.outlineStyle,
          outlineWidth: style?.outlineWidth,
        };
      });
      assert.equal(prevBoundary.testId, 'replay-prev', 'focus must stay on Step back at move 0');
      assert.equal(prevBoundary.ariaDisabled, 'true');
      assert.equal(prevBoundary.nativeDisabled, false);
      assert.equal(prevBoundary.focusVisible, true, 'Step back must show :focus-visible ring');
      assert.equal(prevBoundary.borderStyle, 'dashed');
      assert.equal(prevBoundary.cursor, 'not-allowed');
      assert.equal(prevBoundary.opacity, '1');
      assert.equal(prevBoundary.outlineStyle, 'solid');
      assert.equal(prevBoundary.outlineWidth, '3px');

      if (process.env.CAPTURE_FOCUS_SHOTS) {
        await page.screenshot({ path: '/tmp/replay-bar-boundary-focus.png', fullPage: false });
      }

      // Repeat Enter and forced click on aria-disabled Step back are blocked.
      await page.keyboard.press('Enter');
      await page.getByTestId('replay-prev').click({ force: true });
      assert.equal(await page.getByTestId('replay-counter').textContent(), `Move 0 of ${log.length}`);

      // Step to the final move via keyboard on Step forward: focus stays on replay-next.
      await page.getByTestId('replay-scrubber').fill(String(log.length - 1));
      await page.waitForFunction((n) => document.querySelector('[data-testid=replay-counter]')?.textContent === `Move ${n - 1} of ${n}`, log.length);
      await page.locator('[data-testid=replay-counter]:not([data-seeking])').waitFor();
      await page.getByTestId('replay-play').focus();
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'replay-next');
      await page.keyboard.press('Enter');
      await page.waitForFunction((n) => document.querySelector('[data-testid=replay-counter]')?.textContent === `Move ${n} of ${n}`, log.length);
      const nextBoundary = await page.evaluate(() => ({
        testId: document.activeElement?.getAttribute('data-testid'),
        ariaDisabled: document.activeElement?.getAttribute('aria-disabled'),
        nativeDisabled: (document.activeElement as HTMLButtonElement | null)?.disabled,
      }));
      assert.equal(nextBoundary.testId, 'replay-next', 'focus must stay on Step forward at final move');
      assert.equal(nextBoundary.ariaDisabled, 'true');
      assert.equal(nextBoundary.nativeDisabled, false);

      // Step back to move 1 and trigger a failed Try from here branch: focus restores to Try from here once inert clears.
      await page.getByTestId('replay-scrubber').fill('1');
      await page.waitForFunction((n) => document.querySelector('[data-testid=replay-counter]')?.textContent === `Move 1 of ${n}`, log.length);
      await page.locator('[data-testid=replay-counter]:not([data-seeking])').waitFor();
      await page.route(`**/api/v1/tables/${tableId}/replay`, async (route) => {
        await new Promise((done) => setTimeout(done, 150));
        await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'branch failed' }) });
      });
      await page.getByTestId('replay-scrubber').focus();
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'replay-branch');
      await page.keyboard.press('Enter');
      await page.getByTestId('replay-status').waitFor({ state: 'visible' });
      await page.waitForFunction(() => !(document.querySelector('[data-testid=replay-bar]') as HTMLElement | null)?.inert);
      const restored = await page.evaluate(() => ({
        testId: document.activeElement?.getAttribute('data-testid'),
        ariaDisabled: document.activeElement?.getAttribute('aria-disabled'),
        nativeDisabled: (document.activeElement as HTMLButtonElement | null)?.disabled,
        inert: (document.querySelector('[data-testid=replay-bar]') as HTMLElement | null)?.inert,
      }));
      assert.equal(restored.inert, false);
      assert.equal(restored.testId, 'replay-branch', 'focus must restore to Try from here after failed branching');
      assert.equal(restored.ariaDisabled, 'true', 'Try from here stays focusable with aria-disabled while replayStatus is shown');
      assert.equal(restored.nativeDisabled, false);

      if (process.env.CAPTURE_FOCUS_SHOTS) {
        await page.screenshot({ path: '/tmp/replay-bar-branch-error-focus.png', fullPage: false });
      }

      await ctx.close();
    } finally {
      await b.close();
    }
  });
});

test('LessonStudio keeps focus on Previous/Next at turn boundaries and exposes polite live turn status', async () => {
  await withStack(async (stack) => {
    const { linkToken } = await push(stack, `${root}/packages/games/chess`);
    const b = await browser();
    try {
      const ctx = await b.newContext({ viewport: { width: 1280, height: 860 }, reducedMotion: 'reduce' });
      const page = await ctx.newPage();
      await page.goto(`${stack.shellUrl}/g/${linkToken}/learn`);
      await page.getByTestId('lesson-show').waitFor();
      await page.getByTestId('lesson-try').click();
      await page.waitForURL(/\/t\/local-[a-f0-9]+$/);
      await waitYourTurn(page);

      // Play 2 moves in Chess (each triggers a bot reply), then resign so LessonStudio has >=2 turns.
      const board = page.frameLocator('iframe[data-testid=game-frame]');
      await board.locator('[data-square="d2"]').press('Enter');
      await board.locator('[data-square="d4"][aria-label*="move here"]').press('Enter');
      await confirmMove(page);
      await waitSeq(page, 2, Infinity);
      await waitYourTurn(page);
      await board.locator('[data-square="a2"]').press('Enter');
      await board.locator('[data-square="a3"][aria-label*="move here"]').press('Enter');
      await confirmMove(page);
      await waitSeq(page, 4, Infinity);
      await waitYourTurn(page);
      await board.locator('[data-item="tag:resign"]').press('Enter');
      await confirmMove(page);

      await page.getByTestId('summary-close').click();
      await page.getByTestId('watch-replay').click();
      await page.getByTestId('replay-bar').waitFor({ state: 'visible', timeout: 15_000 });
      await page.getByTestId('replay-last').click();
      await page.locator('[data-testid=replay-counter]:not([data-seeking])').waitFor();
      await page.getByTestId('make-lesson').click();

      const dialog = page.locator('dialog.lesson-studio');
      const status = dialog.locator('.lesson-steps [role="status"]');
      await status.waitFor({ state: 'visible' });
      assert.equal(await status.getAttribute('aria-live'), 'polite');
      assert.equal(await status.getAttribute('aria-atomic'), 'true');
      const initialTurn = await status.textContent();
      assert.match(initialTurn ?? '', /^Turn (\d+) of \1$/);

      const prevBtn = dialog.getByRole('button', { name: 'Previous' });
      const nextBtn = dialog.getByRole('button', { name: 'Next' });
      assert.equal(await nextBtn.getAttribute('aria-disabled'), 'true');
      assert.equal(await nextBtn.evaluate((el) => (el as HTMLButtonElement).disabled), false);

      // Step back via keyboard until Turn 1: focus stays on Previous with aria-disabled="true".
      await dialog.locator('.ballot-close').focus();
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Previous');
      while ((await status.textContent()) !== `Turn 1 of ${initialTurn!.split(' of ')[1]}`) {
        await page.keyboard.press('Enter');
      }
      const atFirst = await page.evaluate(() => {
        const el = document.activeElement as HTMLButtonElement | null;
        const style = el ? getComputedStyle(el) : null;
        return {
          text: el?.textContent,
          ariaDisabled: el?.getAttribute('aria-disabled'),
          nativeDisabled: el?.disabled,
          focusVisible: el?.matches(':focus-visible') ?? false,
          borderStyle: style?.borderTopStyle,
          outlineStyle: style?.outlineStyle,
          outlineWidth: style?.outlineWidth,
        };
      });
      assert.equal(atFirst.text, 'Previous', 'focus must stay on Previous at Turn 1');
      assert.equal(atFirst.ariaDisabled, 'true');
      assert.equal(atFirst.nativeDisabled, false);
      assert.equal(atFirst.focusVisible, true);
      assert.equal(atFirst.borderStyle, 'dashed');
      assert.equal(atFirst.outlineStyle, 'solid');
      assert.equal(atFirst.outlineWidth, '3px');

      if (process.env.CAPTURE_FOCUS_SHOTS) {
        await page.screenshot({ path: '/tmp/lesson-studio-boundary-focus.png', fullPage: false });
      }

      // Repeat Enter on Previous does not decrement below Turn 1.
      await page.keyboard.press('Enter');
      assert.equal(await status.textContent(), `Turn 1 of ${initialTurn!.split(' of ')[1]}`);

      // Tab to Next and step forward to final turn: focus stays on Next with aria-disabled="true".
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Next');
      while ((await status.textContent()) !== initialTurn) {
        await page.keyboard.press('Enter');
      }
      const atLast = await page.evaluate(() => ({
        text: document.activeElement?.textContent,
        ariaDisabled: document.activeElement?.getAttribute('aria-disabled'),
        nativeDisabled: (document.activeElement as HTMLButtonElement | null)?.disabled,
      }));
      assert.equal(atLast.text, 'Next', 'focus must stay on Next at final turn');
      assert.equal(atLast.ariaDisabled, 'true');
      assert.equal(atLast.nativeDisabled, false);

      await ctx.close();
    } finally {
      await b.close();
    }
  });
});

test('LessonPanel keeps focus on Show me without hint targets and focuses Start again on linkless completion', async () => {
  const harness = await esbuild.build({
    stdin: {
      contents: `
        import React, { useState } from 'react';
        import { createRoot } from 'react-dom/client';
        import { LessonPanel } from './apps/web/src/lesson.tsx';
        window.__pointCalls = 0;
        function App() {
          const [mode, setMode] = useState('no-hints');
          window.__setLessonMode = setMode;
          return React.createElement(LessonPanel, {
            tableId: mode,
            linkToken: undefined,
            gameTitle: 'Hex',
            onPoint: (_ids, focus) => { if (focus) window.__pointCalls += 1; },
            legal: [],
            suggest: undefined,
            clearMessage: () => {},
            inert: false,
          });
        }
        createRoot(document.getElementById('root')).render(React.createElement(App));
      `,
      resolveDir: root,
      loader: 'tsx',
    },
    bundle: true,
    format: 'iife',
    write: false,
    plugins: [{
      name: 'mock-lesson-room',
      setup(build) {
        build.onResolve({ filter: /\.\/local\/room\.ts$/ }, () => ({ path: 'mock-room', namespace: 'mock' }));
        build.onResolve({ filter: /\.\/local\/games\.ts$/ }, () => ({ path: 'mock-games', namespace: 'mock' }));
        build.onResolve({ filter: /\.\/own-page\.ts$/ }, () => ({ path: 'mock-own-page', namespace: 'mock' }));
        build.onLoad({ filter: /^mock-games$/, namespace: 'mock' }, () => ({
          contents: `export function goToTable() {}`,
          loader: 'js',
        }));
        build.onLoad({ filter: /^mock-room$/, namespace: 'mock' }, () => ({
          contents: `
            export async function lessonNow(id) {
              if (id === 'linkless-over') {
                return { started: 1, index: 1, steps: 2, over: true, step: { text: 'Lesson complete!' } };
              }
              return { started: 1, index: 0, steps: 2, over: false, step: { text: 'Play a move.', moves: [{ kind: 'place' }] } };
            }
            export function watchLesson() { return () => {}; }
            export async function lessonNext() { return false; }
            export async function openLesson() { return { error: 'none' }; }
            export async function replayExercise() { return 'local-1'; }
            export async function tryLesson() { return 'local-2'; }
            export async function tryTurn() { return 'local-3'; }
          `,
          loader: 'js',
        }));
        build.onLoad({ filter: /^mock-own-page$/, namespace: 'mock' }, () => ({
          contents: `export function useLessonHome() { return ''; }`,
          loader: 'js',
        }));
      },
    }],
  });

  const css = readFileSync(join(root, 'apps/web/src/app.css'), 'utf8');
  const b = await browser();
  try {
    const page = await b.newPage({ viewport: { width: 640, height: 480 }, reducedMotion: 'reduce' });
    await page.setContent(`<!doctype html><html><head><style>:root{--bgc-bg:#141816;--bgc-surface:#1c221f;--bgc-ink:#f2f5f3;--bgc-line:#3a4540;--bgc-focus:#f0c419;--bgc-btn-radius:8px;--bgc-target:44px;--bgc-btn-pad-x:14px;--bgc-btn-gap:8px;--bgc-btn-weight:600;--bgc-space-2:8px;--bgc-space-3:12px;--bgc-btn-disabled-bg:#242b28;--bgc-btn-disabled-border:#586660;--bgc-btn-disabled-fg:#9aa7a1;}${css}</style></head><body><div id="root"></div></body></html>`);
    await page.addScriptTag({ content: harness.outputFiles[0].text });

    // Play step without hint targets: Show me receives focus and stays focusable with aria-disabled="true".
    await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'lesson-show');
    const showState = await page.evaluate(() => {
      const el = document.activeElement as HTMLButtonElement | null;
      const style = el ? getComputedStyle(el) : null;
      return {
        testId: el?.getAttribute('data-testid'),
        ariaDisabled: el?.getAttribute('aria-disabled'),
        nativeDisabled: el?.disabled,
        borderStyle: style?.borderTopStyle,
        cursor: style?.cursor,
      };
    });
    assert.equal(showState.testId, 'lesson-show');
    assert.equal(showState.ariaDisabled, 'true');
    assert.equal(showState.nativeDisabled, false);
    assert.equal(showState.borderStyle, 'dashed');
    assert.equal(showState.cursor, 'not-allowed');

    // Pressing Enter or clicking aria-disabled Show me does not trigger onPoint.
    await page.keyboard.press('Enter');
    await page.getByTestId('lesson-show').click({ force: true });
    assert.equal(await page.evaluate(() => (window as any).__pointCalls), 0);

    // Linkless lesson completion: Start again receives ref={main} and takes focus.
    await page.evaluate(() => (window as any).__setLessonMode('linkless-over'));
    await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'lesson-again');
    const againState = await page.evaluate(() => ({
      testId: document.activeElement?.getAttribute('data-testid'),
      describedBy: document.activeElement?.getAttribute('aria-describedby'),
    }));
    assert.equal(againState.testId, 'lesson-again');
    assert.equal(againState.describedBy, 'lesson-text');
  } finally {
    await b.close();
  }
});
