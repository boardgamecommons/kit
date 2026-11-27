// C-1: contract types published; reference games implement it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { GAMES, core, loadGame, root } from './lib.ts';

const CONTRACT = ['setup', 'applyMove', 'getLegalMoves', 'projectView', 'computeBotMove', 'handleAbandon', 'activeSeats'];

test('the whole repo typechecks, so every game satisfies the Game type', () => {
  const tsc = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc', '--noEmit', '-p', 'tsconfig.json'], { cwd: root, encoding: 'utf8' });
  assert.equal(tsc.status, 0, tsc.stdout + tsc.stderr);
});

for (const name of GAMES) {
  test(`${name} implements the contract and logs structured events with no HTML`, async () => {
    const game = await loadGame(name);
    for (const fn of CONTRACT) assert.equal(typeof (game as any)[fn], 'function', `${name}.${fn}`);
    const { hostOf, startMatch, playBots } = await core();
    const host = hostOf(game);
    const seats = Array.from({ length: game.minSeats }, (_, i) => `s${i}`);
    let rec = await startMatch(host, { version: `${name}@0.0.0+test`, seats, bots: seats, seed: 'c1'.repeat(32) });
    rec = await playBots(host, rec);
    assert.ok(game.outcome(rec.state as any), `${name} bot match should finish`);
    assert.ok(Array.isArray(game.activeSeats(rec.state as any)));
    assert.ok(rec.log.length > 0);
    for (const entry of rec.log)
      for (const ev of entry.events) {
        assert.equal(typeof ev.type, 'string');
        assert.doesNotMatch(JSON.stringify(ev), /<[a-z/!]/i, `HTML in event ${JSON.stringify(ev)}`);
      }
  });
}
