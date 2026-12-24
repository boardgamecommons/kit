// Loaded Words' rules, one test for each paragraph of RULES.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createRng, frameFor, hostOf, playBots, startMatch, type Game } from '@boardgamecommons/core';
import game, { type Move, type State, type View } from '../src/index.ts';
import { TARGET, TEAMS } from '../src/score.ts';
import { WORDS, wordAt, wordsFor } from '../src/words.ts';
import { isRefused } from '../../../runtime/src/filter.ts';

const rng = createRng('rules');
const seatsOf = (n: number) => Array.from({ length: n }, (_, i) => `s${i}`);
const start = (n = 4, options = {}) => game.setup({ seats: seatsOf(n), rng: createRng('start'), options: { words: 'mixed', spelling: 'au', ...options } });
function play(st: State, seat: string, move: Move): State {
  const res = game.applyMove(st, seat, move, rng);
  assert.ok(res.ok, res.ok ? '' : res.error);
  return res.state;
}
const refused = (st: State, seat: string, move: unknown): string => {
  const res = game.applyMove(st, seat, move as Move, rng);
  assert.ok(!res.ok);
  return res.error;
};
const secret = (st: State, team: string) => st.marks[team].split(':')[1];
/** Loads and weighs for both teams, so that everyone is to name a word. */
function toNaming(st: State): State {
  for (const t of TEAMS) st = play(st, st.sides[t].loader, { kind: 'load', word: st.trays[t][0] });
  for (const t of TEAMS) st = play(st, st.sides[t].weigher, { kind: 'weigh', word: st.trays[t][0], tip: 2 });
  return st;
}
/** Plays a round in which each team names its secret, or a wrong word. */
function round(st: State, right: Record<string, boolean>): State {
  st = toNaming(st);
  const plan = Object.fromEntries(TEAMS.map((t) => [t, right[t] ? secret(st, t) : st.board.find((c) => c.word !== secret(st, t) && !c.off.includes(t))!.word]));
  for (const s of game.activeSeats(st)) st = play(st, s, { kind: 'name', word: plan[st.teams[s]] });
  return st;
}

test('nine words, six to a tray, two different secrets, and only the weigher knows one', () => {
  for (const n of [4, 5, 8, 10]) {
    const st = start(n);
    assert.equal(new Set([...st.board.map((c) => c.word), ...st.trays.Brass, ...st.trays.Slate]).size, 9 + 6 + 6);
    assert.notEqual(secret(st, 'Brass'), secret(st, 'Slate'));
    for (const t of TEAMS) assert.ok(st.board.some((c) => c.word === secret(st, t)));
    for (const s of [...st.seats, null]) {
      const v = game.projectView(st, s) as View;
      assert.equal(v.mark, s && st.sides[st.teams[s]].weigher === s ? st.marks[st.teams[s]] : null);
      assert.deepEqual(v.tray, s ? st.trays[st.teams[s]] : []);
      assert.ok(!('pile' in v) && !('marks' in v) && !('trays' in v));
    }
    assert.deepEqual(game.teamChat!(st), st.seats.filter((s) => !Object.values(st.sides).some((x) => x.weigher === s)));
  }
  assert.throws(() => start(3), /4 to 10/);
  assert.throws(() => start(11), /4 to 10/);
});

test('each loader loads the other team’s scales, then each weigher answers', () => {
  let st = start(6);
  const { Brass: b, Slate: s } = st.sides;
  assert.deepEqual(game.activeSeats(st).sort(), [b.loader, s.loader].sort());
  const word = st.trays.Brass[2];
  assert.match(refused(st, b.weigher, { kind: 'load', word }), /Someone else/);
  assert.match(refused(st, b.loader, { kind: 'load', word: st.trays.Slate[0] }), /not in your tray/);
  assert.match(refused(st, b.loader, { kind: 'weigh', word, tip: 1 }), /being loaded/);
  st = play(st, b.loader, { kind: 'load', word });
  assert.equal(st.sides.Slate.load, word);
  assert.ok(!st.trays.Brass.includes(word), 'a word you load is one your weigher can’t use');
  assert.match(refused(st, b.loader, { kind: 'load', word: st.trays.Brass[0] }), /already/);
  st = play(st, s.loader, { kind: 'load', word: st.trays.Slate[0] });
  assert.equal(st.phase, 'weigh');
  assert.equal(game.getLegalMoves(st, b.weigher).length, 5 * 4);
  assert.match(refused(st, b.weigher, { kind: 'weigh', word: st.trays.Brass[0], tip: 0 }), /one way or the other/);
  assert.match(refused(st, b.loader, { kind: 'weigh', word: st.trays.Brass[0], tip: 1 }), /Only the weigher/);
  const answer = st.trays.Brass[0];
  const load = st.sides.Brass.load;
  st = play(st, b.weigher, { kind: 'weigh', word: answer, tip: -1 });
  assert.deepEqual(st.sides.Brass.weighings, [{ load, answer, tip: -1 }]);
  assert.match(refused(st, b.weigher, { kind: 'weigh', word: st.trays.Brass[0], tip: 1 }), /already/);
});

test('a word on the scales can’t be taken back, or a second weighing would be a second clue', async () => {
  const host = hostOf(game as unknown as Game);
  let rec = await startMatch(host, { version: 'test', seats: seatsOf(6), bots: [], seed: 'undo' });
  const go = async (seat: string, move: Move) => {
    const res = await act(host, rec, seat, { kind: 'move', move });
    assert.ok(res.ok, res.ok ? '' : res.error);
    rec = res.rec;
    return (await act(host, rec, seat, { kind: 'undo' })).ok;
  };
  const st = () => rec.state as unknown as State;
  for (const t of TEAMS) assert.equal(await go(st().sides[t].loader, { kind: 'load', word: st().trays[t][0] }), false);
  for (const t of TEAMS) assert.equal(await go(st().sides[t].weigher, { kind: 'weigh', word: st().trays[t][0], tip: 2 }), false);
  // A name is still only a vote until the last one is in.
  assert.equal(await go(game.activeSeats(st())[0], { kind: 'name', word: st().board[0].word }), true);
});

test('the most named word is the team’s, and the loader settles a tie', () => {
  let st = toNaming(start(10));
  const brass = st.seats.filter((s) => st.teams[s] === 'Brass' && s !== st.sides.Brass.weigher);
  const wrong = st.board.filter((c) => ![secret(st, 'Brass'), secret(st, 'Slate')].includes(c.word)).map((c) => c.word);
  assert.match(refused(st, st.sides.Brass.weigher, { kind: 'name', word: wrong[0] }), /You know the word/);
  const named = (votes: string[]) => {
    let t = st;
    brass.forEach((s, i) => (t = play(t, s, { kind: 'name', word: votes[i] })));
    for (const s of game.activeSeats(t)) t = play(t, s, { kind: 'name', word: wrong[3] });
    return t.last!.Brass.named;
  };
  const by = (loader: string, others: string[]) => brass.map((s) => (s === st.sides.Brass.loader ? loader : others.shift()!));
  assert.equal(named(by(wrong[0], [wrong[1], wrong[1], wrong[2]])), wrong[1]);
  assert.equal(named(by(wrong[0], [wrong[1], wrong[1], wrong[0]])), wrong[0]);
  assert.equal(named(by(wrong[0], [wrong[1], wrong[2], secret(st, 'Brass')])), wrong[0]);
});

test('3, 2 and 1 points, and a found word makes room for a new one', () => {
  for (const tries of [1, 2, 3]) {
    let st = start(6);
    const [word, weigher] = [secret(st, 'Brass'), st.sides.Brass.weigher];
    for (let i = 1; i < tries; i++) {
      st = round(st, {});
      assert.equal(st.sides.Brass.weighings.length, i, 'a wrong name leaves the weighings on show');
      assert.equal(st.sides.Brass.weigher, weigher);
      assert.equal(st.board.filter((c) => c.off.includes('Brass')).length, i);
      assert.equal(secret(st, 'Brass'), word);
    }
    st = round(st, { Brass: true });
    assert.equal(st.scores.Brass, 4 - tries);
    assert.deepEqual(st.sides.Brass.weighings, []);
    assert.notEqual(st.sides.Brass.weigher, weigher);
    assert.ok(!st.board.some((c) => c.word === word));
    assert.ok(!st.board.some((c) => c.off.includes('Brass')), 'every word is open again for the next secret');
    assert.ok(Object.values(st.trays).every((t) => t.length === 6));
  }
});

test('a word tried is not tried again, and three wrong names show the secret for nothing', () => {
  let st = round(start(4), {});
  const tried = st.last!.Brass.named;
  assert.equal(st.last!.Brass.word, null, 'the secret stays a secret');
  st = toNaming(st);
  assert.match(refused(st, st.sides.Brass.loader, { kind: 'name', word: tried }), /has tried/);
  st = start(4);
  const word = secret(st, 'Brass');
  for (let i = 0; i < 3; i++) st = round(st, {});
  assert.equal(st.last!.Brass.word, word);
  assert.equal(st.scores.Brass, 0);
  assert.ok(!st.board.some((c) => c.word === word));
});

test('both teams finish the round, the higher score wins, and a level one goes on', () => {
  let st: State = { ...start(4), scores: { Brass: TARGET - 3, Slate: TARGET - 3 } };
  st = round(st, { Brass: true, Slate: true });
  assert.equal(game.outcome(st), null, 'level at 15');
  st = round(st, { Slate: true });
  assert.deepEqual(game.outcome(st), { winners: ['s1', 's3'], teamScores: { Brass: TARGET, Slate: TARGET + 3 } });
  assert.deepEqual(game.activeSeats(st), []);
  assert.match(refused(st, 's0', { kind: 'name', word: 'x' }), /over/);
});

test('everybody weighs before anybody weighs twice, and loading goes round', () => {
  let st = start(10);
  const [weighed, loaded] = [[] as string[], new Set<string>()];
  for (let i = 0; i < 5; i++) {
    weighed.push(st.sides.Brass.weigher);
    loaded.add(st.sides.Brass.loader);
    assert.notEqual(st.sides.Brass.weigher, st.sides.Brass.loader);
    st = { ...round(st, { Brass: true }), scores: { Brass: 0, Slate: 0 } };
  }
  assert.equal(new Set(weighed).size, 5);
  assert.ok(loaded.size >= 3);
});

test('the words never run out: used ones come back', () => {
  let st = start(4, { words: 'easy' });
  for (let i = 0; i < 60; i++) {
    st = { ...round(st, { Brass: i % 2 === 0, Slate: i % 3 === 0 }), scores: { Brass: 0, Slate: 0 } };
    const out = [...st.board.map((c) => c.word), ...st.trays.Brass, ...st.trays.Slate, ...TEAMS.flatMap((t) => st.sides[t].weighings.flatMap((w) => [w.load, w.answer]))];
    assert.equal(new Set(out).size, out.length, 'no word is in two places');
    assert.equal(st.pile.length + st.used.length + out.length, wordsFor('easy').length, 'no word is lost');
  }
});

test('used words come back in an order nobody can work out from the game so far', () => {
  const st = { ...toNaming(start()), pile: [], used: wordsFor('hard').slice(-60).map((id) => wordAt(id, 'au')) };
  const next = (seed: string) => {
    let at: State = st;
    for (const s of game.activeSeats(st)) {
      const res = game.applyMove(at, s, { kind: 'name', word: secret(st, st.teams[s]) }, createRng(seed));
      assert.ok(res.ok);
      at = res.state;
    }
    return [...at.trays.Brass, ...at.trays.Slate, ...at.pile];
  };
  assert.notDeepEqual(next('one'), next('two'));
});

test('what a player can’t see changes nothing they can: the view, the moves, whose turn it is and who may write to their team', () => {
  for (const n of [4, 7, 10]) {
    let st = start(n);
    const rng = createRng(`swap-${n}`);
    for (let k = 0; k < 400; k++) {
      for (const viewer of [...st.seats, null]) {
        const team = viewer === null ? null : st.teams[viewer];
        const spare = rng.shuffle([...st.pile, ...st.used]);
        const marks = Object.fromEntries(TEAMS.map((t) => [t, viewer !== null && st.sides[t].weigher === viewer ? st.marks[t] : `${t}:${rng.shuffle(st.board.map((c) => c.word).filter((w) => w !== secret(st, t)))[0]}`]));
        const trays = Object.fromEntries(TEAMS.map((t) => [t, t === team ? st.trays[t] : st.trays[t].map(() => spare.shift()!)]));
        const other: State = { ...st, marks, trays, pile: spare, used: [] };
        const told = (s: State) => [game.projectView(s, viewer), viewer === null ? [] : game.getLegalMoves(s, viewer), game.activeSeats(s), game.teamChat!(s), game.phaseKey!(s), game.outcome(s)];
        assert.deepEqual(told(other), told(st), `${viewer ?? 'a spectator'}, step ${k}`);
      }
      const seat = rng.shuffle(game.activeSeats(st))[0];
      if (!seat) break;
      const legal = game.getLegalMoves(st, seat);
      st = play(st, seat, legal[rng.int(legal.length)]);
    }
  }
});

test('bots finish a game at every size, and a spectator is never told a secret or a tray', async () => {
  const host = hostOf(game as unknown as Game);
  for (const n of [4, 7, 10]) {
    const rec = await playBots(host, await startMatch(host, { version: 'test', seats: seatsOf(n), bots: seatsOf(n), seed: `whole-${n}` }));
    const frame = await frameFor(host, rec, null);
    assert.ok(frame.outcome!.winners.length >= Math.floor(n / 2));
    const left = [...(rec.state as unknown as State).trays.Brass, ...(rec.state as unknown as State).trays.Slate];
    assert.ok(left.every((w) => !JSON.stringify(frame.view).includes(`"${w}"`)));
  }
});

test('the words: graded, all different, on one line, in both spellings, and nothing a chat filter would stop', () => {
  for (const spelling of ['au', 'us'] as const) {
    const all = WORDS.map((_, i) => wordAt(i, spelling));
    assert.equal(new Set(all).size, all.length);
    assert.ok(all.every((w) => /^[a-z]{3,11}$/.test(w)), 'one short word each');
    assert.deepEqual(all.filter((w) => isRefused(w)), []);
  }
  for (const grade of [1, 2, 3]) assert.ok(WORDS.filter((w) => w.grade === grade).length >= 140);
  const of = (word: string, s: 'au' | 'us') => wordAt(WORDS.findIndex((w) => w.word === word), s);
  assert.deepEqual([of('colour', 'au'), of('colour', 'us'), of('tyre', 'us'), of('apple', 'us')], ['colour', 'color', 'tire', 'apple']);
  const words = (options: object) => { const st = start(4, options); return [...st.pile, ...st.board.map((c) => c.word), ...st.trays.Brass, ...st.trays.Slate]; };
  assert.ok(!words({ words: 'easy' }).includes('airport') && words({ words: 'mixed' }).includes('airport') && !words({ words: 'mixed' }).includes('wisdom') && words({ words: 'hard' }).includes('wisdom'));
  assert.ok(words({ words: 'hard', spelling: 'us' }).includes('color'));
});
