import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { importComponents } from '../src/index.ts';

function project(csv: string, imageFiles: string[]) {
  const dir = mkdtempSync(join(tmpdir(), 'bgc-import-'));
  writeFileSync(join(dir, 'cards.csv'), csv);
  for (const f of imageFiles) writeFileSync(join(dir, f), '');
  return { csv: join(dir, 'cards.csv'), images: dir, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test('parses a Sheets export: BOM, CRLF, quoted commas, escaped quotes and a newline inside a field', async () => {
  const p = project('﻿id,name,text,image\r\na,"Smith, J","say ""hi""",a.png\r\nb,B,"two\r\nlines",b.png\r\n', ['a.png', 'b.png']);
  try {
    const { components } = await importComponents(p);
    assert.deepEqual(Object.keys(components[0].fields), ['id', 'name', 'text', 'image']);
    assert.equal(components[0].fields.name, 'Smith, J');
    assert.equal(components[0].fields.text, 'say "hi"');
    assert.equal(components[1].fields.text, 'two\r\nlines');
    assert.equal(components.length, 2);
    assert.ok(isAbsolute(components[0].image) && components[0].image.endsWith('a.png'));
  } finally {
    p.done();
  }
});

test('a missing image names the row (header is row 1) and the file', async () => {
  const p = project('id,image\na,a.png\nb,gone.png\n', ['a.png']);
  try {
    await assert.rejects(importComponents(p), /row 3.*gone\.png/);
  } finally {
    p.done();
  }
});

test('row numbers count blank lines, and bad rows are refused', async () => {
  const p = project('id,image\na,a.png\n\nb,\n', ['a.png']);
  try {
    await assert.rejects(importComponents(p), /row 4.*no image/);
  } finally {
    p.done();
  }
  const dup = project('id,image\na,a.png\na,a.png\n', ['a.png']);
  try {
    await assert.rejects(importComponents(dup), /row 3.*duplicate/);
  } finally {
    dup.done();
  }
  const noId = project('name,image\nx,a.png\n', ['a.png']);
  try {
    await assert.rejects(importComponents(noId), /no "id" column/);
  } finally {
    noId.done();
  }
});

test('rejects relative traversal, absolute paths, symlinks escaping images, and sibling prefix collisions', async () => {
  const base = mkdtempSync(join(tmpdir(), 'bgc-import-sec-'));
  try {
    const images = join(base, 'images');
    const sibling = join(base, 'images-other');
    mkdirSync(images);
    mkdirSync(sibling);
    const outside = join(base, 'marker.txt');
    const siblingFile = join(sibling, 'a.png');
    writeFileSync(outside, 'outside');
    writeFileSync(siblingFile, 'sibling');
    symlinkSync(outside, join(images, 'escape-link.png'));
    symlinkSync(siblingFile, join(images, 'sibling-link.png'));

    const writeCsv = (name: string, image: string) => {
      const csv = join(base, name);
      writeFileSync(csv, `id,image\nc1,${image}\n`);
      return csv;
    };

    await assert.rejects(importComponents({ csv: writeCsv('rel.csv', '../marker.txt'), images }), /row 2.*must stay inside/);
    await assert.rejects(importComponents({ csv: writeCsv('abs.csv', outside), images }), /row 2.*must stay inside/);
    await assert.rejects(importComponents({ csv: writeCsv('link.csv', 'escape-link.png'), images }), /row 2.*must stay inside/);
    await assert.rejects(importComponents({ csv: writeCsv('sib-rel.csv', '../images-other/a.png'), images }), /row 2.*must stay inside/);
    await assert.rejects(importComponents({ csv: writeCsv('sib-link.csv', 'sibling-link.png'), images }), /row 2.*must stay inside/);
    await assert.rejects(importComponents({ csv: writeCsv('missing-dir.csv', 'a.png'), images: join(base, 'no-such-dir') }), /images directory.*not found/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('accepts valid nested relative paths inside images', async () => {
  const base = mkdtempSync(join(tmpdir(), 'bgc-import-nested-'));
  try {
    const images = join(base, 'images');
    mkdirSync(join(images, 'suits/ember'), { recursive: true });
    writeFileSync(join(images, 'suits/ember/a.png'), 'png');
    const csv = join(base, 'cards.csv');
    writeFileSync(csv, 'id,image\nc1,suits/ember/a.png\n');

    const { components } = await importComponents({ csv, images });
    assert.equal(components.length, 1);
    assert.ok(isAbsolute(components[0].image) && components[0].image.endsWith(join('suits', 'ember', 'a.png')));
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
