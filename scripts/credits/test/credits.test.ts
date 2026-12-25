// The credits check catches a sound nobody credited and a licence the Kit may not ship.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { credits, problems } from '../../check-credits.ts';

const row = (file: string, licence = 'CC0-1.0', from = '[A page](https://example.org/a)', by = 'Ada') => `| \`${file}\` | ${from} | ${by} | ${licence} | |`;
const at = (name: string) => `packages/presentation/src/${name}`;
const check = (files: string[], ...rows: string[]) => problems(files, credits(rows.join('\n')));

test('a credited file passes, by name or by pattern', () => {
  assert.deepEqual(check([at('a.wav')], row(at('a.wav'))), []);
  assert.deepEqual(check([at('card-1.wav'), at('card-2.wav')], row(at('card-*.wav'))), []);
});

test('outlines kept in code may have a row too', () => assert.deepEqual(check([at('faces/shogi.ts')], row(at('faces/shogi.ts'))), []));

test('a picture or sound without a row fails, in the Kit and in a game', () => {
  assert.match(check([at('a.wav')])[0], /a\.wav has no row/);
  assert.match(check(['packages/games/chess/assets/king.webp'])[0], /king\.webp has no row/);
  assert.deepEqual(check(['docs/images/hex.webp', at('feel.ts')]), []);
});

test('a licence with conditions, a missing link, a missing name and a missing file fail', () => {
  assert.match(check([at('a.wav')], row(at('a.wav'), 'CC-BY-4.0'))[0], /CC-BY-4\.0/);
  assert.match(check([at('a.wav')], row(at('a.wav'), 'CC0-1.0', 'Somewhere'))[0], /no link/);
  assert.match(check([at('a.wav')], row(at('a.wav'), 'CC0-1.0', undefined, ' '))[0], /names nobody/);
  assert.match(check([], row(at('a.wav')))[0], /no such file/);
});
