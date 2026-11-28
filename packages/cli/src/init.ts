// bgc init: a new game folder from the cards template. Rules run in a sandbox with no file access, so the
// CSV (the template's, or --csv with its images/ folder beside it) is baked into src/cards.ts here and the card
// images are copied to assets/. The agent skills go to .agents/skills/ and the worked rules.json is locked for the id.
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { importComponents } from '@boardgamecommons/tabletop';
import { lockedFor } from './rules.ts';

const templates = resolve(import.meta.dirname, '../templates');

export async function init(name: string | undefined, template: string | undefined, csv?: string) {
  if (!name) throw new Error('Usage: bgc init <name> --template cards');
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(name)) throw new Error('The name must be lower-case letters, digits and dashes, such as my-game.');
  if (template !== 'cards') throw new Error(`Pick a template with --template cards.${template ? ` There is no "${template}" template.` : ''}`);
  const dest = resolve(name);
  if (existsSync(dest)) throw new Error(`${name} already exists here, so init will not overwrite it.`);

  if (csv !== undefined && !existsSync(csv)) throw new Error(`There is no CSV at ${csv}.`);

  const src = join(templates, template);
  const table = csv ? resolve(csv) : join(src, 'cards.csv');
  const { components } = await importComponents({ csv: table, images: join(dirname(table), 'images') });
  mkdirSync(join(dest, 'src'), { recursive: true });
  mkdirSync(join(dest, 'assets'));
  copyFileSync(join(src, 'src/index.ts'), join(dest, 'src/index.ts'));
  for (const c of components) copyFileSync(c.image, join(dest, 'assets', basename(c.image)));

  const title = name.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
  const cards = components.map((c) => ({ id: c.id, image: `assets/${basename(c.image)}`, fields: c.fields }));
  writeFileSync(
    join(dest, 'src/cards.ts'),
    `// Made by bgc init from cards.csv. The rules cannot read files, so the cards live here as data.\nexport const GAME_ID = ${JSON.stringify(name)};\nexport const GAME_NAME = ${JSON.stringify(title)};\nexport const CARDS: { id: string; image: string; fields: Record<string, string> }[] = ${JSON.stringify(cards, null, 2)};\n`,
  );
  cpSync(resolve(import.meta.dirname, '../skills'), join(dest, '.agents/skills'), { recursive: true });
  const rules = lockedFor(JSON.parse(readFileSync(join(src, 'rules.json'), 'utf8')), name);
  writeFileSync(join(dest, 'rules.json'), `${JSON.stringify(rules, null, 2)}
`);
  // Pin the exact Kit this CLI belongs to, so the game builds the same way until the Designer upgrades (ADR 0006 (g)).
  const kit = JSON.parse(readFileSync(resolve(import.meta.dirname, '../package.json'), 'utf8')).version;
  const deps = Object.fromEntries(['cli', 'core', 'tabletop'].map((p) => [`@boardgamecommons/${p}`, kit]));
  writeFileSync(join(dest, 'package.json'), `${JSON.stringify({ name, private: true, type: 'module', dependencies: deps }, null, 2)}\n`);
  writeFileSync(join(dest, 'bgc.json'), `${JSON.stringify({ id: name, name: title, version: '1.0.0', rules: 'src/index.ts', licence: { code: 'MIT', assets: 'CC0-1.0' }, ai: { art: 'none', audio: 'none', text: 'none', code: 'none' } }, null, 2)}\n`);
  return { dir: dest, cards: cards.length };
}
