// No board is a trap for the arrow keys: whatever has been played, they lead from every button to every place a player may go.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, frameFor, hostOf, startMatch, type Game } from '@boardgamecommons/core';
import { loadUi } from '../../games/hex/test/load-model.ts';
import { pressable } from '../src/point.ts';
import type { Item } from '../src/scene.ts';
import { towards } from '../src/keys.ts';

const WAYS: [number, number][] = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const GAMES = [{ name: 'hex', seats: 2 }, { name: 'terraces', seats: 2 }, { name: 'reversi', seats: 2 }, { name: 'draughts', seats: 2 }, { name: 'draughts', seats: 2, options: { rules: 'international' } }, { name: 'backgammon', seats: 2, options: { cube: true } }, { name: 'go', seats: 2, options: { size: 'small' } }, { name: 'chess', seats: 2 }, { name: 'xiangqi', seats: 2 }, { name: 'shogi', seats: 2 }, { name: 'hearts', seats: 4 }, { name: 'spades', seats: 4 }, { name: 'euchre', seats: 4 }, { name: 'five-hundred', seats: 4 }, { name: 'five-hundred', seats: 3 }, { name: 'cribbage', seats: 2 }, { name: 'oh-hell', seats: 3 }, { name: 'bridge', seats: 4 }, { name: 'oh-hell', seats: 7 }, { name: 'gin-rummy', seats: 2 }, { name: 'cribbage', seats: 4, options: { muggins: true } }, { name: 'loaded-words', seats: 4 }, { name: 'millrace', seats: 4 }, { name: 'millrace', seats: 1, options: { valley: 10 } }, { name: 'dominoes', seats: 2 }, { name: 'dominoes', seats: 4, options: { rules: 'fives', nine: true } }];

for (const { name, seats, options = {} } of GAMES)
  test(`the arrow keys reach every legal move of ${name} for ${seats} from anywhere, through whole games`, async () => {
    const games = new URL(`../../games/${name}/`, import.meta.url);
    const game: Game<any, any> = (await import(new URL('src/index.ts', games).href)).default;
    const { model } = await loadUi(new URL('ui/model.ts', games).pathname);
    const host = hostOf(game as Game);
    for (const seed of ['a', 'b', 'c']) {
      const rng = createRng(seed);
      const rec = await startMatch(host, { version: 'test', seats: Array.from({ length: seats }, (_, i) => `s${i}`), bots: [], seed, options });
      for (let turn = 0, state = rec.state as any; turn < 150 && game.activeSeats(state).length; turn++) {
        const [seat] = game.activeSeats(state);
        const frame = await frameFor(host, { ...rec, state } as any, seat);
        for (const narrow of [false, true]) {
          let items: Item[] = model({ frame, pending: null }, narrow, null, null).items;
          // Where a man is picked up before it goes anywhere, look on every other turn at the table with one in hand.
          const first = items.find((i) => pressable(i) && i.select !== undefined);
          if (turn % 2 && first) ({ items } = model({ frame, pending: null }, narrow, first.select, null));
          const buttons = items.filter((i) => pressable(i) || i.dropTarget || i.draggable);
          const legal = buttons.filter((i) => pressable(i) && (i.moveIndex ?? i.select) !== undefined);
          // Backwards from one legal place to all that lead to it, then forwards from it to the rest.
          const to = new Map(buttons.map((i) => [i, WAYS.flatMap((way) => towards(items, i, way) ?? [])]));
          const from = new Map<Item, Item[]>(buttons.map((i) => [i, []]));
          for (const [a, bs] of to) for (const b of bs) from.get(b)!.push(a);
          const walk = (start: Item, steps: Map<Item, Item[]>) => {
            const seen = new Set([start]);
            for (const i of seen) for (const next of steps.get(i)!) seen.add(next);
            return seen;
          };
          if (!legal.length) continue;
          const where = `${name}, game ${seed}, turn ${turn}, ${narrow ? 'narrow' : 'wide'}`;
          const [back, on] = [walk(legal[0], from), walk(legal[0], to)];
          assert.deepEqual(buttons.filter((i) => !i.unseen && !back.has(i)).map((i) => i.id), [], `${where}: these lead nowhere`);
          assert.deepEqual(legal.filter((i) => !on.has(i)).map((i) => i.id), [], `${where}: these can't be reached`);
        }
        // In chess and its relatives, giving up or agreeing a draw would end the walk.
        const picks = ['chess', 'shogi', 'xiangqi'].includes(name) ? frame.legalMoves.filter((m) => ['move', 'drop'].includes((m as { kind: string }).kind)) : frame.legalMoves;
        const res = game.applyMove(state, seat, picks[rng.int(picks.length)], rng);
        assert.ok(res.ok);
        state = res.state;
      }
    }
  });
