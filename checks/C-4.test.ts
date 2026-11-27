// C-4: component import from CSV / Google Sheets export plus image files. A 60-card deck loads from CSV with images.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { core, root, tabletop } from './lib.ts';

const fixture = join(root, 'checks/fixtures/deck60');

test('a 60-card Google Sheets CSV export with images loads into a deck', async () => {
  const { importComponents, deck } = await tabletop();
  const { components } = await importComponents({ csv: join(fixture, 'cards.csv'), images: join(fixture, 'images') });
  assert.equal(components.length, 60);
  assert.equal(new Set(components.map((c: any) => c.id)).size, 60, 'ids are unique');
  for (const c of components) {
    assert.ok(existsSync(c.image), `image for ${c.id} resolves to a file`);
    assert.equal(typeof c.fields.name, 'string');
  }
  const quoted = components.find((c: any) => c.id === 'card-07');
  assert.equal(quoted?.fields.text, 'Draw 2, then discard "one"', 'quoted commas and escaped quotes survive');
  assert.equal(Object.keys(components[0].fields)[0], 'id', 'byte-order mark stripped from the first header');
  const { createRng } = await core();
  const d = deck.shuffle(deck.create(components.map((c: any) => c.id)), createRng('c4'));
  assert.equal(deck.size(d), 60);
});

test('a CSV row whose image is missing fails with a message naming the row', async () => {
  const { importComponents } = await tabletop();
  await assert.rejects(importComponents({ csv: join(fixture, 'missing-image.csv'), images: join(fixture, 'images') }), /row 3|nope\.png/);
});
