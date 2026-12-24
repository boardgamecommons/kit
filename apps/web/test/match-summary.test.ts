import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resultLine } from '../src/share-image.ts';
import { buildStandings, computeMatchResult, formatCompletionDate, formatDuration, levelLabel, outcomeLabel, sideResult } from '../src/match-summary.ts';

test('computeMatchResult classifies a win, a shared win, a loss, no winner, and a spectator', () => {
  assert.equal(computeMatchResult({ winners: ['s0'] }, 's0'), 'win');
  assert.equal(computeMatchResult({ winners: ['s1'] }, 's0'), 'loss');
  assert.equal(computeMatchResult({ winners: ['s0', 's1'] }, 's0'), 'shared');
  assert.equal(computeMatchResult({ winners: ['s0', 's1'] }, 's2'), 'loss');
  assert.equal(computeMatchResult({ winners: [] }, 's0'), 'none');
  assert.equal(computeMatchResult({ winners: ['s0'] }, null), null);
  assert.equal(outcomeLabel('win'), 'Win');
  assert.equal(outcomeLabel('loss'), 'Loss');
  assert.equal(outcomeLabel('shared'), 'Shared win');
});

test('buildStandings sorts lowest-first for Hearts-style games and highest-first for Terraces-style games', () => {
  const hearts = buildStandings(['s0', 's1', 's2', 's3'], {
    winners: ['s0'],
    scores: { s0: 28, s1: 104, s2: 54, s3: 67 },
  });
  assert.equal(hearts.hasScores, true);
  assert.deepEqual(
    hearts.rows.map((r) => ({ seat: r.seat, rank: r.rank, score: r.score, isWinner: r.isWinner })),
    [
      { seat: 's0', rank: 1, score: 28, isWinner: true },
      { seat: 's2', rank: 2, score: 54, isWinner: false },
      { seat: 's3', rank: 3, score: 67, isWinner: false },
      { seat: 's1', rank: 4, score: 104, isWinner: false },
    ],
  );

  const terraces = buildStandings(['s0', 's1', 's2'], {
    winners: ['s1'],
    scores: { s0: 14, s1: 29, s2: 21 },
  });
  assert.equal(terraces.hasScores, true);
  assert.deepEqual(
    terraces.rows.map((r) => ({ seat: r.seat, rank: r.rank, score: r.score, isWinner: r.isWinner })),
    [
      { seat: 's1', rank: 1, score: 29, isWinner: true },
      { seat: 's2', rank: 2, score: 21, isWinner: false },
      { seat: 's0', rank: 3, score: 14, isWinner: false },
    ],
  );

  // Zero score winner and tied runners-up.
  const zeroWin = buildStandings(['s0', 's1', 's2'], {
    winners: ['s2'],
    scores: { s0: 12, s1: 12, s2: 0 },
  });
  assert.deepEqual(
    zeroWin.rows.map((r) => ({ seat: r.seat, rank: r.rank, score: r.score })),
    [
      { seat: 's2', rank: 1, score: 0 },
      { seat: 's0', rank: 2, score: 12 },
      { seat: 's1', rank: 2, score: 12 },
    ],
  );
});

test('buildStandings handles games without Outcome.scores cleanly', () => {
  const hex = buildStandings(['s0', 's1'], { winners: ['s1'] });
  assert.equal(hex.hasScores, false);
  assert.deepEqual(
    hex.rows.map((r) => ({ seat: r.seat, rank: r.rank, score: r.score, isWinner: r.isWinner })),
    [
      { seat: 's1', rank: 1, score: null, isWinner: true },
      { seat: 's0', rank: 2, score: null, isWinner: false },
    ],
  );
});

test('with no winner, nobody ranks above anybody', () => {
  assert.deepEqual(buildStandings(['s0', 's1'], { winners: [] }).rows.map((r) => r.rank), [1, 1]);
});

test('winners share first place even when their own scores differ', () => {
  const { rows } = buildStandings(['s0', 's1', 's2'], { winners: ['s0', 's2'], scores: { s0: 12, s1: 9, s2: 11 } });
  assert.deepEqual(rows.map((r) => [r.seat, r.rank]), [['s0', 1], ['s2', 1], ['s1', 3]]);
});

test('formatDuration and formatCompletionDate handle edge cases cleanly', () => {
  assert.equal(formatDuration(0), '0s');
  assert.equal(formatDuration(42_000), '42s');
  assert.equal(formatDuration(684_000), '11m 24s');
  assert.equal(formatDuration(3_900_000), '1h 5m');
  assert.equal(formatDuration(3_600_000), '1h');
  assert.equal(formatDuration(null), null);
  assert.equal(formatDuration(-10), null);

  const now = new Date(2026, 11, 22, 14, 0, 0).getTime();
  assert.equal(formatCompletionDate(now - 10_000, now), 'Today');
  assert.equal(formatCompletionDate(now - 86_400_000, now), 'Yesterday');
  const older = new Date(2026, 11, 10, 10, 0, 0).getTime();
  assert.ok(formatCompletionDate(older, now));
  assert.equal(formatCompletionDate(null, now), null);
});

test('a team wins as one, and a table that plays together wins or loses as one', () => {
  const seats = ['s0', 's1', 's2', 's3'];
  const teams = { s0: 'Red', s1: 'Blue', s2: 'Red', s3: 'Blue' };
  const blue = { winners: ['s1', 's3'], teamScores: { Red: 310, Blue: 505 } };
  assert.equal(computeMatchResult(blue, 's3', teams), 'win');
  assert.equal(computeMatchResult(blue, 's0', teams), 'loss');
  assert.equal(resultLine(blue.winners, {}, sideResult(blue, teams)), 'Blue won');
  assert.deepEqual(buildStandings(seats, blue, teams).rows.map((r) => [r.seat, r.rank, r.score]), [['s1', 1, 505], ['s3', 1, 505], ['s0', 2, 310], ['s2', 2, 310]]);
  assert.deepEqual(buildStandings(seats, { winners: ['s0', 's2'] }, teams).rows.map((r) => [r.seat, r.rank]), [['s0', 1], ['s2', 1], ['s1', 2], ['s3', 2]]);

  const tie = { winners: seats };
  assert.equal(computeMatchResult(tie, 's0', teams), 'shared');
  assert.equal(sideResult(tie, teams)!.who, 'Red and Blue');
  // One player of a team, so it is that player who won.
  assert.equal(sideResult({ winners: ['s0'] }, teams), null);
  assert.equal(sideResult({ winners: ['s0', 's2'] }), null);

  const won = { winners: seats, together: { won: true, level: 3, levels: 5 } };
  const lost = { winners: [], together: { won: false, level: 0 } };
  assert.equal(computeMatchResult(won, 's0'), 'win');
  assert.equal(computeMatchResult(lost, 's0'), 'loss');
  assert.deepEqual([won, lost].map((o) => resultLine(o.winners, {}, sideResult(o))), ['The table won', 'The table lost']);
  assert.deepEqual([won, lost, tie].map(levelLabel), ['Level 3 of 5', 'Level 0', null]);
});
