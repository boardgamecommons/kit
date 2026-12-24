import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, stateHash } from '../src/index.ts';
import { corpus, framesOf, rulesOf, start } from './corpus.ts';

test('every stored match replays to the same state, and every seat is sent the same frame', async () => {
  const stored = corpus();
  assert.ok(stored.length >= 9 && new Set(stored.map((m) => m.game)).size >= 5, 'the corpus is there');
  for (const m of stored) {
    const host = await rulesOf(m.game);
    let rec = await start(host, m);
    for (const [seat, move] of m.log) {
      const res = await act(host, rec, seat, { kind: 'move', move });
      assert.ok(res.ok, `${m.game} at move ${rec.seq + 1}: ${res.ok ? '' : res.error}`);
      rec = res.rec;
    }
    assert.equal(stateHash(rec.state), m.hash, `${m.game} for ${m.seats.length}`);
    assert.deepEqual(await framesOf(host, rec), m.frames, `${m.game} frames`);
  }
});
