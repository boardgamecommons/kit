// Fails when a file inside a package reaches into another package (or outside its own) by relative path.
// Published code must import other Kit packages by name, through their `exports`, or it breaks once
// installed from npm (ADR 0006 (f)). Tests under a package's test/ don't ship, so they are exempt.
// Usage: node scripts/check-boundaries.ts   (npm run check runs it)
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', 'packages', 'apps', 'checks/fixtures'], { cwd: root, encoding: 'utf8' })
  .split('\n')
  .filter((f) => /\.(ts|tsx|mts|js|mjs)$/.test(f) && !/(^|\/)(test|node_modules|dist)\//.test(f.replace(/^checks\//, '')));

// The nearest folder with a package.json (a fixture game's bgc.json counts) is the file's boundary.
function boundaryOf(file: string): string {
  for (let d = dirname(resolve(root, file)); d.startsWith(root) && d !== root; d = dirname(d)) {
    if (existsSync(join(d, 'package.json')) || existsSync(join(d, 'bgc.json'))) return d;
  }
  return root;
}

const found: string[] = [];
for (const file of files) {
  const own = boundaryOf(file);
  readFileSync(join(root, file), 'utf8')
    .split('\n')
    .forEach((line, i) => {
      for (const m of line.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)['"](\.{1,2}\/[^'"]+)['"]/g)) {
        const target = resolve(root, dirname(file), m[1]);
        if (relative(own, target).startsWith('..')) found.push(`${file}:${i + 1} imports ${m[1]}`);
      }
    });
}

if (found.length) {
  console.error(`These imports reach outside their own package:\n${found.join('\n')}\nImport the other package by name (such as '@boardgamecommons/core'), adding what you need to its package.json "exports".`);
  process.exit(1);
}
console.log(`boundaries ok: ${files.length} files import other packages by name only`);
