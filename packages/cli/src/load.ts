// Finds a game (a name in packages/games, or a folder with bgc.json) and imports its rules entry.
import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { optionsProblem, type Game } from '@boardgamecommons/core';
import { readManifest } from './bundle.ts';

const repo = resolve(import.meta.dirname, '../../..');
// Reference games are only reachable by name inside the Kit repo; an installed CLI has no packages/games.
const inKit = existsSync(join(repo, 'packages/games'));
const sdk: Record<string, string> = {
  '@boardgamecommons/core': import.meta.resolve('@boardgamecommons/core'),
  '@boardgamecommons/tabletop': import.meta.resolve('@boardgamecommons/tabletop'),
  '@boardgamecommons/tabletop/physics': import.meta.resolve('@boardgamecommons/tabletop/physics'),
};
// The Kit imports resolve to the copies this CLI uses (the workspace, or its npm install), as `push` does.
registerHooks({ resolve: (specifier, context, next) => (sdk[specifier] ? { url: sdk[specifier], shortCircuit: true } : next(specifier, context)) });

/** The folder a game argument names. */
export function gameDir(arg: string): string {
  const local = resolve(arg);
  return existsSync(join(local, 'bgc.json')) ? local : join(repo, 'packages/games', arg);
}

export async function loadGame(arg: string | undefined): Promise<Game> {
  if (!arg) throw new Error(inKit ? 'Name a game: one in packages/games (hearts) or a folder with a bgc.json.' : 'Name a game folder, the one with bgc.json in it, such as . or my-game.');
  const dir = gameDir(arg);
  if (!existsSync(join(dir, 'bgc.json'))) throw new Error(inKit ? `There is no game "${arg}": no folder with a bgc.json there, and none in packages/games.` : `There is no game at "${arg}": that folder has no bgc.json.`);
  const { rules } = readManifest(dir);
  const game = (await import(pathToFileURL(join(dir, rules)).href)).default;
  if (!game || typeof game.setup !== 'function') throw new Error(`${rules} must export a Game as its default export.`);
  const problem = optionsProblem(game.options, game.minSeats, game.maxSeats);
  if (problem) throw new Error(`${rules}: ${problem}`);
  return game;
}
