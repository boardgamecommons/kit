// C-3: tabletop primitives (deck, hand, zones, counters, square grid, hex grid, graph map, dice);
// every reference game built only from them, and Millrace, whose cards act together, from none.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { EVERY_GAME, core, loadGame, root, tabletop } from './lib.ts';

const PRIMITIVES = ['deck', 'hand', 'zones', 'counters', 'squareGrid', 'hexGrid', 'graphMap', 'dice', 'tricks', 'teams'];
// Draughts keeps a numbered board of its own, because only half the squares are ever played on, and so does Shogi, whose bots play on it.
const USES: Record<string, string[]> = { hearts: ['deck', 'hand', 'zones'], hex: ['hexGrid'], terraces: ['squareGrid', 'counters'], go: ['squareGrid'], reversi: ['squareGrid'], chess: ['squareGrid'], xiangqi: ['squareGrid', 'ponder'], shogi: ['ponder'], draughts: ['search'], backgammon: ['dice'], spades: ['deck', 'hand', 'zones', 'tricks'], cribbage: ['deck', 'hand', 'zones'], 'loaded-words': ['teams'], euchre: ['deck', 'hand', 'zones', 'tricks'], 'five-hundred': ['deck', 'hand', 'zones', 'tricks'], crokinole: ['simulate'], dominoes: ['deck', 'hand', 'teams'], 'oh-hell': ['deck', 'hand', 'zones', 'tricks'], bridge: ['deck', 'hand', 'zones', 'tricks', 'bidding'], millrace: [], 'gin-rummy': ['deck', 'hand', 'zones'] };

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : /\.tsx?$/.test(f) ? [join(dir, f)] : []));

test('@boardgamecommons/tabletop exports every primitive and its own tests pass', async () => {
  const lib = await tabletop();
  for (const p of PRIMITIVES) assert.ok((lib as any)[p], `missing primitive ${p}`);
  const run = spawnSync(process.execPath, ['--test', 'packages/tabletop/test/'], { cwd: root, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stdout + run.stderr);
});

for (const name of EVERY_GAME) {
  test(`${name} rules import only @boardgamecommons/core, @boardgamecommons/tabletop and their own files, use ${USES[name].join(', ') || 'no primitive'}, and finish a match`, async () => {
    const src = files(join(root, 'packages/games', name, 'src'));
    assert.ok(src.length > 0);
    const text = src.map((f) => readFileSync(f, 'utf8')).join('\n');
    const resolve = createRequire(src[0]).resolve;
    for (const [, spec] of text.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
      if (spec === '#physics' || spec === '@boardgamecommons/tabletop/physics') {
        assert.equal(resolve(spec), createRequire(import.meta.url).resolve('@boardgamecommons/tabletop/physics'), `${name} imports ${spec} outside tabletop physics`);
        continue;
      }
      assert.ok(spec === '@boardgamecommons/core' || spec === '@boardgamecommons/tabletop' || spec.startsWith('.'), `${name} imports ${spec}`);
    }
    for (const p of USES[name]) assert.match(text, new RegExp(`\\b${p}\\b`), `${name} does not use ${p}`);
    const game = await loadGame(name);
    const { hostOf, startMatch, playBots } = await core();
    const seats = Array.from({ length: game.maxSeats }, (_, i) => `s${i}`);
    const host = hostOf(game);
    const rec = await playBots(host, await startMatch(host, { version: `${name}@0.0.0+t`, seats, bots: seats, seed: 'c3'.repeat(32) }));
    assert.ok(game.outcome(rec.state as any));
  });
}
