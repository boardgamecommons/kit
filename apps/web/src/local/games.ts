// The game versions this device keeps. A version is kept when it is first played, or from the game's own page; its rules
// and page come first, so a table can start, and the rest of its files follow.
import type { GameOption } from '@boardgamecommons/core';
import type { ApiError } from '../store.ts';
import { api } from '../store.ts';
import { fileKey, isStored, read, readAll, remove, write } from './db.ts';

export type LocalGame = {
  versionId: string;
  gameId: string;
  name: string;
  linkToken: string;
  minSeats: number;
  maxSeats: number;
  botDifficulty: boolean;
  /** What a table may choose. Absent from a copy kept before games had options. */
  options?: GameOption[];
  /** Where the version's files are, on the game frame's origin. */
  base: string;
  rules: string;
  page: { path: string; html: string };
  files: string[];
  /** Every file is here, so the game plays with no connection. */
  complete: boolean;
  /** The host says this game may not start new tables. */
  closed?: boolean;
  added: number;
};
type Found = Omit<LocalGame, 'rules' | 'page' | 'files' | 'complete' | 'added'>;

const FRESH_MS = 60_000;
/** With a copy already here, how long a start waits to hear whether there is a newer version. */
const NEWER_MS = 1500;
const AT_ONCE = 4;
const NOT_HERE: ApiError = { error: 'This game is not on this device yet. Connect once to keep it.', status: 0 };

// What this page is downloading. A page that opens a table leaves in the middle of it, and the table's page asks for the rest.
let downloading = new AbortController();
globalThis.addEventListener?.('pageshow', () => downloading.signal.aborted && (downloading = new AbortController())); // it can come back

/** Goes to a table, once this page has stopped its downloads. Left to run, they are refused as the page goes, and WebKit reports
 * each one as an error. */
export function goToTable(tableId: string, how: 'assign' | 'replace' = 'assign'): void {
  downloading.abort();
  location[how](`/t/${tableId}`);
}

const isError = (r: object): r is ApiError => 'error' in r;
export const isText = (path: string) => /\.(js|css|html|json|txt)$/i.test(path);

/** A link's versions on this device, newest first. */
const versionsOf = async (linkToken: string) =>
  (await readAll<LocalGame>('games')).filter((g) => g.linkToken === linkToken).sort((a, b) => b.added - a.added);
const playsOffline = (g: LocalGame) => g.complete && !g.closed;

const lookups = new Map<string, { at: number; found: Promise<Found | ApiError> }>();

/** What the host says a link opens now, asked at most once a minute. */
function lookUp(linkToken: string, kept?: LocalGame): Promise<Found | ApiError> {
  const last = lookups.get(linkToken);
  if (last && Date.now() - last.at < FRESH_MS) return last.found;
  const found = (async () => {
    const link = await api('GET', `/links/${encodeURIComponent(linkToken)}`);
    if (link.error) return link as ApiError;
    let base = kept?.versionId === link.versionId ? kept!.base : undefined;
    if (!base) {
      const v = await api('GET', `/versions/${encodeURIComponent(link.versionId)}`);
      if (v.error) return v as ApiError;
      base = new URL(`/bundle/${encodeURIComponent(link.versionId)}/`, v.frameUrl).href;
    }
    return { versionId: link.versionId, gameId: link.gameId, name: link.name, linkToken, minSeats: link.minSeats, maxSeats: link.maxSeats, botDifficulty: !!link.botDifficulty, options: link.options ?? [], base };
  })();
  lookups.set(linkToken, { at: Date.now(), found });
  void found.then((r) => isError(r) && lookups.delete(linkToken));
  return found;
}

/** Asks about a game ahead of a start, so the start itself waits for less. */
export const warmGame = (linkToken: string) => void versionsOf(linkToken).then(([kept]) => lookUp(linkToken, kept));

const downloads = new Map<string, Promise<LocalGame | ApiError>>();

function download(found: Found): Promise<LocalGame | ApiError> {
  let going = downloads.get(found.versionId);
  if (!going) {
    going = (async () => {
      const res = await fetch(`${found.base}local.json`, { signal: downloading.signal }).catch(() => null);
      if (res?.status === 404) return { error: 'This game only plays online.', status: 404 };
      if (!res?.ok) return { error: 'Could not download this game. Check your connection and try again.', status: res?.status ?? 0 };
      const game: LocalGame = { ...found, ...(await res.json()), complete: false, added: Date.now() };
      await write('games', game.versionId, game);
      return game;
    })().catch(() => ({ error: 'Could not download this game. Check your connection and try again.', status: 0 }));
    downloads.set(found.versionId, going);
    void going.then(() => downloads.delete(found.versionId));
  }
  return going;
}

/** The version a new table should use: the link's newest if the host can be asked, else the copy kept here. */
export async function gameFor(linkToken: string): Promise<LocalGame | ApiError> {
  const versions = await versionsOf(linkToken);
  const [kept] = versions as (LocalGame | undefined)[];
  // The newest may still be downloading, while the one before it is all here.
  const usable = versions.find(playsOffline);
  if (navigator.onLine === false) return usable ?? NOT_HERE;
  const asked = lookUp(linkToken, kept);
  const found = await (usable ? Promise.race([asked, new Promise<null>((done) => setTimeout(done, NEWER_MS, null))]) : asked);
  if (!found) return usable!;
  // 404 and 410 are the host's answer about this game, so an old copy may not stand in for it.
  if (isError(found)) {
    if (found.status !== 404 && found.status !== 410) return usable ?? found;
    for (const old of versions) await write('games', old.versionId, { ...old, closed: true });
    return found;
  }
  const here = versions.find((g) => g.versionId === found.versionId);
  if (here) {
    const { closed, ...open } = here;
    if (closed) await write('games', here.versionId, open);
    return open;
  }
  const got = await download(found);
  return isError(got) && usable ? usable : got;
}

/** A finished match stays on its own version even when its link now opens another one. */
export async function replayGame(versionId: string, linkToken: string, seats: number) {
  const kept = await gameOf(versionId);
  if (kept && !kept.closed) return kept;
  const v = await api('GET', `/versions/${encodeURIComponent(versionId)}`);
  if (v.error || v.revoked || v.versionId !== versionId) throw new Error(v.error || 'This game version is unavailable.');
  const base = new URL(`/bundle/${encodeURIComponent(versionId)}/`, v.frameUrl).href;
  const game = await download({ versionId, gameId: v.gameId, name: v.name, linkToken, base, minSeats: seats, maxSeats: seats, botDifficulty: false });
  if (isError(game)) throw new Error(game.error);
  return game;
}

export const gameOf = (versionId: string) => read<LocalGame>('games', versionId);

/** Keeps one file on disk. False when the browser refuses it, however well the copy in memory still serves. */
async function keepFile(game: LocalGame, path: string): Promise<boolean> {
  const key = fileKey(game.versionId, path);
  const data = await gameFile(game, path);
  return (await isStored('files', key)) || write('files', key, data);
}

const loading = new Map<string, Promise<string | ArrayBuffer>>();

/** One of a version's files, from this device or else from the host. */
export function gameFile(game: LocalGame, path: string): Promise<string | ArrayBuffer> {
  const key = fileKey(game.versionId, path);
  let going = loading.get(key);
  if (!going) {
    going = (async () => {
      const here = await read<string | ArrayBuffer>('files', key);
      if (here !== undefined) return here;
      const res = await fetch(game.base + path.split('/').map(encodeURIComponent).join('/'), { signal: downloading.signal });
      if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
      const data = isText(path) ? await res.text() : await res.arrayBuffer();
      await write('files', key, data);
      return data;
    })();
    loading.set(key, going);
    // Held only while it loads: afterwards the copy on the device answers.
    void going.catch(() => {}).then(() => loading.delete(key));
  }
  return going;
}

/** The files the page needs before it can draw: what it names, and what those scripts import as they load. */
async function firstFiles(game: LocalGame): Promise<string[]> {
  const first = new Set(game.files.filter((f) => f.startsWith('ui/') && isText(f) && game.page.html.includes(f.slice(3))));
  for (const path of first) {
    if (!path.endsWith('.js')) continue;
    const code = String(await gameFile(game, path));
    for (const [, name] of code.matchAll(/(?:from|import)\s*["']\.\/([^"']+)["']/g)) if (game.files.includes(`ui/${name}`)) first.add(`ui/${name}`);
  }
  return [...first];
}

const keeping = new Map<string, Promise<boolean>>();

/** Fetches whatever files are not here yet. True once the game is complete, and all of it on disk. */
export function keepFiles(game: LocalGame): Promise<boolean> {
  let going = keeping.get(game.versionId);
  if (!going) {
    going = (async () => {
      if (game.complete) return true;
      await Promise.all((await firstFiles(game)).map((f) => gameFile(game, f)));
      const rest = [...game.files];
      let stored = true;
      await Promise.all(Array.from({ length: AT_ONCE }, async () => {
        for (let f = rest.shift(); f !== undefined; f = rest.shift()) if (!(await keepFile(game, f))) stored = false;
      }));
      if (!stored) return false;
      const now = (await gameOf(game.versionId)) ?? game;
      if (await write('games', game.versionId, { ...now, complete: true })) return true;
      await write('games', game.versionId, now);
      return false;
    })().catch(() => false);
    keeping.set(game.versionId, going);
    void going.then(() => keeping.delete(game.versionId));
  }
  return going;
}

/** Keeps a link's game for offline play. */
export async function keepGame(linkToken: string): Promise<{ ok: true } | ApiError> {
  const game = await gameFor(linkToken);
  if (isError(game)) return game;
  if (!(await keepFiles(game))) return { error: 'Could not keep this game. Check your connection and free space, then try again.', status: 0 };
  return { ok: true };
}

export const isGameKept = async (linkToken: string): Promise<boolean> => (await versionsOf(linkToken)).some(playsOffline);

/** Drops versions that a newer one has replaced and no table here still plays. */
export async function dropOldGames(inUse: Set<string>): Promise<void> {
  const games = (await readAll<LocalGame>('games')).sort((a, b) => b.added - a.added);
  const seen = new Set<string>();
  for (const g of games) {
    if (!seen.has(g.linkToken)) {
      if (g.complete) seen.add(g.linkToken); // until the new one is complete, the old one still plays offline
      continue;
    }
    if (inUse.has(g.versionId)) continue;
    await remove('games', g.versionId);
    await remove('files', fileKey(g.versionId));
  }
}
