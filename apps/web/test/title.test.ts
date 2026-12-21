import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const shellSrc = readFileSync(new URL('../src/shell.tsx', import.meta.url), 'utf8');
const buildSrc = readFileSync(new URL('../build.ts', import.meta.url), 'utf8');

test('shell.tsx defines useDocumentTitle and calls it across all five shell views', () => {
  assert.match(shellSrc, /export function useDocumentTitle\(/);
  assert.match(shellSrc, /useDocumentTitle\(formatShellTitle\('Play'\)\)/);
  assert.match(shellSrc, /useDocumentTitle\(formatShellTitle\('Your Turn'\)\)/);
  assert.match(shellSrc, /useDocumentTitle\(formatShellTitle\(game \? `Start a Table of \$\{game\.name\}` : 'Start a Table'\)\)/);
  assert.match(shellSrc, /useDocumentTitle\(formatShellTitle\(gameName \? `\$\{gameName\} Playtest Results` : 'Playtest Results'\)\)/);
  assert.match(shellSrc, /useDocumentTitle\(formatShellTitle\(gameName \? `\$\{gameName\} — Table \$\{shortId\}` : `Table \$\{shortId\}`\)\)/);
});

test('standalone build.ts retains Board Game Commons fallback title', () => {
  assert.match(buildSrc, /<title>Board Game Commons<\/title>/);
});
