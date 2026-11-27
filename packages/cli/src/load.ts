// Finds a game (a name in packages/games, or a folder with boardfolk.json) and imports its rules entry.
import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Game } from '@boardfolk/core';
import { readManifest } from './bundle.ts';

const repo = resolve(import.meta.dirname, '../../..');
const sdk: Record<string, string> = {
  '@boardfolk/core': pathToFileURL(join(repo, 'packages/core/src/index.ts')).href,
  '@boardfolk/tabletop': pathToFileURL(join(repo, 'packages/tabletop/src/index.ts')).href,
};
// A creator's folder has no node_modules, so the two SDK imports resolve to this repo, as `push` does.
registerHooks({ resolve: (specifier, context, next) => (sdk[specifier] ? { url: sdk[specifier], shortCircuit: true } : next(specifier, context)) });

export async function loadGame(arg: string | undefined): Promise<Game> {
  if (!arg) throw new Error('Name a game: one in packages/games (hearts) or a folder with a boardfolk.json.');
  const local = resolve(arg);
  const dir = existsSync(join(local, 'boardfolk.json')) ? local : join(repo, 'packages/games', arg);
  if (!existsSync(join(dir, 'boardfolk.json'))) throw new Error(`There is no game "${arg}": no folder with a boardfolk.json there, and none in packages/games.`);
  const { rules } = readManifest(dir);
  const game = (await import(pathToFileURL(join(dir, rules)).href)).default;
  if (!game || typeof game.setup !== 'function') throw new Error(`${rules} must export a Game as its default export.`);
  return game;
}
