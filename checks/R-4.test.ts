// R-4 (proxy): Tier 0 unlisted publishing: push creates a private link; up to 50 invited testers; unranked.
// Acceptance: a non-engineer publishes in under 2 minutes.
// Proxy: one scripted run from an empty folder (init from the card template with a CSV, then push) under 120 s;
// no non-engineer took part.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { api, cli, createTable, jsonOut, withStack } from './lib.ts';

test('init plus push from an empty folder gives a private, unranked link in under 120 s, capped at 50 testers', async () => {
  await withStack(async (stack) => {
    const work = mkdtempSync(join(tmpdir(), 'bf-r4-'));
    const started = Date.now();
    const init = await cli(['init', 'my-game', '--template', 'cards'], { cwd: work });
    assert.equal(init.code, 0, init.stderr);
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
