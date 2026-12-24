// CSV + image component importer. Node built-ins load lazily inside importComponents, because games that import
// @boardgamecommons/tabletop are bundled for a sandbox that has none.

export type Component = { id: string; image: string; fields: { [column: string]: string } };

/** RFC 4180 records: quoted fields may hold commas, newlines and "" for a quote. Strips a leading BOM. */
function parseCsv(text: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (src[i + 1] === '"') (field += '"', i++);
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') (record.push(field), (field = ''));
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      record.push(field);
      records.push(record);
      record = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || record.length) (record.push(field), records.push(record));
  return records;
}

export async function importComponents({ csv, images }: { csv: string; images: string }): Promise<{ components: Component[] }> {
  // Keep specifiers opaque so browser UI bundlers (esbuild) do not try to resolve Node built-ins.
  const fsMod = 'node:fs/promises';
  const pathMod = 'node:path';
  const { readFile, realpath, stat } = (await import(/* @vite-ignore */ fsMod)) as typeof import('node:fs/promises');
  const { isAbsolute, relative, resolve, sep } = (await import(/* @vite-ignore */ pathMod)) as typeof import('node:path');
  const isInside = (root: string, target: string) => {
    const rel = relative(root, target);
    return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
  };

  const [header, ...rows] = parseCsv(await readFile(csv, 'utf8'));
  if (!header) throw new Error(`${csv} is empty`);
  const columns = header.map((h) => h.trim());
  for (const need of ['id', 'image']) if (!columns.includes(need)) throw new Error(`${csv} has no "${need}" column`);

  const root = await realpath(resolve(images)).catch(() => null);
  if (!root || !(await stat(root).then((s) => s.isDirectory(), () => false))) {
    throw new Error(`images directory ${images} not found`);
  }

  const components: Component[] = [];
  const ids = new Set<string>();
  for (const [i, cells] of rows.entries()) {
    if (cells.every((v) => v.trim() === '')) continue;
    const row = i + 2; // the header is row 1
    const fields = Object.fromEntries(columns.map((name, col) => [name, cells[col] ?? '']));
    const { id, image: file } = fields;
    if (!id) throw new Error(`row ${row}: empty id`);
    if (ids.has(id)) throw new Error(`row ${row}: duplicate id ${id}`);
    ids.add(id);
    if (!file) throw new Error(`row ${row}: no image named`);
    if (isAbsolute(file)) throw new Error(`row ${row}: image ${file} must stay inside ${images}`);
    const candidate = resolve(root, file);
    if (!isInside(root, candidate)) throw new Error(`row ${row}: image ${file} must stay inside ${images}`);
    const canonical = await realpath(candidate).catch(() => null);
    if (!canonical) throw new Error(`row ${row}: image ${file} not found in ${images}`);
    if (!isInside(root, canonical)) throw new Error(`row ${row}: image ${file} must stay inside ${images}`);
    if (!(await stat(canonical).then((s) => s.isFile(), () => false))) throw new Error(`row ${row}: image ${file} not found in ${images}`);
    components.push({ id, image: canonical, fields });
  }
  return { components };
}
