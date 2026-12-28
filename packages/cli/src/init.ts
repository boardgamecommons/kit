// bgc init: a new game folder from a template: `cards`, `grid` (pieces on a board) or `bluff` (secret choices made at once). Rules run in a sandbox with no file access, so the
// CSV (the template's, or --csv with its images/ folder beside it) is baked into src/cards.ts here and the card
// images are copied to assets/. The game-frame UI (ui/, on ADR 0005's stack) is copied as it is. The agent skills go to
// .agents/skills/ (.claude/skills is a relative link to it), AGENTS.md lists the upstream skills, and the worked rules.json is locked for the id.
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { importComponents } from '@boardgamecommons/tabletop';
import { lockedFor } from './rules.ts';

const templates = resolve(import.meta.dirname, '../templates');
const TEMPLATES = ['cards', 'grid', 'bluff'];

// ADR 0006 (e): a managed block naming the upstream skills that match the installed versions. Never vendored.
const AGENTS = `# Agent notes

<!-- bgc:begin (bgc init writes this block; edit outside it) -->
Kit skills are in \`.agents/skills/\` (\`.claude/skills\` links to it). Start with \`bgc-brief\`; lock the rules before the engine.

The table is drawn with the Board Game Commons presentation stack (ADR 0005): React 19, Base UI, Motion,
@dnd-kit, Howler.js and PixiJS v8, in \`ui/\`. Do not replace it with a plain HTML page. Read \`bgc-presentation\`
before changing \`ui/\`.

Upstream skills, version-matched by \`npm install\`:
- PixiJS: \`node_modules/pixi.js/skills/pixijs/SKILL.md\`
<!-- bgc:end -->
`;

const readme = (title: string, cards: boolean) => `# ${title}

A board game made with the Board Game Commons Kit.

\`\`\`
npm install
npx bgc dev .                # play it in your browser
npx bgc rules check .        # rules.json is locked and unchanged
npx bgc sim .                # play one seeded match with bots
npx bgc fuzz .               # search for leaks and nondeterminism
npx bgc bots .               # many bot matches; deadlocks fail
npx bgc push . --registry <url>
\`\`\`

To add a lesson, run \`npx bgc tutorial draft .\`. Edit \`tutorial.json\` to explain the opening move and what changes.
Run \`npx bgc tutorial check .\` after each edit.

To teach a turn you played, open the **Lesson Studio** address printed by \`npx bgc dev .\`.
Finish a game against bots on your device. Select **Watch replay** and move to the position you want to teach.
Choose **Make a lesson**. Edit the prompts and select **Play lesson** to try it, or **Save lesson file** to keep it.
The file and any playable link contain the deal and moves through that position. Share them only with people who may see those moves.
A local link works only while that host is running on your computer.

${cards ? 'The cards are in \`src/cards.ts\` (images in \`assets/\`); the' : 'The'} rules are \`src/index.ts\`. The table is \`ui/model.ts\` (what is where) and \`ui/art.ts\` (how it looks).
Agent skills are in \`.agents/skills/\` (Claude Code reads the same folder as \`.claude/skills\`). Start with \`bgc-brief\`.
`;

export async function init(name: string | undefined, template = 'cards', csv?: string) {
  if (!name) throw new Error('Usage: bgc init <name> [--template cards|grid|bluff]');
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(name)) throw new Error('The name must be lower-case letters, digits and dashes, such as my-game.');
  if (!TEMPLATES.includes(template)) throw new Error(`There is no "${template}" template. Choose ${TEMPLATES.join(', ')}.`);
  const cards = template === 'cards';
  if (csv !== undefined && !cards) throw new Error(`--csv goes with the cards template; ${template} has no cards.`);
  const dest = resolve(name);
  if (existsSync(dest)) throw new Error(`${name} already exists here, so init will not overwrite it.`);

  if (csv !== undefined && !existsSync(csv)) throw new Error(`There is no CSV at ${csv}.`);

  const src = join(templates, template);
  const table = csv ? resolve(csv) : join(src, 'cards.csv');
  const imagesDir = join(dirname(table), 'images');
  const { components } = cards ? await importComponents({ csv: table, images: imagesDir }) : { components: [] };
  const imagesRoot = cards ? realpathSync(resolve(imagesDir)) : '';
  const seenAssets = new Set<string>();
  const assets: { src: string; name: string }[] = [];
  for (const c of components) {
    const canonical = realpathSync(resolve(c.image));
    const rel = relative(imagesRoot, canonical);
    if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
      throw new Error(`Image ${c.image} for ${c.id} must stay inside ${imagesDir}.`);
    }
    const asset = basename(canonical);
    if (seenAssets.has(asset)) {
      throw new Error(`Duplicate asset filename "${asset}" for ${c.id}; every image copied into assets/ must have a unique filename.`);
    }
    seenAssets.add(asset);
    assets.push({ src: canonical, name: asset });
  }
  mkdirSync(join(dest, 'src'), { recursive: true });
  if (cards) mkdirSync(join(dest, 'assets'));
  copyFileSync(join(src, 'src/index.ts'), join(dest, 'src/index.ts'));
  cpSync(join(src, 'ui'), join(dest, 'ui'), { recursive: true });
  cpSync(join(src, 'test'), join(dest, 'test'), { recursive: true });
  for (const asset of assets) copyFileSync(asset.src, join(dest, 'assets', asset.name));

  const title = name.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
  const named = `export const GAME_ID = ${JSON.stringify(name)};\nexport const GAME_NAME = ${JSON.stringify(title)};\n`;
  if (cards) {
    const data = components.map((c, i) => ({ id: c.id, image: `assets/${assets[i].name}`, fields: c.fields }));
    writeFileSync(
      join(dest, 'src/cards.ts'),
      `// Made by bgc init from cards.csv. The rules cannot read files, so the cards live here as data.\n${named}export const CARDS: { id: string; image: string; fields: Record<string, string> }[] = ${JSON.stringify(data, null, 2)};\n`,
    );
  } else writeFileSync(join(dest, 'src/id.ts'), `// Made by bgc init.\n${named}`);
  cpSync(resolve(import.meta.dirname, '../skills'), join(dest, '.agents/skills'), { recursive: true });
  // Made here, not shipped: npm may drop a symlink from the package.
  mkdirSync(join(dest, '.claude'));
  // A Windows symlink needs admin rights; a junction doesn't, but must be absolute.
  if (process.platform === 'win32') symlinkSync(join(dest, '.agents/skills'), join(dest, '.claude/skills'), 'junction');
  else symlinkSync('../.agents/skills', join(dest, '.claude/skills'));
  writeFileSync(join(dest, 'README.md'), readme(title, cards));
  writeFileSync(join(dest, 'AGENTS.md'), AGENTS);
  const rules = lockedFor(JSON.parse(readFileSync(join(src, 'rules.json'), 'utf8')), name);
  writeFileSync(join(dest, 'rules.json'), `${JSON.stringify(rules, null, 2)}
`);
  // Pin the exact Kit this CLI belongs to, so the game builds the same way until the Designer upgrades (ADR 0006 (g)).
  const kit = JSON.parse(readFileSync(resolve(import.meta.dirname, '../package.json'), 'utf8')).version;
  // The presentation stack's versions come from the template's own package.json.
  const stack = JSON.parse(readFileSync(join(src, 'package.json'), 'utf8'));
  const deps = { ...Object.fromEntries(['cli', 'core', 'tabletop', 'presentation'].map((p) => [`@boardgamecommons/${p}`, kit])), ...stack.dependencies };
  writeFileSync(join(dest, 'package.json'), `${JSON.stringify({ name, private: true, type: 'module', scripts: { test: 'node --test', typecheck: 'tsc --noEmit' }, dependencies: deps, devDependencies: stack.devDependencies }, null, 2)}\n`);
  writeFileSync(
    join(dest, 'tsconfig.json'),
    `${JSON.stringify({
      compilerOptions: {
        target: 'es2024',
        lib: ['es2024', 'dom', 'dom.iterable'],
        module: 'nodenext',
        moduleResolution: 'nodenext',
        strict: true,
        noEmit: true,
        allowImportingTsExtensions: true,
        erasableSyntaxOnly: true,
        verbatimModuleSyntax: true,
        skipLibCheck: true,
        jsx: 'react-jsx',
      },
      include: ['src', 'ui'],
    }, null, 2)}\n`,
  );
  writeFileSync(join(dest, 'bgc.json'), `${JSON.stringify({ id: name, name: title, version: '1.0.0', rules: 'src/index.ts', ui: 'ui/index.html', ai: { art: 'none', audio: 'none', text: 'none', code: 'none' }, licence: 'MIT', assetLicences: ['CC0-1.0'], hostProtocol: 1 }, null, 2)}\n`);
  // The columns the template's rules read, taken from the rules themselves so they cannot drift.
  // shortcut: only matches `fields.<name>`, not `fields['name']` or destructuring; declare the columns if the template ever uses those.
  const needs = !cards ? [] : [...new Set([...readFileSync(join(src, 'src/index.ts'), 'utf8').matchAll(/fields\.(\w+)/g)].map((m) => m[1]))];
  const have = Object.keys(components[0]?.fields ?? {});
  return { dir: dest, cards: components.length, needs, missing: needs.filter((c) => !have.includes(c)) };
}
