// Fails when the old project name appears in a tracked file or path outside the allowlist.
// The project was Boardfolk until 2026-11-28; AGENTS.md says which paths keep the name and why.
// Usage: node scripts/check-names.ts   (npm run check runs it before scripts/mvp-check)
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// Whole paths that record or explain the old name.
const keepPath = /^(docs\/research\/(reports|extracts|reviews)\/|prototypes\/|docs\/product\/original-plan\.md$|docs\/decisions\.tsv$|AGENTS\.md$|GLOSSARY\.md$|scripts\/check-names\.ts$)/;
// Tokens that keep the old name anywhere: the sibling asset folder, the proposal title and
// the unrenamed research file names that docs link to.
const keepToken =
  /boardfolk-reference-assets|Boardfolk: Game Development Framework, SDK and Creator Ecosystem|(?:\d\d-)?Boardfolk-[A-Za-z0-9-]+\.(?:md|txt)/gi;

const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const found: string[] = [];
for (const file of files) {
  if (keepPath.test(file)) continue;
  if (/boardfolk/i.test(file.replace(keepToken, ''))) found.push(`${file} (path)`);
  readFileSync(file, 'utf8')
    .split('\n')
    .forEach((line, i) => {
      if (/boardfolk/i.test(line.replace(keepToken, ''))) found.push(`${file}:${i + 1}`);
    });
}

if (found.length) {
  console.error(`The project is called Board Game Commons (command: bgc). The old name appears in:\n${found.join('\n')}\nRename it, or add the path to keepPath in scripts/check-names.ts and to AGENTS.md if it must keep the name.`);
  process.exit(1);
}
console.log(`names ok: no stray old name in ${files.length} tracked files`);
