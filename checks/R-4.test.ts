// R-4 (proxy): Tier 0 unlisted publishing: push creates a private link; up to 50 invited testers; unranked.
// Acceptance: a non-engineer publishes in under 2 minutes.
// Proxy: one scripted run from an empty folder (init from the card template with a CSV, then push) under 120 s;
// no non-engineer took part.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { api, browser, cli, createTable, jsonOut, push, root, withStack } from './lib.ts';

test('init plus push from an empty folder gives a private, unranked link in under 120 s, capped at 50 testers', async () => {
  await withStack(async (stack) => {
    const work = mkdtempSync(join(tmpdir(), 'bgc-r4-'));
    const started = Date.now();
    const init = await cli(['init', 'my-game', '--template', 'cards'], { cwd: work });
    assert.equal(init.code, 0, init.stderr);
    // Stands in for the Designer's `npm install` (K-1 runs a real one): push bundles ui/ with the presentation stack.
    symlinkSync(join(root, 'node_modules'), join(work, 'my-game/node_modules'), 'junction');
    const pushed = await cli(['push', 'my-game', '--registry', stack.apiUrl, '--json'], { cwd: work });
    assert.equal(pushed.code, 0, pushed.stderr);
    const { link, linkToken } = jsonOut(pushed);
    const page = await fetch(link);
    assert.equal(page.status, 200);
    const secs = (Date.now() - started) / 1000;
    console.log(`init + push took ${secs.toFixed(1)} s`);
    assert.ok(secs < 120);

    assert.ok(linkToken.length >= 16, 'link token is unguessable');
    const index = await api(stack, 'GET', '/api/v1/games');
    assert.ok(index.status === 404 || !JSON.stringify(index.body).includes(linkToken), 'unlisted: in no index');
    const guess = await fetch(link.replace(linkToken, linkToken.slice(0, -2) + 'zz'));
    assert.notEqual(guess.status, 200, 'a near-miss link does not resolve');

    let joined = 0;
    let refused: any;
    for (let t = 0; t < 13 && !refused; t++) {
      const { tableId } = await createTable(stack, linkToken, 4);
      const meta = await api(stack, 'GET', `/api/v1/tables/${tableId}`);
      assert.equal(meta.body.ranked, false);
      for (let s = 0; s < 4; s++) {
        const r = await api(stack, 'POST', `/api/v1/tables/${tableId}/join`, { nickname: `tester${joined + 1}` });
        if (r.status === 200) joined++;
        else {
          refused = r;
          break;
        }
      }
    }
    assert.equal(joined, 50, '50 testers may join');
    assert.equal(refused?.status, 403, 'the 51st is refused');
    assert.match(JSON.stringify(refused.body), /50/);
  });
});

test('opening a private link offers the game at its own player count and seats the creator', async () => {
  await withStack(async (stack) => {
    const { link } = await push(stack, `${root}/packages/games/hearts`);
    const b = await browser();
    try {
      const page = await b.newPage();
      await page.goto(link);
      await page.getByRole('heading', { name: /Hearts/ }).waitFor();
      assert.equal(await page.locator('select#players').inputValue(), '4', 'Hearts starts at its own 4 seats');
      await page.locator('input[name=nickname]').fill('creator');
      await page.getByRole('button', { name: 'Start table' }).click();
      await page.locator('[data-testid=seated]').waitFor();
    } finally {
      await b.close();
    }
  });
});
