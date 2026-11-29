// C-6 (proxy): agent skills (SKILL.md, ≤10) and a locked rules schema (state/phases/actions/invariants +
// [NEEDS DECISION] cards) for the creator's own coding agent.
// Acceptance: a designer's agent builds a reference game from rules + CSV.
// Proxy (ADR 0002): no designer or live coding agent takes part, since an offline, deterministic check cannot run a
// paid LLM. A script runs the skills' documented command sequence from the template rules.json and a 60-card CSV
// fixture instead. Whether real designers and agents succeed stays hypothesis H-4, tested by E-2.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cli, jsonOut, root, withStack } from './lib.ts';
import { digest } from '../packages/cli/src/rules.ts';

const skills = join(root, 'packages/cli/skills');
const csv = join(root, 'checks/fixtures/deck60/cards.csv');
const readRules = (dir: string) => JSON.parse(readFileSync(join(dir, 'rules.json'), 'utf8'));
const writeRules = (dir: string, rules: object) => writeFileSync(join(dir, 'rules.json'), JSON.stringify(rules, null, 2));

async function made(name: string, extra: string[] = []) {
  const cwd = mkdtempSync(join(tmpdir(), 'bgc-c6-'));
  const run = await cli(['init', name, '--template', 'cards', ...extra], { cwd });
  assert.equal(run.code, 0, run.stderr);
  // Stands in for the Designer's `npm install`: push bundles ui/, which imports the presentation stack.
  symlinkSync(join(root, 'node_modules'), join(cwd, name, 'node_modules'), 'junction');
  return join(cwd, name);
}

test('the skills (at most 10) ship with valid frontmatter, and init copies them with a valid locked rules.json', async () => {
  const names = readdirSync(skills);
  assert.ok(names.length >= 1 && names.length <= 10, `${names.length} skills`);
  for (const name of names) {
    const text = readFileSync(join(skills, name, 'SKILL.md'), 'utf8');
    assert.ok(text.split('\n').length <= 500, `${name} is over 500 lines`);
    const front = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/)?.[1];
    assert.ok(front, `${name} has no YAML frontmatter`);
    const fields = Object.fromEntries(front.split(/\r?\n/).map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1).trim()]));
    assert.equal(fields.name, name);
    assert.ok(fields.description && fields.description.length <= 200, `${name} description is empty or over 200 characters`);
    // A body an agent can act on: real instructions that name the bgc commands to run.
    const body = text.slice(text.indexOf('---', 3) + 3).split(/\r?\n/).filter((l) => l.trim());
    assert.ok(body.length >= 10, `${name} has a ${body.length}-line body`);
    assert.match(body.join(' '), /`[^`]*bgc [a-z]/, `${name} names no bgc command`);
  }
  const template = JSON.parse(readFileSync(join(root, 'packages/cli/templates/cards/rules.json'), 'utf8'));
  assert.equal(template.status, 'locked');
  assert.equal(template.lockedSha256, digest(template), 'the template rules.json matches its lock');

  const dir = await made('skilled');
  for (const to of ['.agents/skills', '.claude/skills'])
    for (const name of names) assert.equal(readFileSync(join(dir, to, name, 'SKILL.md'), 'utf8'), readFileSync(join(skills, name, 'SKILL.md'), 'utf8'));
  // ADR 0006 (e): AGENTS.md points the agent at the version-matched upstream PixiJS skill, never a copy of it.
  assert.match(readFileSync(join(dir, 'AGENTS.md'), 'utf8'), /node_modules\/pixi\.js\/skills\/pixijs\/SKILL\.md/);
  const check = await cli(['rules', 'check', dir, '--json']);
  assert.equal(check.code, 0, check.stderr);
  assert.equal(readRules(dir).gameId, 'skilled');
});

test('the schema validates a filled rules.json; lock writes status and digest; check passes it', async () => {
  const dir = await made('locking');
  const filled = { ...readRules(dir), status: 'draft', lockedSha256: null };
  writeRules(dir, filled);
  assert.notEqual((await cli(['rules', 'check', dir, '--json'])).code, 0, 'a draft does not pass check');

  const locked = await cli(['rules', 'lock', dir, '--json']);
  assert.equal(locked.code, 0, locked.stderr);
  const after = readRules(dir);
  assert.equal(after.status, 'locked');
  assert.match(after.lockedSha256, /^[0-9a-f]{64}$/);
  const check = await cli(['rules', 'check', dir, '--json']);
  assert.equal(check.code, 0, check.stderr);
  const { ok, locked: isLocked, unresolvedDecisions } = jsonOut(check);
  assert.deepEqual({ ok, locked: isLocked, unresolvedDecisions }, { ok: true, locked: true, unresolvedDecisions: 0 });

  writeRules(dir, { ...filled, state: [{ ...filled.state[0], visibility: 'hidden' }] });
  const bad = await cli(['rules', 'lock', dir, '--json']);
  assert.notEqual(bad.code, 0, 'lock refuses a rules.json the schema rejects');
  assert.match(bad.stderr, /state\[0\]\.visibility must be one of/);
});

test('an unresolved [NEEDS DECISION] card, or an edit after locking, is refused by lock, check and push', async () => {
  await withStack(async (stack) => {
    const open = await made('undecided');
    const rules = readRules(open);
    writeRules(open, { ...rules, decisions: [...rules.decisions, { id: 'hand-size', tag: '[NEEDS DECISION]', question: 'How many cards in a hand?', options: ['3', '5'], resolution: null }] });
    for (const args of [['rules', 'lock', open], ['rules', 'check', open], ['push', open, '--registry', stack.apiUrl]]) {
      const run = await cli([...args, '--json']);
      assert.notEqual(run.code, 0, `${args[0]} ${args[1]} accepted an unresolved decision`);
      assert.match(run.stderr, /Decision "hand-size" is still \[NEEDS DECISION\]/, args.join(' '));
    }
    assert.equal(jsonOut(await cli(['rules', 'check', open, '--json'])).unresolvedDecisions, 1);
    assert.equal(readRules(open).lockedSha256, rules.lockedSha256, 'a refused lock writes nothing');

    const draft = await made('drafted');
    writeRules(draft, { ...readRules(draft), status: 'draft', lockedSha256: null });
    const pushDraft = await cli(['push', draft, '--registry', stack.apiUrl, '--json']);
    assert.notEqual(pushDraft.code, 0, 'push accepted a draft rules.json');

    for (const [what, edit] of [
      ['an action', (r: any) => ({ ...r, actions: [{ ...r.actions[0], illegalReason: 'No.' }] })],
      ['an invariant', (r: any) => ({ ...r, invariants: r.invariants.slice(1) })],
    ] as const) {
      const dir = await made(`edited-${what.split(' ')[1]}`);
      writeRules(dir, edit(readRules(dir)));
      for (const args of [['rules', 'check', dir], ['push', dir, '--registry', stack.apiUrl]]) {
        const run = await cli([...args, '--json']);
        assert.notEqual(run.code, 0, `${args[0]} accepted ${what} edited after locking`);
        assert.match(run.stderr, /changed after it was locked/, args.join(' '));
      }
    }
  });
});

test('the skills workflow, scripted: init from a 60-card CSV, lock, check, fuzz, bots, push', async () => {
  await withStack(async (stack) => {
    const dir = await made('reference', ['--csv', csv]);
    assert.ok(existsSync(join(dir, 'assets/card-60.png')), 'the CSV images are imported');
    assert.equal((readFileSync(join(dir, 'src/cards.ts'), 'utf8').match(/"image": "assets\//g) ?? []).length, 60);
    const step = async (args: string[]) => {
      const run = await cli([...args, '--json']);
      assert.equal(run.code, 0, `${args.join(' ')}: ${run.stderr}`);
      return jsonOut(run);
    };
    // The designer's agent writes the rules as a draft (here: one more decision, resolved), then locks them.
    const authored = readRules(dir);
    writeRules(dir, { ...authored, status: 'draft', lockedSha256: null, decisions: [...authored.decisions, { id: 'deck-size', tag: '[NEEDS DECISION]', question: 'How many cards does the deck hold?', options: ['52', '60'], resolution: '60, one per CSV row' }] });
    assert.notEqual((await cli(['rules', 'check', dir, '--json'])).code, 0, 'an unlocked draft does not pass check');
    await step(['rules', 'lock', dir]);
    assert.notEqual(readRules(dir).lockedSha256, authored.lockedSha256, 'the lock covers the authored rules');
    assert.equal((await step(['rules', 'check', dir])).ok, true);
    assert.deepEqual(await step(['fuzz', dir, '--seeds', '20']), { leaks: 0, nondeterministic: 0 });
    const bots = await step(['bots', dir, '--matches', '20']);
    assert.equal(bots.completed, 20);
    assert.equal(bots.deadlocks, 0);
    const pushed = await step(['push', dir, '--registry', stack.apiUrl]);
    assert.match(pushed.versionId, /^reference@1\.0\.0\+[0-9a-f]{64}$/);
    assert.equal((await fetch(pushed.link)).status, 200);
  });
});
