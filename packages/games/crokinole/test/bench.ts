// Run with node packages/games/crokinole/test/bench.ts. Wall times are local, fuel is the host's own meter.
import { FRAME } from '#physics';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { createRng } from '@boardgamecommons/core';
import { bundleGame } from '../../../cli/src/bundle.ts';
import { workerModules } from '../../../host/test/worker.ts';
import game, { type State } from '../src/index.ts';
import { rotate, slide } from '../src/physics.ts';
import { chooseFlick } from '../src/bot.ts';

const state = game.setup({ seats: ['s0', 's1'], rng: createRng('bench') }) as unknown as State;
state.discs = Array.from({ length: 20 }, (_, i) => ({
  ...rotate({ x: 0, y: i < 10 ? 5700 : 8800 }, i * 3600 + (i < 10 ? 0 : 1800)),
  id: 'disc:' + i, side: i % 2,
}));
state.taken = state.discs.length;
const all = [...state.discs, { x: 0, y: 12000 }];
const run = () => slide(all, 20, 27000, 75000);
const shot = run();
const time = (n: number, fn: () => unknown) => {
  for (let i = 0; i < 10; i++) fn();
  const start = performance.now();
  for (let i = 0; i < n; i++) fn();
  return (performance.now() - start) / n;
};
const ms = time(1000, run);
console.log({ ms, steps: shot.ticks / FRAME, usPerStep: 1000 * ms * FRAME / shot.ticks, hits: shot.hits.length,
  hardBotMs: time(30, () => chooseFlick(state, 's0', createRng('bench'), 'hard')) });

const { files } = await bundleGame(join(import.meta.dirname, '..'));
const bundle = new TextDecoder().decode(files['rules.js']);
const mf = new Miniflare({ ...(await workerModules('test/fixtures/probe.ts')), compatibilityDate: '2026-07-01' });
try {
  const calls = ['apply', 'apply', 'bot'].map(op => ({
    digest: 'crokinole', op, bundle, cpuMs: op === 'bot' ? 1000 : 25,
    argsJson: JSON.stringify({ state, seat: 's0', rngSeed: 'bench', difficulty: 'hard', move: { kind: 'flick', from: 0, angle: 0, power: 65 } }),
  }));
  const response = await fetch(new URL('/calls', await mf.ready), { method: 'POST', body: JSON.stringify(calls) });
  const results = await response.json() as { outcome: { ok: boolean; value: string; message?: string }; ms: number }[];
  for (const [i, { outcome, ms }] of results.entries()) {
    console.log(calls[i].op, ms, outcome.ok ? 'ok' : outcome.message);
    if (!outcome.ok || JSON.parse(outcome.value).ok === false) process.exitCode = 1;
  }
} finally {
  await mf.dispose();
}
