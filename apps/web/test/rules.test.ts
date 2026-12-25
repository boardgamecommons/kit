// Unit tests for shell rulebook copy, Harbour Watch plain-language guards, and live Turn Phases badges.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HARBOUR_WATCH_RULES_SPEC,
  SHELL_RULEBOOKS,
  rulebookFor,
  type GameRulebook,
} from '../src/rules.ts';
import { liveTurnPhaseBadge } from '../src/turn-phase.ts';

function rulebookText(rb: GameRulebook): string {
  return [
    rb.title,
    rb.seats,
    ...rb.sections.flatMap((s) => [
      s.label,
      s.badge ?? '',
      s.summary,
      ...(s.steps ?? []),
      ...(s.bullets ?? []).flatMap((b) => [b.term ?? '', b.text]),
      s.footnote ?? '',
    ]),
  ].join('\n');
}

test('Terraces rulebook matches the implemented 6x6 garden bed game and drops irrigation copy', () => {
  const rb = SHELL_RULEBOOKS.terraces;
  assert.ok(rb, 'terraces rulebook exists');
  assert.equal(rb.seats, '2–4 players');
  assert.deepEqual(
    rb.sections.map((s) => s.id),
    ['overview', 'roles-setup', 'turn-phases', 'actions', 'win-conditions'],
  );

  const text = rulebookText(rb).toLowerCase();
  for (const required of [
    '6×6',
    '40-tile',
    'herb',
    'bloom',
    'vine',
    'pond',
    '2 tiles',
    'hidden',
    'side',
    'corners do not count',
    'same-kind',
    'draw',
    'undo',
    'board is full',
    'highest score wins',
    'ties share the win',
  ]) {
    assert.ok(text.includes(required), `Terraces rulebook should mention "${required}"`);
  }

  for (const forbidden of ['market', 'elevation', 'contour', 'spring', 'irrigat', 'valley', 'crop']) {
    assert.ok(!text.includes(forbidden), `Terraces rulebook must not mention "${forbidden}"`);
  }
});

test('Harbour Watch rulebook uses plain language with zero internal engine identifiers', () => {
  assert.equal(HARBOUR_WATCH_RULES_SPEC.gameId, 'harbour-watch', 'HARBOUR_WATCH_RULES_SPEC remains exported');

  const rb = SHELL_RULEBOOKS['harbour-watch'];
  assert.ok(rb, 'harbour-watch rulebook exists');
  const text = rulebookText(rb);
  const lower = text.toLowerCase();

  for (const required of ['wardens', 'smugglers', 'harbourmaster', 'inspector', 'search', 'detain', '26-crate']) {
    assert.ok(lower.includes(required), `Harbour Watch rulebook should mention "${required}"`);
  }

  for (const forbidden of [
    /\bx1\b/i,
    /\bx2\b/i,
    /\bw1\b/i,
    /cards\.csv/i,
    /match rng/i,
    /in no frame/i,
    /\bseat:/i,
    /\bvote:/i,
    /\bcard:/i,
    /\broles-stay-hidden\b/i,
    /\bstamps-anonymous\b/i,
    /\bcrates-conserved\b/i,
    /\bgame-ends\b/i,
  ]) {
    assert.doesNotMatch(text, forbidden, `Harbour Watch rulebook must not expose internal token ${forbidden}`);
  }
});

test('No rulebook section hardcodes an Active badge and Turn Phases has no static badge', () => {
  const all = [...Object.values(SHELL_RULEBOOKS), rulebookFor('custom-game')];
  for (const rb of all) {
    for (const sec of rb.sections) {
      assert.notEqual(sec.badge, 'Active', `${rb.gameId}/${sec.id} must not hardcode badge "Active"`);
    }
    const turnPhases = rb.sections.find((s) => s.id === 'turn-phases');
    assert.ok(turnPhases, `${rb.gameId} has turn-phases section`);
    assert.equal(turnPhases.badge, undefined, `${rb.gameId}/turn-phases must not have a static badge`);
  }
});

test('liveTurnPhaseBadge returns a live phase label only during an active match', () => {
  assert.equal(liveTurnPhaseBadge(null), undefined);
  assert.equal(liveTurnPhaseBadge(undefined), undefined);
  assert.equal(liveTurnPhaseBadge({ outcome: { winners: ['s0'] }, view: { phase: 'place' } }), undefined);
  assert.equal(liveTurnPhaseBadge({ outcome: null, view: { phase: 'place' } }), 'In play · Place');
  assert.equal(liveTurnPhaseBadge({ outcome: null, view: { phase: 'draw' } }), 'In play · Draw');
  assert.equal(liveTurnPhaseBadge({ outcome: null, view: { phase: 'nominate' } }), 'In play · Nominate');
  assert.equal(liveTurnPhaseBadge({ outcome: null, view: { phase: 'over' } }), 'In play');
  assert.equal(liveTurnPhaseBadge({ outcome: null, view: {} }), 'In play');
  assert.equal(liveTurnPhaseBadge({ outcome: null, view: null }), 'In play');
});
