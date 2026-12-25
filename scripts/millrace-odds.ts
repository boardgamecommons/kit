// How often a table of bots wins Millrace, by valley and by level, for tuning the levels. The bots give a measure to compare by, not the
// chance a table of people has. Run: node scripts/millrace-odds.ts [games in each square, 50] [players, 1 to 4: all of them]
import { createRng } from '../packages/core/src/index.ts';
import millrace, { type State } from '../packages/games/millrace/src/index.ts';
import { LEVELS, SCENARIOS } from '../packages/games/millrace/src/scenarios.ts';

const games = Number(process.argv[2] ?? 50);
const tables = process.argv[3] ? [Number(process.argv[3])] : [1, 2, 3, 4];

function wins(players: number, valley: number, level: number, seed: string): boolean {
  const rng = createRng(seed);
  let st: State = millrace.setup({ seats: Array.from({ length: players }, (_, i) => `s${i}`), rng, options: { valley, level } });
  while (st.phase === 'lay') {
    const seat = millrace.activeSeats(st)[0];
    const res = millrace.applyMove(st, seat, millrace.computeBotMove(st, seat, rng), rng);
    if (!res.ok) throw new Error(res.error);
    st = res.state;
  }
  return st.phase === 'won';
}

const row = (cells: number[]) => cells.map((c) => `${Math.round(c * 100)}%`.padStart(5)).join('');
for (const players of tables) {
  console.log(`\n${players} player${players === 1 ? '' : 's'}, levels 1 to ${LEVELS.length}`);
  const all = LEVELS.map(() => 0);
  SCENARIOS.forEach((sc, v) => {
    const rates = LEVELS.map((_, l) => Array.from({ length: games }, (_, k) => wins(players, v + 1, l + 1, `odds-${k}`)).filter(Boolean).length / games);
    rates.forEach((r, l) => (all[l] += r / SCENARIOS.length));
    console.log(`${sc.name.padEnd(20)}${row(rates)}`);
  });
  console.log(`${'Every valley'.padEnd(20)}${row(all)}`);
}
