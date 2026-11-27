// boardfolk init: a new game folder from the cards template. Rules run in a sandbox with no file access, so the
// CSV is baked into src/cards.ts here and the card images are copied to assets/.
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { importComponents } from '@boardfolk/tabletop';

const templates = resolve(import.meta.dirname, '../templates');

export async function init(name: string | undefined, template: string | undefined) {
  if (!name) throw new Error('Usage: boardfolk init <name> --template cards');
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(name)) throw new Error('The name must be lower-case letters, digits and dashes, such as my-game.');
  if (template !== 'cards') throw new Error(`Pick a template with --template cards.${template ? ` There is no "${template}" template.` : ''}`);
  const dest = resolve(name);
  if (existsSync(dest)) throw new Error(`${name} already exists here, so init will not overwrite it.`);

  const src = join(templates, template);
  const { components } = await importComponents({ csv: join(src, 'cards.csv'), images: join(src, 'images') });
  mkdirSync(join(dest, 'src'), { recursive: true });
  mkdirSync(join(dest, 'assets'));
  copyFileSync(join(src, 'src/index.ts'), join(dest, 'src/index.ts'));
  for (const c of components) copyFileSync(c.image, join(dest, 'assets', basename(c.image)));

  const title = name.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
  const cards = components.map((c) => ({ id: c.id, image: `assets/${basename(c.image)}`, fields: c.fields }));
  writeFileSync(
    join(dest, 'src/cards.ts'),
    `// Made by boardfolk init from cards.csv. The rules cannot read files, so the cards live here as data.\nexport const GAME_ID = ${JSON.stringify(name)};\nexport const GAME_NAME = ${JSON.stringify(title)};\nexport const CARDS: { id: string; image: string; fields: Record<string, string> }[] = ${JSON.stringify(cards, null, 2)};\n`,
  );
  writeFileSync(join(dest, 'boardfolk.json'), `${JSON.stringify({ id: name, name: title, version: '1.0.0', rules: 'src/index.ts' }, null, 2)}\n`);
  return { dir: dest, cards: cards.length };
}
