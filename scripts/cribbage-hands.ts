// Counts every cribbage hand there is, 12,994,800 of them (four cards and a starter), by the two methods in packages/games/cribbage/src/score.ts:
// the scores one by one, as the table shows them, and the total from the numbers alone, as the bots count. They must agree on each, as a hand and
// as a crib. It prints how many hands are worth each number of points, to hold against the published table. CI runs a sample (score.test.ts).
// Usage: node scripts/cribbage-hands.ts
import { availableParallelism } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { playingCards } from '@boardgamecommons/tabletop';
import { countSteps, pointsOf, quickCount } from '../packages/games/cribbage/src/score.ts';

type Part = { hands: number; wrong: string[]; worth: number[]; cribs: number[] };
const { ids } = playingCards;

/** Every hand whose first two cards are pair number `part`, `part + of`, and so on. */
function count(part: number, of: number): Part {
  const out: Part = { hands: 0, wrong: [], worth: Array(30).fill(0), cribs: Array(30).fill(0) };
  let pair = 0;
  for (let a = 0; a < 52; a++)
    for (let b = a + 1; b < 52; b++) {
      if (pair++ % of !== part) continue;
      for (let c = b + 1; c < 52; c++)
        for (let d = c + 1; d < 52; d++)
          for (let s = 0; s < 52; s++) {
            if (s === a || s === b || s === c || s === d) continue;
            const [numbers, cards] = [[a, b, c, d], [ids[a], ids[b], ids[c], ids[d]]];
            for (const crib of [false, true]) {
              const [shown, quick] = [pointsOf(countSteps(cards, ids[s], crib)), quickCount(numbers, s, crib)];
              if (shown !== quick && out.wrong.length < 5) out.wrong.push(`${cards.join(' ')} with ${ids[s]}${crib ? ' as a crib' : ''}: ${shown} and ${quick}`);
              (crib ? out.cribs : out.worth)[shown]++;
            }
            out.hands++;
          }
    }
  return out;
}

if (!isMainThread) {
  const { part, of } = workerData as { part: number; of: number };
  parentPort!.postMessage(count(part, of));
} else {
  const of = availableParallelism();
  const parts = await Promise.all(Array.from({ length: of }, (_, part) => new Promise<Part>((done, fail) => {
    new Worker(new URL(import.meta.url), { workerData: { part, of } }).once('message', done).once('error', fail);
  })));
  const add = (f: (p: Part) => number[]) => parts.map(f).reduce((a, b) => a.map((n, i) => n + b[i]));
  const hands = parts.reduce((n, p) => n + p.hands, 0);
  const [worth, cribs] = [add((p) => p.worth), add((p) => p.cribs)];
  const wrong = parts.flatMap((p) => p.wrong);
  console.log(`${hands.toLocaleString('en-AU')} hands`);
  console.log('| Points | Hands | Cribs |\n| ------ | ----- | ----- |');
  worth.forEach((n, i) => console.log(`| ${i} | ${n.toLocaleString('en-AU')} | ${cribs[i].toLocaleString('en-AU')} |`));
  console.log(`mean ${(worth.reduce((n, c, i) => n + c * i, 0) / hands).toFixed(4)}`);
  console.log(wrong.length ? `The two methods differ:\n${wrong.join('\n')}` : 'The two methods agree on every hand and every crib.');
  process.exit(wrong.length || hands !== 12_994_800 ? 1 : 0);
}
