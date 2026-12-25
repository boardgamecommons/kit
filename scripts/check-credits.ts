// Fails when a picture or sound players download has no row in CREDITS.md, a row names nothing, or its licence is not one the Kit may ship.
// Usage: node scripts/check-credits.ts   (npm run check runs it)
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { matchesGlob, resolve } from 'node:path';

const MEDIA = /\.(webp|png|jpe?g|gif|avif|svg|wav|mp3|ogg|webm|m4a|glb|woff2?|ttf|otf)$/i;
const PLACES = ['packages/presentation/', 'packages/games/*/ui/', 'packages/games/*/assets/'];
/** Free of conditions, except the project's own work. */
const LICENCES = ['CC0-1.0', 'LicenseRef-Public-Domain'];
const OWN = 'Apache-2.0';

export interface Credit { file: string; from: string; by: string; licence: string }

export const credits = (text: string): Credit[] =>
  [...text.matchAll(/^\| `([^`]+)` \| ([^|]*) \| ([^|]*) \| ([^|]*) \|/gm)].map(([, file, from, by, licence]) => ({ file, from: from.trim(), by: by.trim(), licence: licence.trim() }));

/** What is wrong, in words. `files` are the tracked files, from the root of the repo. */
export function problems(files: readonly string[], rows: readonly Credit[]): string[] {
  const media = files.filter((f) => MEDIA.test(f) && PLACES.some((p) => matchesGlob(f, `${p}**`)));
  const own = (r: Credit) => r.from === 'This project';
  return [
    ...media.filter((f) => !rows.some((r) => matchesGlob(f, r.file))).map((f) => `${f} has no row in CREDITS.md`),
    ...rows.filter((r) => !files.some((f) => matchesGlob(f, r.file))).map((r) => `${r.file} is in CREDITS.md but there is no such file`),
    ...rows.filter((r) => !(own(r) ? r.licence === OWN : LICENCES.includes(r.licence))).map((r) => `${r.file} is under "${r.licence}", and the Kit ships only ${LICENCES.join(' or ')} from elsewhere`),
    ...rows.filter((r) => !own(r) && !/\]\(https:\/\/[^)]+\)/.test(r.from)).map((r) => `${r.file} has no link to the page it came from`),
    ...rows.filter((r) => !r.by).map((r) => `${r.file} names nobody`),
  ];
}

if (import.meta.main) {
  const root = resolve(import.meta.dirname, '..');
  // Files not yet added count too, so it fails before the commit and not after.
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  const rows = credits(readFileSync(resolve(root, 'CREDITS.md'), 'utf8'));
  const found = problems(files, rows);
  if (found.length) {
    console.error(found.join('\n'));
    process.exit(1);
  }
  console.log(`credits ok: ${rows.length} rows`);
}
