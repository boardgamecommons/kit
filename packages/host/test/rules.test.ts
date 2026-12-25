// The hosted rules sandbox on workerd (PRD S-1): rules that attack it, rules that try to remember or reach things, and
// the same games on both hosts. play.test.ts covers publishing and playing through the API Worker.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { Miniflare } from 'miniflare';
import { admit, createRng, type GameHost } from '@boardgamecommons/core';
import { createSandboxPool } from '@boardgamecommons/sandbox';
import type { Outcome, RealmCall } from '@boardgamecommons/sandbox/realm';
import { bundleGame } from '../../cli/src/bundle.ts';
import { workerModules } from './worker.ts';

const root = resolve(import.meta.dirname, '../../..');
const mf = new Miniflare({ ...(await workerModules('test/fixtures/probe.ts')), compatibilityDate: '2026-07-01' });
const url = await mf.ready;
after(() => mf.dispose());

type Result = { outcome: Outcome; ms: number };
const post = async (path: string, body: unknown): Promise<any> => {
  const res = await fetch(new URL(path, url), { method: 'POST', body: JSON.stringify(body) });
  assert.equal(res.status, 200, 'the Worker itself never fails');
  return res.json();
};
const calls = (list: RealmCall[]): Promise<Result[]> => post('/calls', list);
const bundle = (body: string) => `globalThis.__bgc = (op, args) => { ${body} };`;
const call = (digest: string, rules: string, op = 'x', cpuMs = 25): RealmCall => ({ digest, bundle: rules, op, argsJson: '{}', cpuMs });
// Another game in the same engine. An attack may cost it its warm realm, never an answer.
const neighbour: RealmCall = { ...call('neighbour', bundle(`return JSON.stringify(JSON.parse(args).cards.sort());`), 'sort'), argsJson: '{"cards":["b","c","a"]}' };
const ANSWER: Outcome = { ok: true, value: '["a","b","c"]' };

test('the metered engine is the installed QuickJS plus fuel', () => {
  console.log(execFileSync(process.execPath, [join(root, 'scripts/meter-quickjs.ts'), '--check'], { encoding: 'utf8' }).trim());
});

// Each would run for ever, or for far longer than its limit, if nothing stopped it. Many spend their whole time inside
// one built-in, where QuickJS's own interrupt never fires.
const ENDLESS: Record<string, string> = {
  loop: `for (;;) {}`,
  'loop that catches': `for (;;) { try { for (;;) {} } catch {} }`,
  'array fill': `const hoard = []; for (;;) hoard.push(new Array(1e6).fill(hoard.length));`,
  'array search': `const a = new Array(1e6).fill(1); for (;;) a.includes(2);`,
  'array sort': `const a = Array.from({ length: 2e5 }, (_, i) => (i * 7919) % 200003); for (;;) a.slice().sort();`,
  'byte copy': `const u = new Uint8Array(8 << 20); for (;;) u.copyWithin(0, 1);`,
  'byte set': `const u = new Uint8Array(8 << 20), v = new Uint8Array(8 << 20); for (;;) u.set(v);`,
  'byte fill': `const u = new Uint8Array(8 << 20); for (;;) u.fill(3);`,
  'regular expression': `return String(/^(a+)+$/.test('a'.repeat(40) + 'b'));`,
  'string search': `const s = 'a'.repeat(4e6); for (;;) s.indexOf('b');`,
  'string replace': `const s = 'ab'.repeat(1e5); for (;;) s.replaceAll('a', 'ccc');`,
  'unicode normalise': `const s = '\\u1e9b\\u0323'.repeat(1e5); for (;;) s.normalize('NFKD');`,
  'BigInt square': `let x = 3n; for (;;) x = x * x;`,
  'BigInt print': `const x = (1n << 400000n) - 1n; for (;;) String(x);`,
  JSON: `const o = Array(1e5).fill({ a: 1 }); for (;;) JSON.stringify(o);`,
  maths: `let x = 1.1; for (;;) x = Math.sin(x) * Math.pow(x, 1.3) + Math.exp(x % 3);`,
  'number print': `for (let i = 0; ; i++) String(i / 7);`,
  'number parse': `for (;;) parseFloat('1.2345678901234567e-300');`,
  'error with an endless getter': `throw { get message() { for (;;) {} } };`,
};

for (const [name, body] of Object.entries(ENDLESS)) {
  test(`an endless ${name} runs out of fuel at its limit, and a neighbour plays on`, async () => {
    const [before, attack, after] = await calls([neighbour, call(name, bundle(body)), neighbour]);
    assert.deepEqual(attack.outcome, { ok: false, code: 'cpu', message: "The game's rules ran past their 25 ms time limit and were stopped." });
    assert.ok(attack.ms >= 25 && attack.ms < 60, `used ${attack.ms.toFixed(1)} ms of fuel, with loading and cleaning up`);
    assert.deepEqual([before.outcome, after.outcome], [ANSWER, ANSWER]);
  });
}

test('memory and stack attacks stop at their own limits, and a neighbour plays on', async () => {
  const attacks: [string, string, string][] = [
    ['bytes', `const hoard = []; for (;;) hoard.push(new Uint8Array(1 << 20));`, 'memory'],
    ['string', `let s = 'x'; for (;;) s += s;`, 'memory'],
    ['stack', `const dive = (d) => dive(d + 1) + 1; return String(dive(0));`, 'stack'],
  ];
  for (const [name, body, code] of attacks) {
    const [attack, after] = await calls([call(name, bundle(body), 'x', 1000), neighbour]);
    assert.ok(!attack.outcome.ok);
    assert.equal(attack.outcome.code, code, `${name}: ${attack.outcome.message}`);
    assert.match(attack.outcome.message, code === 'memory' ? /32 MiB memory limit/ : /256 KiB stack limit/);
    assert.deepEqual(after.outcome, ANSWER);
  }
});

test('a bundle that attacks while it loads is stopped too', async () => {
  const [loop, fill, plain, after] = await calls([call('load-loop', `for (;;) {}`), call('load-fill', `for (;;) new Array(1e6).fill(0);`), call('load-none', `1;`), neighbour]);
  assert.ok(!loop.outcome.ok && loop.outcome.code === 'cpu');
  assert.ok(!fill.outcome.ok && fill.outcome.code === 'cpu');
  assert.deepEqual(plain.outcome, { ok: false, code: 'error', message: 'globalThis.__bgc is not a function.' });
  assert.deepEqual(after.outcome, ANSWER);
});

test('a hundred attacks in a row leave the engine working', async () => {
  const kinds = ['array fill', 'loop', 'BigInt square'];
  const results = await calls(Array.from({ length: 100 }, (_, i) => (i % 2 ? neighbour : call(`a${i}`, bundle(ENDLESS[kinds[(i / 2) % 3]])))));
  results.forEach((r, i) => (i % 2 ? assert.deepEqual(r.outcome, ANSWER) : assert.equal(!r.outcome.ok && r.outcome.code, 'cpu')));
});

test('rules see no network, storage, clock, timers, host or modules', async () => {
  const names = ['fetch', 'WebSocket', 'XMLHttpRequest', 'caches', 'crypto', 'navigator', 'process', 'require', 'WebAssembly', 'Worker', 'setTimeout', 'queueMicrotask', 'performance', 'Date', 'console'];
  const [seen, random] = await calls([
    call('globals', bundle(`return JSON.stringify(${JSON.stringify(names)}.filter((n) => typeof globalThis[n] !== 'undefined'));`)),
    call('random', bundle(`return String(Math.random());`)),
  ]);
  assert.deepEqual(seen.outcome, { ok: true, value: '[]' });
  assert.ok(!random.outcome.ok && /Math\.random is not available/.test(random.outcome.message));
});

test('one version cannot see or change what another left behind', async () => {
  const taint = bundle(`globalThis.secret = 'mine'; try { Array.prototype.map = () => 'tainted'; } catch {} try { JSON.parse = null; } catch {} globalThis.Array = null; return 'done';`);
  const look = bundle(`return JSON.stringify([typeof globalThis.secret, [1].map((x) => x + 1), JSON.parse('1')]);`);
  const [, seen] = await calls([call('taint', taint), call('look', look)]);
  assert.deepEqual(seen.outcome, { ok: true, value: '["undefined",[2],1]' });
});

test('admission starts every call from the same state', async () => {
  const count = bundle(`globalThis.n = (globalThis.n ?? 0) + 1; const junk = []; for (let i = 0; i < 1e4; i++) junk.push({ i }); globalThis.junk = junk; if (op === 'loop') for (;;) {} return String(globalThis.n);`);
  const list = Array.from({ length: 1200 }, (_, i) => ({ op: i === 600 ? 'loop' : 'x', argsJson: '{}', cpuMs: 100 }));
  const { results, engines }: { results: Result[]; engines: number } = await post('/fresh', { bundle: count, calls: list });
  assert.equal(engines, 2, 'one engine, and one more after the call that ran out of fuel');
  assert.ok(results.every((r, i) => (i === 600 ? !r.outcome.ok && r.outcome.code === 'cpu' : r.outcome.ok && r.outcome.value === '1')));
});

test('admission pays for every load, however often its realm has to go', async () => {
  // Loading burns a few ms; each call then keeps more than half its memory, so the next one starts on a new engine.
  const greedy = bundle(`globalThis.kept = new Uint8Array(17 << 20); return 'kept';`) + ` for (let i = 0; i < 2e5; i++);`;
  const { results, engines }: { results: Result[]; engines: number } = await post('/fresh', { bundle: greedy, calls: Array(3).fill({ op: 'x', argsJson: '{}', cpuMs: 1000 }) });
  assert.equal(engines, 3);
  const [{ ms: load }] = await calls([call('load', `globalThis.__bgc = () => ''; for (let i = 0; i < 2e5; i++);`)]);
  for (const r of results) assert.ok(r.outcome.ok && r.ms > load * 0.9, `${r.ms.toFixed(2)} ms, and a load alone is ${load.toFixed(2)}`);
});

test('what rules hand back is bounded', async () => {
  const [big, bytes, most, wide, long, notText] = await calls([
    call('big', bundle(`return 'x'.repeat(2 << 20);`), 'x', 1000),
    call('bytes', bundle(`return '\u20ac'.repeat(400_000);`), 'x', 1000),
    call('most', bundle(`return 'x'.repeat(1 << 20);`), 'x', 1000),
    call('wide', bundle(`throw new Array(1e6).fill(0);`), 'x', 1000),
    call('long', bundle(`throw new Error('x'.repeat(1e6));`), 'x', 1000),
    call('number', bundle(`return 42;`)),
  ]);
  for (const r of [big, bytes]) assert.deepEqual(r.outcome, { ok: false, code: 'error', message: "The game's rules returned more than 1 MiB of text." });
  assert.ok(most.outcome.ok && most.outcome.value.length === 1 << 20);
  for (const r of [wide, long]) assert.ok(!r.outcome.ok && r.outcome.message.length < 100, JSON.stringify(r.outcome).slice(0, 200));
  assert.deepEqual(notText.outcome, { ok: false, code: 'error', message: "The game's rules returned number instead of text." });
});

test('a storage failure is retried, told apart from a fault in the rules, and never remembered', async () => {
  const rules = bundle(`return 'played';`);
  const played = { status: 200, value: 'played' };
  assert.deepEqual(await post('/storage', { version: 'blip@1.0.0', failures: 1, rules }), [played, played]);
  assert.deepEqual(await post('/storage', { version: 'down@1.0.0', failures: 3, rules }), [{ status: 503, error: 'The host could not load this game. Try again.', code: 'host' }, played]);
  const stopped = { status: 503, error: 'The host could not load this game. Try again.', code: 'host' };
  assert.deepEqual(await post('/storage', { version: 'engine@1.0.0', failures: 0, rules, noMemory: 1 }), [stopped, played], 'nor is an engine that would not start');
  const missing = { status: 422, error: 'The rules for gone@1.0.0 are missing.', code: 'missing' };
  assert.deepEqual(await post('/storage', { version: 'gone@1.0.0', failures: 0, rules: null }), [missing, missing]);
});

test('a turn of many calls has a limit of its own', async () => {
  const rules = bundle(`let i = 0; while (i < 1e5) i++; return 'moved';`);
  const answers = await post('/storage', { version: 'bots@1.0.0', failures: 0, rules, times: 12, allow: 50 });
  const stopped = answers.findIndex((a: any) => a.status !== 200);
  assert.ok(stopped > 1, `stopped at call ${stopped}`);
  for (const a of answers.slice(stopped)) assert.deepEqual(a, { status: 422, error: "The game's rules took too long over one turn and were stopped.", code: 'turn' });
});

// The hosted host is held to the room's real limits: 25 ms for a move, a view or a status, 1 s for setup and bots. The
// Reference host only records the answers, on a loose limit: its CPU time stretches on a busy machine, and fuel doesn't.
const pool = createSandboxPool({ size: 1 });
after(() => pool.close());
const SLOW = new Set(['setup', 'bot']);

for (const [name, seats] of [['hearts', 4], ['hex', 2], ['terraces', 2], ['go', 2], ['reversi', 2], ['chess', 2], ['xiangqi', 2], ['shogi', 2], ['draughts', 2], ['backgammon', 2], ['spades', 4], ['cribbage', 2], ['loaded-words', 10], ['euchre', 4], ['five-hundred', 4], ['crokinole', 2], ['dominoes', 4], ['oh-hell', 7], ['bridge', 4], ['millrace', 4], ['gin-rummy', 2]] as const) {
  test(`${name} answers every call the same on both hosts`, async () => {
    const rules = Buffer.from((await bundleGame(join(root, 'packages/games', name))).files['rules.js']).toString();
    const recorded: { call: RealmCall; value: string }[] = [];
    const recorder = (fresh: boolean) => async (op: string, args: object) => {
      const argsJson = JSON.stringify(args);
      const value = await pool.run(rules, op, argsJson, { cpuMs: 5000, fresh });
      recorded.push({ call: { digest: name, bundle: rules, op, argsJson, cpuMs: fresh || SLOW.has(op) ? 1000 : 25 }, value });
      return JSON.parse(value);
    };
    const same = (results: Result[]) => {
      results.forEach(({ outcome }, i) => assert.deepEqual(outcome, { ok: true, value: recorded[i].value }, `call ${i}, ${recorded[i].call.op}`));
      return results;
    };

    const run = recorder(false);
    const ids = Array.from({ length: seats }, (_, i) => `s${i}`);
    for (let match = 0, moves = 0; moves < 300; match++) {
      let state = await run('setup', { seats: ids, rngSeed: `m${match}`, options: {} });
      for (;;) {
        const status = await run('status', { state });
        for (const seat of [null, ...ids]) await run('view', { state, seat });
        if (status.outcome || moves >= 300) break;
        const seat = status.activeSeats[moves % status.activeSeats.length];
        const { legalMoves } = await run('view', { state, seat });
        if (moves % 25 === 0) await run('bot', { state, seat, rngSeed: `b${moves}` });
        const res = await run('apply', { state, seat, move: legalMoves[(moves * 7919) % legalMoves.length], rngSeed: `a${moves++}` });
        assert.ok(res.ok, res.error);
        state = res.state;
      }
    }
    const results = same(await calls(recorded.map((r) => r.call)));
    const most = (slow: boolean) => Math.max(...results.filter((_, i) => SLOW.has(recorded[i].call.op) === slow).map((r) => r.ms));
    console.log(`${name}: ${results.length} calls; the dearest used ${most(false).toFixed(1)} of 25 ms, the dearest bot or setup ${most(true).toFixed(0)} of 1000 ms`);

    recorded.length = 0;
    const once = recorder(true);
    const host: GameHost = {
      setup: (seats, rngSeed, options) => once('setup', { seats, rngSeed, options }),
      apply: (state, seat, move, rngSeed) => once('apply', { state, seat, move, rngSeed }),
      view: (state, seat) => once('view', { state, seat }),
      status: (state) => once('status', { state }),
      bot: (state, seat, rngSeed) => once('bot', { state, seat, rngSeed }),
      abandon: (state, seat) => once('abandon', { state, seat }),
      secretAudiences: (state) => once('secretAudiences', { state }),
      secrets: (state, seat) => once('secrets', { state, seat }),
    };
    assert.deepEqual((await admit(host, ids, { matches: 1, moves: 20 })).problems, []);
    same((await post('/fresh', { bundle: rules, calls: recorded.map((r) => r.call) })).results);
  });
}

test('Chess stays inside its limits with 218 moves to choose from, and on Hard in the busiest positions', async () => {
  const bundled = Buffer.from((await bundleGame(join(root, 'packages/games/chess'))).files['rules.js']).toString();
  const at = (rows: string, castling = '') => {
    const cells = [...rows.replaceAll('/', '').replace(/\d/g, (n) => '.'.repeat(Number(n)))].map((c, i) => (c === '.' ? null : `${c}${'abcdefgh'[i % 8]}${8 - (i >> 3)}`));
    return { board: { w: 8, h: 8, cells }, seats: ['s0', 's1'], toMove: 's0', castling, passing: null, quiet: 0, ply: 40, taken: [], offer: null, offers: { s0: 0, s1: 0 }, positions: [1], end: null };
  };
  const ask = (state: object, op: string, args: object = {}): RealmCall => ({ digest: 'chess', bundle: bundled, op, argsJson: JSON.stringify({ state, seat: 's0', rngSeed: 'x', ...args }), cpuMs: op === 'bot' ? 1000 : 25 });
  const most = at('R6R/3Q4/1Q4Q1/4Q3/2Q4Q/Q4Q2/pp1Q4/kBNN1KB1');
  // The hosted host gives loading the rules a budget of its own, so a first call pays for it here.
  const [, view] = await calls([{ ...ask(most, 'status'), cpuMs: 1000 }, ask(most, 'view')]);
  assert.ok(view.outcome.ok);
  const { legalMoves } = JSON.parse(view.outcome.value);
  assert.equal(legalMoves.filter((m: any) => m.kind === 'move').length, 218);
  const played = await calls([legalMoves[0], legalMoves[217]].map((move) => ask(most, 'apply', { move })));
  const busy = [most, at('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR', 'KQkq'), at('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R', 'KQkq'), at('3qk3/1q4q1/8/2q2q2/2Q2Q2/8/1Q4Q1/3QK3')];
  const thought = await calls(busy.map((state) => ask(state, 'bot', { difficulty: 'hard' })));
  for (const r of [...played, ...thought]) assert.ok(r.outcome.ok, JSON.stringify(r.outcome));
  console.log(`218 moves: a view used ${view.ms.toFixed(1)} and a move ${Math.max(...played.map((r) => r.ms)).toFixed(1)} of 25 ms; Hard used at most ${Math.max(...thought.map((r) => r.ms)).toFixed(0)} of 1000 ms`);
});

test('Shogi stays inside its limits with 593 moves to choose from, and on Hard in the busiest positions', async () => {
  const bundled = Buffer.from((await bundleGame(join(root, 'packages/games/shogi'))).files['rules.js']).toString();
  /** A state from a position in SFEN. Every piece is named by its place in the list, which is all the rules need. */
  const at = (sfen: string) => {
    const [rows, turn, held] = sfen.split(' ');
    let n = 0;
    const named = (man: string) => `${man}${(n % 9) + 1}${'abcdefghi'[Math.floor(n++ / 9)]}`;
    const board = [...rows.replaceAll('/', '').matchAll(/\d|\+?[a-zA-Z]/g)].flatMap(([t]) => (/\d/.test(t) ? Array(Number(t)).fill(null) : [named(t)]));
    const hands: string[][] = [[], []];
    for (const [, count, letter] of held.matchAll(/(\d*)([a-zA-Z])/g)) for (let k = 0; k < Number(count || 1); k++) hands[letter > 'Z' ? 1 : 0].push(named(letter));
    const side = Number(turn === 'w');
    return { seat: `s${side}`, state: { signs: 'characters', board, hands, seats: ['s0', 's1'], toMove: `s${side}`, ply: 200 + side, positions: Array.from({ length: 201 + side }, (_, i) => i + 9e15), checks: '0'.repeat(201 + side), end: null } };
  };
  const ask = (where: object, op: string, args: object = {}): RealmCall => ({ digest: 'shogi', bundle: bundled, op, argsJson: JSON.stringify({ rngSeed: 'x', ...where, ...args }), cpuMs: op === 'bot' ? 1000 : 25 });
  // The most moves any position is known to have.
  const most = at('R8/2K1S1SSk/4B4/9/9/9/9/9/1L1L1L3 b RBGSNLP3g3n17p 1');
  const [, view] = await calls([{ ...ask(most, 'status'), cpuMs: 1000 }, ask(most, 'view')]);
  assert.ok(view.outcome.ok, JSON.stringify(view.outcome));
  const { legalMoves } = JSON.parse(view.outcome.value);
  assert.equal(legalMoves.filter((m: any) => m.kind !== 'resign').length, 593);
  const played = await calls([legalMoves[0], legalMoves[592]].map((move) => ask(most, 'apply', { move })));
  const busy = [
    most, at('lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1'), at('l6nl/5+P1gk/2np1S3/p1p4Pp/3P2Sp1/1PPb2P1P/P5GS1/R8/LN4bKL w RGgsn5p 1'),
    at('ln1gk1snl/1r1s1gb2/p1pppp1pp/1p4p2/9/2P6/PPSPPPP1P/1BG4R1/LN2KGSNL b Pp 1'), at('4k4/9/4p4/9/9/9/4P4/9/4K4 b 2R2B4G4S4N4L16P 1'),
  ];
  const thought = await calls(busy.map((where) => ask(where, 'bot', { difficulty: 'hard' })));
  for (const r of [...played, ...thought]) assert.ok(r.outcome.ok, JSON.stringify(r.outcome).slice(0, 300));
  console.log(`593 moves: a view used ${view.ms.toFixed(1)} and a move ${Math.max(...played.map((r) => r.ms)).toFixed(1)} of 25 ms; Hard used ${thought.map((r) => r.ms.toFixed(0)).join(', ')} of 1000 ms`);
});

test('Chinese Chess stays inside its limits in the fullest positions, with a history that repeats, and on Hard in the busiest', async () => {
  const bundled = Buffer.from((await bundleGame(join(root, 'packages/games/xiangqi'))).files['rules.js']).toString();
  const { default: game } = await import('../../games/xiangqi/src/index.ts');
  const { fromFen } = await import('../../games/xiangqi/src/board.ts');
  const seats = ['s0', 's1'];
  /** `ply` moves in, with a long history behind it. */
  const at = (fen: string, ply = 100) => {
    let n = 0;
    const cells = [...fen.split(' ')[0].replaceAll('/', '').replace(/\d/g, (d) => '.'.repeat(Number(d)))].map((c) => (n++, c === '.' ? null : `${c}${'abcdefghi'[(n - 1) % 9]}${10 - Math.floor((n - 1) / 9)}`));
    // Eight of the moves lead to a position that has come up often already, so each has to be judged.
    const b = fromFen(fen);
    const again = b.legal().filter((m) => !b.at[m >> 8]).slice(0, 8).map((m) => (b.play(m), [b.key, b.back()][0]));
    const positions = Array.from({ length: 99 }, (_, i) => (i % 2 ? again[(i >> 1) % 8]! : i + 9e15));
    return { ...(game.setup({ seats, rng: createRng('at') }) as object), board: { w: 9, h: 10, cells }, ply, quiet: 98, positions, did: positions.map((_, i) => (i % 2 ? 'ra10 hb10' : '')) };
  };
  const ask = (state: object, op: string, args: object = {}): RealmCall => ({ digest: 'xiangqi', bundle: bundled, op, argsJson: JSON.stringify({ state, seat: 's0', rngSeed: 'x', ...args }), cpuMs: op === 'bot' ? 1000 : 25 });
  // Every man still on the board, and out in the open, where they have the most to do.
  const full = ['rheagaehr/9/1c5c1/s1s1s1s1s/9/9/S1S1S1S1S/1C5C1/9/RHEAGAEHR w', '2e1gae2/4a4/1ch1c1h2/s1s1s1s1s/r7r/2S3S2/S3S3S/1C1CH1H2/4A4/R1E1GAE1R w', '3ag4/4a4/4e4/2R2R3/2H1S1H2/2C1C4/2r2r3/2h1s1h2/2c1c4/3AGA3 w'].map((f) => at(f));
  const [, ...views] = await calls([{ ...ask(full[0], 'status'), cpuMs: 1000 }, ...full.map((s) => ask(s, 'view'))]);
  for (const v of views) assert.ok(v.outcome.ok, JSON.stringify(v.outcome).slice(0, 300));
  const moves = views.map((v) => JSON.parse((v.outcome as { value: string }).value).legalMoves.filter((m: any) => m.kind === 'move'));
  const played = await calls(full.flatMap((s, i) => [0, moves[i].length >> 1, moves[i].length - 1].map((k) => ask(s, 'apply', { move: moves[i][k] }))));
  const thought = await calls(full.map((s) => ask({ ...s, quiet: 0, positions: s.positions.slice(-1), did: [''] }, 'bot', { difficulty: 'hard' })));
  for (const r of [...played, ...thought]) assert.ok(r.outcome.ok, JSON.stringify(r.outcome).slice(0, 300));
  const most = (list: { ms: number }[]) => Math.max(...list.map((r) => r.ms));
  console.log(`${moves.map((m) => m.length).join(', ')} moves: a view used ${most(views).toFixed(1)} and a move ${most(played).toFixed(1)} of 25 ms; Hard used ${thought.map((r) => r.ms.toFixed(0)).join(', ')} of 1000 ms`);
});

test('the hard Dominoes bot thinks well inside the hosted limit with every set, and the longest hand has time to be shown', async () => {
  const rules = Buffer.from((await bundleGame(join(root, 'packages/games/dominoes'))).files['rules.js']).toString();
  const { default: game } = await import('../../games/dominoes/src/index.ts');
  const list: RealmCall[] = [];
  const ask = (op: string, args: object, cpuMs: number) => list.push({ digest: 'dominoes-hard', bundle: rules, op, argsJson: JSON.stringify(args), cpuMs });
  for (const [n, options] of [[2, { rules: 'draw', nine: true }], [2, { rules: 'fives', nine: false }], [4, { rules: 'fives', nine: true }], [4, { rules: 'draw', nine: true, pairs: true }]] as const) {
    const seats = Array.from({ length: n }, (_, i) => `s${i}`);
    const rng = createRng(`cost:${JSON.stringify(options)}`);
    let state = game.setup({ seats, rng, options: { target: 250, ...options } });
    for (let k = 0; k < 60 && !game.outcome(state); k++) {
      const seat = game.activeSeats(state)[0];
      const legal = game.getLegalMoves(state, seat);
      if (legal.length > 1) ask('bot', { state, seat, rngSeed: `b${k}`, difficulty: 'hard' }, 1000);
      ask('view', { state, seat }, 25);
      const res = game.applyMove(state, seat, legal[k % legal.length], rng);
      assert.ok(res.ok);
      state = res.state;
    }
  }
  const results = await calls(list);
  results.forEach((r, i) => assert.ok(r.outcome.ok, `${list[i].op}: ${JSON.stringify(r.outcome).slice(0, 200)}`));
  // The first call also reads the bundle in.
  const most = (op: string) => Math.max(...results.filter((_, i) => i > 1 && list[i].op === op).map((r) => r.ms));
  console.log(`the hard Dominoes bot used ${most('bot').toFixed(0)} of 1000 ms at most, a view ${most('view').toFixed(1)} of 25`);
  assert.ok(most('bot') < 700 && most('view') < 10);
});

test('Gin rummy has time for the hands with the most ways to meld, and Hard thinks well inside the hosted limit', async () => {
  const rules = Buffer.from((await bundleGame(join(root, 'packages/games/gin-rummy'))).files['rules.js']).toString();
  const { default: game } = await import('../../games/gin-rummy/src/index.ts');
  const list: RealmCall[] = [];
  const ask = (op: string, args: object) => list.push({ digest: 'gin-rummy-hard', bundle: rules, op, argsJson: JSON.stringify({ rngSeed: 'x', ...args }), cpuMs: op === 'bot' ? 1000 : 25 });
  // One long run, blocks where sets and runs fight over the same cards, and whole hands as they are played.
  const HANDS = ['AC 2C 3C 4C 5C 6C 7C 8C 9C 10C JC', '3C 3D 3H 3S 4C 4D 4H 4S 5C 5D 5H', 'AC AD AH 2C 2D 2H 3C 3D 3H 4C 4D', 'AC AD AH AS 2C 2D 2H 2S 3C 3D KS'].map((h) => h.split(' '));
  const base = game.setup({ seats: ['s0', 's1'], rng: createRng('cost') });
  ask('status', { state: base });
  for (const mine of HANDS) {
    const rest = Object.values(base.zones).flat().filter((c) => !mine.includes(c));
    // The other player's hand has as many ways as this one where the pack allows.
    const theirs = rest.sort((a, b) => parseInt(a) - parseInt(b) || a.localeCompare(b)).slice(0, 10);
    const [pile, stock] = [rest.slice(10, 13), rest.slice(13)];
    const turns = [{ seat: 's1', offered: null, took: false, threw: pile[0] }];
    const held = { ...base, phase: 'discard' as const, turn: 's0', turns, zones: { ...base.zones, 'hand:s0': mine, 'hand:s1': theirs, pile, stock } };
    const waiting = { ...held, phase: 'draw' as const, zones: { ...held.zones, 'hand:s0': mine.slice(0, 10), stock: [...stock, mine[10]] } };
    for (const state of [held, waiting]) {
      ask('view', { state, seat: 's0' });
      ask('bot', { state, seat: 's0', difficulty: 'hard' });
    }
    for (const card of [mine[0], mine[10]]) {
      ask('apply', { state: held, seat: 's0', move: { kind: 'knock', card } });
      const res = game.applyMove(held, 's0', { kind: 'knock', card }, createRng('x'));
      if (res.ok && res.state.phase === 'layoff') {
        ask('bot', { state: res.state, seat: 's1', difficulty: 'hard' });
        ask('apply', { state: res.state, seat: 's1', move: { kind: 'done' } });
      }
    }
  }
  for (let k = 0, state = base, rng = createRng('cost'); k < 80 && !game.outcome(state); k++) {
    const seat = game.activeSeats(state)[0];
    if (game.getLegalMoves(state, seat).length > 1) ask('bot', { state, seat, difficulty: 'hard' });
    ask('view', { state, seat });
    const res = game.applyMove(state, seat, game.computeBotMove(state, seat, rng, 'normal'), rng);
    assert.ok(res.ok);
    state = res.state;
  }
  const results = await calls(list);
  results.forEach((r, i) => assert.ok(r.outcome.ok, `${list[i].op}: ${JSON.stringify(r.outcome).slice(0, 200)}`));
  const most = (op: string) => Math.max(...results.filter((_, i) => i > 1 && list[i].op === op).map((r) => r.ms));
  console.log(`the hard Gin rummy bot used ${most('bot').toFixed(0)} of 1000 ms at most, a view ${most('view').toFixed(1)} and a move ${most('apply').toFixed(1)} of 25`);
  assert.ok(most('bot') < 700 && most('view') < 12 && most('apply') < 12);
});

test('no roll of Backgammon has more ways to play it than the hosted limit has time for', async () => {
  const rules = Buffer.from((await bundleGame(join(root, 'packages/games/backgammon'))).files['rules.js']).toString();
  const men = (points: number[]) => {
    const at: number[][] = Array.from({ length: 26 }, () => []);
    points.forEach((point, id) => at[point].push(id));
    return at;
  };
  // Double 1s with every checker by itself can be played in 2,140 ways, and without a few of them in 1,059, near the 1,200 one move may have.
  const spread = [3, 4, 5, 7, 8, 10, 11, 13, 14, 16, 17, 19, 20, 22, 23];
  const under = [3, 3, 3, 3, ...spread.slice(3, 14)];
  const die = (value: number) => ({ sides: 6, value, kept: false, rolls: 1 });
  const base = { seats: ['s0', 's1'], length: 1, score: [0, 0], game: 1, phase: 'move', turn: 0, cube: null, doubling: false, crawford: 'to come', passed: [], ready: [false, false], last: null, dice: [[die(1), die(1)], [die(1), die(1)]] };
  const ask = async (op: string, args: object, cpuMs = 25) => {
    const [{ outcome, ms }] = await calls([{ digest: 'backgammon', bundle: rules, op, argsJson: JSON.stringify(args), cpuMs }]);
    assert.ok(outcome.ok, `${op}: ${outcome.ok || outcome.message}`);
    return { value: JSON.parse(outcome.value), ms };
  };
  await ask('status', { state: { ...base, men: [men(spread), men(Array(15).fill(1))] } });
  for (const [name, points, half] of [['played in halves', spread, 1], ['at once', under, undefined]] as const) {
    let state: any = { ...base, men: [men([...points]), men(Array(15).fill(1))], ...(half ? { half } : {}) };
    const most = { view: 0, apply: 0, bot: 0 };
    let ways = 0;
    do {
      const seen = await ask('view', { state, seat: 's0' });
      ways = Math.max(ways, seen.value.legalMoves.length);
      const bot = await ask('bot', { state, seat: 's0', rngSeed: 'b', difficulty: 'hard' }, 1000);
      const done = await ask('apply', { state, seat: 's0', move: seen.value.legalMoves.at(-1), rngSeed: 'a' });
      assert.ok(done.value.ok, done.value.error);
      most.view = Math.max(most.view, seen.ms);
      most.bot = Math.max(most.bot, bot.ms);
      most.apply = Math.max(most.apply, done.ms);
      state = done.value.state;
    } while (state.half);
    console.log(`${name}: ${ways} ways, view ${most.view.toFixed(1)} and apply ${most.apply.toFixed(1)} of 25 ms, bot ${most.bot.toFixed(0)} of 1000 ms`);
  }
});
