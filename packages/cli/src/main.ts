#!/usr/bin/env node
// bgc: the creator CLI. Commands: sim, bots, fuzz, replay, push, dev, init, rules, tutorial, host.
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { bundleGame, checkRulesRandomness } from './bundle.ts';
import { init } from './init.ts';
import { gameDir, loadGame } from './load.ts';
import { bots, fuzz, parseOptions, replayTable, seatsFor, sim } from './play.ts';
import { checkRules, lockRules } from './rules.ts';
import { checkGameTutorial, draftTutorial, readTutorial, showTutorial } from './tutorial.ts';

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
        csv: { type: 'string' },
        option: { type: 'string', multiple: true },
        step: { type: 'string' },
      },
    });
  } catch (e) {
    return fail(`${(e as Error).message.split(/\.\s/)[0].replace(/\.$/, '')}.`);
  }
})();
const { values, positionals } = parsed;

const out = (value: object, text: string) => console.log(values.json ? JSON.stringify(value) : text);
const count = (option: 'seats' | 'matches' | 'seeds' | 'step', fallback?: number): number | undefined => {
  const raw = values[option];
  if (raw === undefined) return fallback;
  if (!/^[1-9]\d*$/.test(raw)) fail(`--${option} must be a whole number above zero, not "${raw}".`);
  return Number(raw);
};

async function publish(dir: string, registry: string) {
  // Games with a rules.json publish only once it is locked and unchanged; P0 games without one still push.
  if (existsSync(join(dir, 'rules.json'))) {
    const rules = checkRules(dir);
    if (!rules.ok) throw new Error(`Fix rules.json before you push. ${rules.problems.join(' ')}`);
  }
  const { manifest, files } = await bundleGame(dir);
  const game = await loadGame(dir);
  const tutorial = readTutorial(dir);
  if (tutorial !== null) {
    const lesson = await checkGameTutorial(game, tutorial);
    if (!lesson.ok) throw new Error(`Fix tutorial.json before you push. ${lesson.problems.join(' ')}`);
  }
  const body = { manifest: { ...manifest, minSeats: game.minSeats, maxSeats: game.maxSeats, options: game.options }, files: Object.fromEntries(Object.entries(files).map(([p, b]) => [p, Buffer.from(b).toString('base64')])) };
  // A hosted host needs the Designer's publish token (ticket 63); the Reference host needs none.
  const auth: Record<string, string> = process.env.BGC_TOKEN ? { authorization: `Bearer ${process.env.BGC_TOKEN}` } : {};
  const res = await fetch(`${registry}/api/v1/publish`, { method: 'POST', headers: { 'content-type': 'application/json', ...auth }, body: JSON.stringify(body) });
  const reply = await res.json().catch(() => ({ error: `The registry answered ${res.status}.` }));
  // Throws, not fail(): dev must stop its host before the process ends.
  if (!res.ok) throw new Error(reply.error ?? `Push failed with ${res.status}.`);
  return reply;
}

async function push() {
  const dir = positionals[0] ?? fail('Usage: bgc push <game folder> [--registry <url>]');
  const registry = values.registry ?? process.env.BGC_REGISTRY_URL ?? fail('Give --registry <url> or set BGC_REGISTRY_URL.');
  const reply = await publish(dir, registry);
  out(reply, `Published ${reply.versionId}\nShare this private link with your testers: ${reply.link}`);
}

// Reference host, push, a table with bots in every seat but the first, then wait for Ctrl-C.
async function dev() {
  const dir = positionals[0] ?? fail('Usage: bgc dev <game folder> [--seats n]');
  const game = await loadGame(dir);
  const seats = seatsFor(game, count('seats', game.minSeats)).length;
  const options = parseOptions(game, values.option, seats);
  const dataDir = mkdtempSync(join(tmpdir(), 'bgc-dev-'));
  process.on('exit', () => rmSync(dataDir, { recursive: true, force: true }));
  // Loaded here: miniflare is slow to import and only dev needs it.
  const { startStack } = await import('@boardgamecommons/runtime');
  const stack = await startStack({ dataDir });
  // Miniflare's own SIGINT handler kills the workers and exits 130 (the Ctrl-C code), so SIGINT only needs the folder cleaned up.
  process.on('SIGTERM', () => void stack.stop().finally(() => process.exit(0)));
  try {
    const { linkToken } = await publish(dir, stack.apiUrl);
    const res = await fetch(`${stack.apiUrl}/api/v1/tables`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ linkToken, seats, bots: Array.from({ length: seats - 1 }, (_, i) => i + 1), options }) });
    const table = await res.json();
    if (!res.ok) throw new Error(table.error ?? `The host answered ${res.status}.`);
    const learnUrl = readTutorial(dir) === null ? undefined : `${stack.shellUrl}/g/${linkToken}/learn`;
    const studioUrl = `${stack.shellUrl}/g/${linkToken}?local`;
    out({ tableUrl: table.joinUrl, studioUrl, ...(learnUrl ? { learnUrl } : {}) }, `Table ready, you take the first seat: ${table.joinUrl}\nLesson Studio: ${studioUrl}\n${learnUrl ? `The lesson: ${learnUrl}\n` : ''}Press Ctrl-C to stop the host.`);
  } catch (e) {
    await stack.stop();
    throw e;
  }
  await new Promise(() => {});
}

async function simCommand() {
  const game = await loadGame(positionals[0]);
  const seats = seatsFor(game, count('seats')).length;
  const result = await sim(game, values.seed ?? '0', seats, undefined, parseOptions(game, values.option, seats));
  out(result, `${result.moves} moves, winners ${result.outcome.winners.join(', ') || 'none'}, final state ${result.hash}`);
}

async function botsCommand() {
  if (values.bot !== undefined && values.bot !== 'random' && values.bot !== 'mcts') fail(`--bot must be random or mcts, not "${values.bot}".`);
  const game = await loadGame(positionals[0]);
  const options = parseOptions(game, values.option, seatsFor(game, count('seats')).length);
  const { result, problems } = await bots(game, count('matches', 1)!, values.bot as 'random' | 'mcts' | undefined, count('seats'), options);
  for (const p of problems.slice(0, 5)) console.error(p);
  out(result, `${result.completed} of ${result.matches} matches finished, ${result.deadlocks} deadlocks, ${result.ms} ms`);
  if (result.deadlocks) process.exitCode = 1;
}

async function fuzzCommand() {
  if (values.seed !== undefined && !/^\d+$/.test(values.seed)) fail(`--seed must be a problem's seed number, such as 3, not "${values.seed}".`);
  const game = await loadGame(positionals[0]);
  const options = parseOptions(game, values.option, seatsFor(game, count('seats')).length);
  await checkRulesRandomness(gameDir(positionals[0]));
  const { result, matches, notes } = await fuzz(game, count('seeds', 20)!, count('seats'), values.seed === undefined ? undefined : Number(values.seed), options);
  for (const n of notes) console.error(n);
  out(result, `${result.leaks} leaks, ${result.nondeterministic} nondeterministic runs in ${matches} ${matches === 1 ? 'match' : 'matches'}`);
  if (result.leaks || result.nondeterministic) process.exitCode = 1;
}

async function replayCommand() {
  const [dir, link] = positionals;
  if (!dir || !link) fail('Usage: bgc replay <game folder> <table link> [--registry <url>]');
  const trustedRegistry = values.registry ?? process.env.BGC_REGISTRY_URL;
  const result = await replayTable(await loadGame(dir), link, values.registry, process.env.BGC_TOKEN, trustedRegistry);
  const where = result.divergedAt === 'final' ? 'every move applied, but the final state differs' : `move ${result.divergedAt} no longer applies: ${result.error}`;
  out(result, result.matches ? `${result.moves} moves of ${result.version} replay to the same final state.` : `The replay of ${result.version} diverged: ${where}.`);
  if (!result.matches) process.exitCode = 1;
}

async function initCommand() {
  const { dir, cards, needs, missing } = await init(positionals[0], values.template, values.csv);
  if (missing.length) console.error(`${values.csv ?? 'cards.csv'} lacks the columns ${missing.join(', ')}, which the rules read, so the game will not score. Add them, delete ${positionals[0]} and run init again.`);
  out({ dir, cards, needs, missing }, `Made ${dir}${cards ? ` with ${cards} cards. The rules read the columns ${needs.join(', ')}` : ''}. Next: cd ${positionals[0]} && npm install, then npx bgc dev .`);
}

async function rulesCommand() {
  const [sub, dir] = positionals;
  if ((sub !== 'lock' && sub !== 'check') || !dir) fail('Usage: bgc rules <lock|check> <game folder> [--json]');
  const result = sub === 'lock' ? lockRules(dir) : checkRules(dir);
  for (const p of result.problems) console.error(p);
  out(result, result.ok ? `rules.json is locked (${result.lockedSha256}).` : `rules.json is not ready: ${result.problems.length} problem(s), listed above.`);
  if (!result.ok) process.exitCode = 1;
}

async function tutorialCommand() {
  const [sub, dir] = positionals;
  if ((sub !== 'draft' && sub !== 'check' && sub !== 'show') || !dir) fail('Usage: bgc tutorial <draft|check|show> <game folder> [--step n] [--json]');
  const game = await loadGame(dir);
  if (sub === 'draft') {
    const result = await draftTutorial(game, gameDir(dir));
    return out(result, 'Drafted and checked one opening move. Edit tutorial.json to explain what the move does and why it matters.');
  }
  const tutorial = readTutorial(gameDir(dir)) ?? fail(`There is no tutorial.json in ${dir}.`);
  if (sub === 'show') {
    const end = await showTutorial(game, tutorial, count('step'));
    const lines = end.active.map(({ seat, legalMoves }) => `${seat} may play:\n${legalMoves.map((m) => `  ${JSON.stringify(m)}`).join('\n')}`);
    return out(end, `Step ${end.step}. The learner sees:\n${JSON.stringify(end.view)}\n${lines.join('\n') || 'Nobody may move: the game is over.'}`);
  }
  const result = await checkGameTutorial(game, tutorial);
  for (const p of result.problems) console.error(p);
  out(result, result.ok ? `The tutorial plays through: ${result.steps} steps.` : `The tutorial no longer plays: ${result.problems.length} problem(s), listed above.`);
  if (!result.ok) process.exitCode = 1;
}

async function hostCommand() {
  const [sub, from, to] = positionals;
  if ((sub !== 'export' && sub !== 'import') || !from || !to) fail('Usage: bgc host export <data folder> <backup file>, or bgc host import <backup file> <new data folder>');
  const { exportHost, importHost } = await import('@boardgamecommons/runtime');
  const result = await (sub === 'export' ? exportHost : importHost)(from, to);
  const what = `${result.tables} ${result.tables === 1 ? 'table' : 'tables'} and ${result.bundles} game files`;
  const lost = result.tables - result.rooms;
  if (lost) console.error(`${lost} of the tables had no saved match on the host, so ${lost === 1 ? 'it' : 'they'} can't be opened.`);
  out(result, sub === 'export' ? `Saved ${what} to ${to}. Keep it private: it opens every seat and shows every hidden card.` : `Restored ${what} to ${to}. A host started on that folder plays on from there.`);
}

const commands: Record<string, () => Promise<void>> = { sim: simCommand, bots: botsCommand, fuzz: fuzzCommand, replay: replayCommand, push, dev, init: initCommand, rules: rulesCommand, tutorial: tutorialCommand, host: hostCommand };
const USAGE = `Usage: bgc <command> <game folder> [options]

  init <name> [--template cards|grid|bluff] [--csv <file>]   make a new game folder
  rules <lock|check> <folder> [--json]           lock or check rules.json
  tutorial draft <folder> [--json]              create tutorial.json with one checked opening move
  tutorial <check|show> <folder> [--step n]      play tutorial.json through; show prints the table at a step
  sim <folder> [--seed s] [--seats n]            play one seeded match with bots
  bots <folder> [--matches n] [--bot random|mcts] [--seats n]
  fuzz <folder> [--seeds n | --seed n] [--seats n]   search for leaks; --seed plays one problem's match again
  replay <folder> <table link> [--registry <url>] replay a finished table on these rules, to find where it diverged
  dev <folder> [--seats n]                       start a local host, push the game, seat bots, print a table link
  push <folder> --registry <url>                 publish to a host (BGC_TOKEN: a hosted host's Designer token)
  host export <data folder> <backup file>        save a stopped Reference host to one private file
  host import <backup file> <new data folder>    make a host's data folder from that file

A game with options: bots and fuzz play every pair of values, at least one match each (a range of more than 8 values: its default and ends). --option <name>=<value> (repeatable)
fixes one setup instead, and works with sim, bots, fuzz and dev.`;
if (command === 'help' || command === '--help' || command === '-h') {
  console.log(USAGE);
  process.exit(0);
}
const run = commands[command] ?? (() => fail(command ? `There is no command "${command}". Use one of: ${Object.keys(commands).join(', ')}, or bgc --help.` : USAGE));
await run().catch((e: Error) => fail(e.message));
