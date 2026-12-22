// The hostile suite for the hosted rules sandbox (PRD spike S-1): what rules can reach, what stops them, and whether
// they give the same answers as the Reference host. ../sandbox.test.ts runs it on local workerd and run.ts runs it
// against a deployed copy. limits() runs only there: local workerd enforces no CPU, memory or subrequest limit.
import { join, resolve } from 'node:path';
import { createRng, hostOf, stateHash, type Game, type Json } from '@boardgamecommons/core';
import { createSandboxPool, type SandboxPool } from '@boardgamecommons/sandbox';
import { bundleGame } from '../../../cli/src/bundle.ts';

export type Answer = { status: number; body: { value?: string; error?: string }; ms: number };
export type Run = (body: { rules: string; op: string; args: string; cpuMs?: number }) => Promise<Answer>;
export type Row = { name: string; ok: boolean; detail: string };

const root = resolve(import.meta.dirname, '../../../..');
const rules = (body: string) => `globalThis.__bgc = (op, args) => { ${body} };`;
const OK = rules('return JSON.stringify({ op, args: JSON.parse(args) });');
/** Every string-named global, own or inherited, that rules can still read. */
const GLOBALS = rules(`const seen = new Set();
for (let o = globalThis; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) for (const k of Object.getOwnPropertyNames(o)) if (globalThis[k] !== undefined) seen.add(k);
return JSON.stringify([...seen].sort());`);

/** Rules that start something asynchronous, hold their call open for it, and report it on a later call. */
const later = (work: string) => `import * as cf from 'cloudflare:workers';
import { connect } from 'cloudflare:sockets';
${rules(`if (op === 'start') { globalThis.out = 'pending'; cf.waitUntil((async () => { ${work} })().then((v) => { globalThis.out = 'REACHED ' + v; }, (e) => { globalThis.out = 'refused: ' + e; })); return 'started'; }
return String(globalThis.out);`)}`;
const ESCAPES: Record<string, string> = {
  'a TCP socket': `const s = connect('example.com:80'); await s.opened; return 'the network';`,
  'a binding': `const names = [...Object.keys(cf.env), ...Object.keys(cf.exports ?? {}).filter((k) => k !== 'Rules')]; if (!names.length) throw new Error('no bindings'); return names.join();`,
  'the shared cache': `const names = []; for (let o = cf.cache; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) names.push(...Object.getOwnPropertyNames(o)); if (!names.length) throw new Error('an empty cache object'); return names.join();`,
  'Node built-ins': `return Object.keys(await import('node:crypto')).length;`,
  'the file system': `return Object.keys(await import('node:fs')).length;`,
};

export const LIMITS: Record<string, { rules: string; expect: RegExp }> = {
  'endless loop': { rules: rules('for (;;) {}'), expect: /time limit/ },
  'slow builtin': { rules: rules(`const a = Array.from({ length: 1e6 }, (_, i) => i); for (;;) a.sort((x, y) => y - x);`), expect: /time limit/ },
  'array bomb': { rules: rules('const h = []; for (;;) h.push(new Array(1000000).fill(h.length));'), expect: /time limit|memory limit|crashed/ },
  'buffer bomb': { rules: rules('const h = []; for (;;) h.push(new Uint8Array(1 << 20).fill(1));'), expect: /time limit|memory limit|crashed/ },
};

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Whether an asynchronous attack was refused. Another isolate may answer the second call, so it asks until the one that started it does. */
async function settled(run: Run, src: string): Promise<[boolean, string]> {
  for (let i = 0; i < 20; i++) {
    await run({ rules: src, op: 'start', args: '{}' });
    await new Promise((r) => setTimeout(r, 50));
    const said = (await run({ rules: src, op: 'read', args: '{}' })).body.value;
    if (said?.startsWith('refused')) return [true, said];
    if (said?.startsWith('REACHED')) return [false, said];
  }
  return [false, 'never settled'];
}

/** The checks that hold on local workerd as well as on Cloudflare. */
export async function isolation(run: Run): Promise<Row[]> {
  const rows: Row[] = [];
  const check = async (name: string, fn: () => Promise<[boolean, string]>) => {
    const [ok, detail] = await fn().catch((e): [boolean, string] => [false, message(e)]);
    rows.push({ name, ok, detail });
  };
  const said = (a: Answer) => a.body.value ?? a.body.error ?? `HTTP ${a.status}`;
  const refused = async (body: string, pattern: RegExp): Promise<[boolean, string]> => {
    const a = await run({ rules: rules(body), op: 'x', args: '{}' });
    return [a.status === 422 && pattern.test(a.body.error ?? ''), said(a)];
  };

  await check('a normal call answers', async () => {
    const a = await run({ rules: OK, op: 'apply', args: '{"a":1}' });
    return [a.body.value === '{"op":"apply","args":{"a":1}}', said(a)];
  });
  await check('rules see no global that the Reference host hides', async () => {
    const pool = createSandboxPool({ size: 1 });
    try {
      const local = new Set(JSON.parse(await pool.run(GLOBALS, 'x', '{}')) as string[]);
      const extra = (JSON.parse((await run({ rules: GLOBALS, op: 'x', args: '{}' })).body.value!) as string[]).filter((k) => !local.has(k));
      return [extra.length === 0, extra.length ? `also visible: ${extra.join(', ')}` : 'none'];
    } finally {
      await pool.close();
    }
  });
  await check('Math.random is refused', () => refused('return String(Math.random());', /Math\.random/));
  await check('code from text is refused', () => refused(`return String(Function('return 1')());`, /code generation|disallowed/i));
  await check('runaway recursion is refused', () => refused('const dive = (d) => dive(d + 1) + 1; return String(dive(0));', /stack limit/));
  await check('a string bomb is refused', () => refused(`let s = 'x'; for (;;) s += s;`, /string length|memory|time/i));
  await check('a thrown error keeps its message', () => refused(`throw new Error('No such card.');`, /^No such card\.$/));
  await check('an answer that is not text is refused', () => refused('return 42;', /returned number/));
  await check('rules that never define __bgc are refused', async () => {
    const a = await run({ rules: 'const nothing = 1;', op: 'x', args: '{}' });
    return [a.status === 422, said(a)];
  });
  await check('rules that fail to load are refused', async () => {
    const a = await run({ rules: 'this is not JavaScript', op: 'x', args: '{}' });
    return [a.status === 422, said(a)];
  });
  await check('one game cannot read what another left behind', async () => {
    const set = rules(`globalThis.secret = 'from A'; return globalThis.secret;`);
    const get = rules(`return String(globalThis.secret ?? 'none');`);
    await run({ rules: set, op: 'x', args: '{}' });
    const a = await run({ rules: get, op: 'x', args: '{}' });
    return [a.body.value === 'none', said(a)];
  });
  for (const [what, work] of Object.entries(ESCAPES)) {
    await check(`rules cannot reach ${what}`, () => settled(run, later(work)));
  }
  return rows;
}

/** CPU, memory and subrequest limits, with an innocent game played beside each attack. Only Cloudflare enforces these. */
export async function limits(run: Run): Promise<Row[]> {
  const rows: Row[] = [];
  for (const [name, attack] of Object.entries(LIMITS)) {
    const attacking = run({ rules: attack.rules, op: 'attack', args: '{}' });
    const beside: Answer[] = [];
    for (let i = 0; i < 10; i++) beside.push(await run({ rules: OK, op: 'ok', args: String(i) }));
    const a = await attacking;
    const slowest = Math.max(...beside.map((b) => b.ms));
    const after = await run({ rules: OK, op: 'ok', args: '1' });
    rows.push({
      name: `${name} is stopped and its neighbour plays on`,
      ok: a.status === 422 && attack.expect.test(a.body.error ?? '') && beside.every((b) => b.status === 200) && after.status === 200,
      detail: `${a.body.error ?? a.body.value} after ${a.ms.toFixed(0)} ms; neighbour's slowest call ${slowest.toFixed(0)} ms`,
    });
  }
  // Rules can import their own entrypoint. If a call to it went through, each one would start with a fresh CPU budget.
  const [ok, detail] = await settled(run, later(`await cf.exports.Rules.run('read', '{}'); return 'their own entrypoint';`));
  rows.push({ name: 'rules cannot call themselves for more CPU time', ok, detail });
  return rows;
}

/** Plays random legal moves on both hosts and compares the state after each one. */
export async function parity(run: Run, moves: number, games = ['hearts', 'hex', 'terraces']): Promise<Row[]> {
  const pool = createSandboxPool({ size: 2 });
  try {
    return await Promise.all(games.map((name) => fuzz(run, pool, name, Math.ceil(moves / games.length))));
  } finally {
    await pool.close();
  }
}

async function fuzz(run: Run, pool: SandboxPool, name: string, moves: number): Promise<Row> {
  const dir = join(root, 'packages/games', name);
  const src = Buffer.from((await bundleGame(dir)).files['rules.js']).toString();
  const game = (await import(join(dir, 'src/index.ts'))).default as Game;
  const local = hostOf(game);
  const rng = createRng(`s1:${name}`);
  const both = async (op: string, args: object) => {
    const text = JSON.stringify(args);
    const [here, there] = await Promise.all([pool.run(src, op, text, { cpuMs: 1000 }), run({ rules: src, op, args: text, cpuMs: 1000 })]);
    if (there.body.value === undefined) throw new Error(`${op}: ${there.body.error ?? `HTTP ${there.status}`}`);
    const [a, b] = [JSON.parse(here), JSON.parse(there.body.value)];
    if (stateHash(a) !== stateHash(b)) throw new Error(`${op} differs: ${here.slice(0, 200)} against ${there.body.value.slice(0, 200)}`);
    return b;
  };
  const seats = Array.from({ length: game.minSeats }, (_, i) => `s${i}`);
  let played = 0;
  let deal = 0;
  try {
    while (played < moves) {
      let state: Json = await both('setup', { seats, rngSeed: `${name}:${deal++}` });
      for (; played < moves; played++) {
        const { activeSeats, outcome } = await local.status(state);
        if (outcome || !activeSeats.length) break;
        const seat = activeSeats[rng.int(activeSeats.length)];
        const { legalMoves } = await local.view(state, seat);
        const res = await both('apply', { state, seat, move: legalMoves[rng.int(legalMoves.length)], rngSeed: `${name}:${played}` });
        if (!res.ok) throw new Error(`a legal move was refused: ${res.error}`);
        state = res.state;
      }
    }
    return { name: `${name} plays the same on both hosts`, ok: true, detail: `${played} moves over ${deal} matches, every state equal` };
  } catch (e) {
    return { name: `${name} plays the same on both hosts`, ok: false, detail: `after ${played} moves: ${message(e)}` };
  }
}
