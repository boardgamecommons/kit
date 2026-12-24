// The dearest flicks there are, on the hosted host's engine: it stops a move that takes over 25 ms, and a player whose flick is stopped is stuck.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { Miniflare } from 'miniflare';
import { createRng } from '@boardgamecommons/core';
import crokinole, { facing, free, resolve as flick, REACH, SHOTS, speedOf, type Disc, type State } from '@boardgamecommons/game-crokinole';
import type { Outcome, RealmCall } from '@boardgamecommons/sandbox/realm';
import { bundleGame } from '../../cli/src/bundle.ts';
import { workerModules } from './worker.ts';

const root = resolve(import.meta.dirname, '../../..');
const mf = new Miniflare({ ...(await workerModules('test/fixtures/probe.ts')), compatibilityDate: '2026-07-01' });
const url = await mf.ready;
after(() => mf.dispose());

const LIMIT = 25;
/** What a real game never comes near still has this much room. */
const ROOM = 0.8;

test('a flick is worked out within the hosted limit, on boards fuller than a game makes them', async () => {
  const rng = createRng('dearest');
  const seats = ['s0', 's1'];
  const start = crokinole.setup({ seats, rng }) as unknown as State;
  // Boards with 8 to 23 discs, spread out or close together, and flicks of every strength. The work done is counted in Node, and the dearest are
  // then timed on the engine itself.
  const tried: { state: State; move: { kind: 'flick'; from: number; angle: number; power: number }; work: number }[] = [];
  while (tried.length < 6000) {
    const taken = 8 + rng.int(SHOTS - 8);
    const wide = 5000 + rng.int(6400);
    const discs: Disc[] = [];
    for (let k = 0; k < 400 && discs.length < taken; k++) {
      const [x, y] = [rng.int(2 * wide) - wide, rng.int(2 * wide) - wide];
      if (x * x + y * y > 11_300 ** 2 || x * x + y * y < 900 ** 2 || discs.some((d) => (d.x - x) ** 2 + (d.y - y) ** 2 < 1250 ** 2)) continue;
      discs.push({ x, y, id: `disc:${discs.length}`, side: discs.length % 2 });
    }
    const state: State = { ...start, discs, taken: discs.length };
    const seat = seats[discs.length % 2];
    const move = { kind: 'flick' as const, from: rng.int(2 * REACH + 1) - REACH, angle: rng.int(2401) - 1200, power: 20 + rng.int(81) };
    if (!free(discs, move.from, facing(state, seat))) continue;
    let work = 0;
    const { slid } = flick(discs, { seat, side: discs.length % 2, id: 'mine', from: move.from, angle: move.angle, speed: speedOf(move.power) }, facing(state, seat), () => void work++);
    // A hit costs about as much as following a disc for eight steps.
    tried.push({ state, move, work: work + 8 * slid.hits.length });
  }
  const dearest = tried.toSorted((a, b) => b.work - a.work).slice(0, 40);

  const rules = Buffer.from((await bundleGame(join(root, 'packages/games/crokinole'))).files['rules.js']).toString();
  const ask = async (list: [op: string, args: object][]): Promise<{ value: any; ms: number }[]> => {
    const calls: RealmCall[] = list.map(([op, args]) => ({ digest: 'crokinole', bundle: rules, op, argsJson: JSON.stringify(args), cpuMs: LIMIT }));
    const res = await fetch(new URL('/calls', url), { method: 'POST', body: JSON.stringify(calls) });
    return ((await res.json()) as { outcome: Outcome; ms: number }[]).map(({ outcome, ms }, i) => {
      assert.ok(outcome.ok, `${list[i][0]}: ${outcome.ok || outcome.message}`);
      return { value: JSON.parse(outcome.value), ms };
    });
  };
  // The first call loads the game too.
  await ask([['status', { state: start }]]);
  const played = await ask(dearest.map(({ state, move }) => ['apply', { state, seat: seats[state.taken % 2], move, rngSeed: 'f' }]));
  played.forEach(({ value }) => assert.ok(value.ok, value.error));
  const seen = await ask(played.flatMap(({ value }): [string, object][] => [['status', { state: value.state }], ['view', { state: value.state, seat: 's0' }], ['view', { state: value.state, seat: 's1' }]]));
  const [flicked, looked] = [played, seen].map((list) => Math.max(...list.map((r) => r.ms)));
  console.log(`the dearest of ${tried.length} flicks used ${flicked.toFixed(1)} of ${LIMIT} ms, and the dearest view or status after it ${looked.toFixed(1)}`);
  assert.ok(flicked < LIMIT * ROOM, `${flicked.toFixed(1)} ms`);
  assert.ok(looked < LIMIT * ROOM, `${looked.toFixed(1)} ms`);
});
