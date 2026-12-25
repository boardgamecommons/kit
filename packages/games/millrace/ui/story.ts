// How a game of Millrace went, from the rounds everyone saw.
import { weightiest, type Frame, type GameStory, type SeatId } from '@boardgamecommons/core';
import type { View } from '../src/index.ts';
import { MILLS, ROUNDS, sum, WIND } from '../src/valley.ts';

const list = (words: string[]) => (words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);
const drops = (n: number) => `${n} drop${n === 1 ? '' : 's'}`;

export function story(frame: Frame): GameStory {
  const v = frame.view as unknown as View;
  const swings: { seq: number; text: string; weight: number }[] = [];
  const best: Record<SeatId, { seq: number; text: string; weight: number }> = {};
  const note = (seat: SeatId, seq: number, text: string, weight: number) => {
    if (weight > (best[seat]?.weight ?? 0)) best[seat] = { seq, text, weight };
  };
  for (const e of frame.log)
    for (const ev of e.events) {
      if (ev.type === 'millrace.show') note(String(ev.seat), e.seq, `Lit a lantern on a card for ${MILLS[Number(ev.gate)]}`, 1.5);
      if (ev.type !== 'millrace.round') continue;
      const [filled, spills] = [ev.filled as number[], sum(ev.spills as number[])];
      if (filled.length) swings.push({ seq: e.seq, text: `${list(filled.map((i) => MILLS[i]))} turned in round ${ev.round}`, weight: filled.length + Number(ev.round) / 100 });
      if (spills) swings.push({ seq: e.seq, text: `${drops(spills)} went over the banks in round ${ev.round}`, weight: spills * 0.8 });
      for (const c of ev.cards as { seat: SeatId; gate: number; open: number; bag: boolean }[]) {
        if (c.seat === WIND) continue;
        if (c.bag) note(c.seat, e.seq, `Filled a sandbag in round ${ev.round}`, spills ? 1.2 : 0.5);
        else if (filled.includes(c.gate)) note(c.seat, e.seq, `Opened ${MILLS[c.gate]} by ${c.open} to fill its order`, 2 + c.open / 10);
        else note(c.seat, e.seq, `Opened ${MILLS[c.gate]} by ${c.open} in round ${ev.round}`, c.open / 10);
      }
    }
  const left = sum(v.orders.map((o, i) => o.length - v.done[i]));
  const round = v.last!.round;
  const how = v.phase === 'won' ? (round < ROUNDS ? `With ${ROUNDS - round} round${ROUNDS - round === 1 ? '' : 's'} to spare` : 'In the last round') : v.end === 'flood' ? `Flooded in round ${round}, with ${left} order${left === 1 ? '' : 's'} left` : `Out of time, with ${left} order${left === 1 ? '' : 's'} left`;
  return { how, turns: weightiest(swings).map(({ seq, text }) => ({ seq, text })), best: Object.fromEntries(Object.entries(best).map(([s, { seq, text }]) => [s, { seq, text }])) };
}
