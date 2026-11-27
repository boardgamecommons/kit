#!/usr/bin/env node
// boardfolk: the creator CLI. Commands: sim, bots, fuzz, push, init.
import { parseArgs } from 'node:util';
import { bundleGame } from './bundle.ts';
import { init } from './init.ts';
import { loadGame } from './load.ts';
import { bots, fuzz, sim } from './play.ts';

const [command, ...rest] = process.argv.slice(2);
const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};

const parsed = (() => {
  try {
    return parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        json: { type: 'boolean' },
        registry: { type: 'string' },
        seed: { type: 'string' },
        seats: { type: 'string' },
        matches: { type: 'string' },
        bot: { type: 'string' },
        seeds: { type: 'string' },
        template: { type: 'string' },
      },
    });
  } catch (e) {
    return fail(`${(e as Error).message.split(/\.\s/)[0].replace(/\.$/, '')}.`);
  }
})();
const { values, positionals } = parsed;

const out = (value: object, text: string) => console.log(values.json ? JSON.stringify(value) : text);
const count = (option: 'seats' | 'matches' | 'seeds', fallback?: number): number | undefined => {
  const raw = values[option];
  if (raw === undefined) return fallback;
  if (!/^[1-9]\d*$/.test(raw)) fail(`--${option} must be a whole number above zero, not "${raw}".`);
  return Number(raw);
};

async function push() {
  const dir = positionals[0] ?? fail('Usage: boardfolk push <game folder> [--registry <url>]');
  const registry = values.registry ?? process.env.BOARDFOLK_REGISTRY_URL ?? fail('Give --registry <url> or set BOARDFOLK_REGISTRY_URL.');
  const { manifest, files } = await bundleGame(dir);
  const game = await loadGame(dir);
  const body = { manifest: { ...manifest, minSeats: game.minSeats, maxSeats: game.maxSeats }, files: Object.fromEntries(Object.entries(files).map(([p, b]) => [p, Buffer.from(b).toString('base64')])) };
  const res = await fetch(`${registry}/api/v1/publish`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const reply = await res.json().catch(() => ({ error: `The registry answered ${res.status}.` }));
  if (!res.ok) fail(reply.error ?? `Push failed with ${res.status}.`);
  out(reply, `Published ${reply.versionId}\nShare this private link with your testers: ${reply.link}`);
}

async function simCommand() {
  const result = await sim(await loadGame(positionals[0]), values.seed ?? '0', count('seats'));
  out(result, `${result.moves} moves, winners ${result.outcome.winners.join(', ') || 'none'}, final state ${result.hash}`);
}

async function botsCommand() {
  if (values.bot !== undefined && values.bot !== 'random' && values.bot !== 'mcts') fail(`--bot must be random or mcts, not "${values.bot}".`);
  const { result, problems } = await bots(await loadGame(positionals[0]), count('matches', 1)!, values.bot as 'random' | 'mcts' | undefined, count('seats'));
  for (const p of problems.slice(0, 5)) console.error(p);
  out(result, `${result.completed} of ${result.matches} matches finished, ${result.deadlocks} deadlocks, ${result.ms} ms`);
  if (result.deadlocks) process.exitCode = 1;
}

async function fuzzCommand() {
  const { result, notes } = await fuzz(await loadGame(positionals[0]), count('seeds', 20)!, count('seats'));
  for (const n of notes.slice(0, 10)) console.error(n);
  out(result, `${result.leaks} leaks, ${result.nondeterministic} nondeterministic runs`);
  if (result.leaks || result.nondeterministic) process.exitCode = 1;
}

async function initCommand() {
  const { dir, cards } = await init(positionals[0], values.template);
  out({ dir, cards }, `Made ${dir} with ${cards} cards. Next: boardfolk fuzz ${positionals[0]}, then boardfolk push ${positionals[0]} --registry <url>`);
}

const commands: Record<string, () => Promise<void>> = { sim: simCommand, bots: botsCommand, fuzz: fuzzCommand, push, init: initCommand };
const run = commands[command] ?? (() => fail(command ? `There is no command "${command}". Use one of: ${Object.keys(commands).join(', ')}.` : `Usage: boardfolk <${Object.keys(commands).join('|')}> ...`));
await run().catch((e: Error) => fail(e.message));
