// R-6: playtest analytics per build: win rate by seat, match length, abandonment, end-of-match feedback.
// Acceptance: Creator dashboard shows them per version (ADR 0003, as amended).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { symlinkSync, cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Seat, api, browser, createTable, join as joinTable, push, root, withStack, type Stack } from './lib.ts';

const STALE_MS = 2000;
const axeSource = readFileSync(join(root, 'node_modules/axe-core/axe.min.js'), 'utf8');

// The Tier A rules A-1 applies to every shell page (A-1.test.ts keeps its own copy): axe critical and
// contrast, nothing clipped or scrolling sideways, 44 px targets on mobile.
async function audit(page: any, mobile: boolean, where: string) {
  await page.evaluate(axeSource);
  const r = await page.evaluate(async () => (window as any).axe.run(document, { resultTypes: ['violations'] }));
  const bad = r.violations.filter((v: any) => v.impact === 'critical' || v.id === 'color-contrast');
  assert.deepEqual(bad.map((v: any) => `${v.id}: ${v.nodes.map((n: any) => n.target).join(' ')}`), [], `${where}: axe`);
  const layout = await page.evaluate((mobile: boolean) => {
    const w = document.documentElement.clientWidth;
    const problems: string[] = [];
    if (document.documentElement.scrollWidth > w + 1) problems.push(`page scrolls sideways (${document.documentElement.scrollWidth} > ${w})`);
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      const b = el.getBoundingClientRect();
      if (!b.width || !b.height || getComputedStyle(el).visibility === 'hidden') continue;
      if (!el.closest('[data-scroll-x]') && (b.right > w + 1 || b.left < -1)) problems.push(`clipped: ${el.tagName}.${el.className}`);
      if (mobile && el.matches('button, a[href], input, select, textarea') && (b.width < 44 || b.height < 44)) problems.push(`small target: ${el.tagName} ${Math.round(b.width)}x${Math.round(b.height)}`);
    }
    return problems.slice(0, 10);
  }, mobile);
  assert.deepEqual(layout, [], `${where}: layout`);
}

/** Seat s0 (the check) plays its first legal move against the s1 bot until the game ends. */
async function playOut(stack: Stack, tableId: string, token: string) {
  const s = new Seat(stack, tableId, token);
  let f = await s.connect();
  for (let i = 0; !f.outcome; i++) {
    assert.ok(i < 200, 'the match ended');
    s.send({ t: 'move', move: f.legalMoves[0], clientMoveId: `m${i}` });
    f = await s.turnAfter(f.seq, 30_000);
  }
  s.close();
  return { winners: f.outcome.winners, moves: f.log.length };
}

const round = (x: number, dp: number) => Math.round(x * 10 ** dp) / 10 ** dp;
const mid = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

test('per-version win rate by seat, match length, abandonment and feedback, on the API and the creator dashboard', async () => {
  await withStack(async (stack) => {
    const dir = mkdtempSync(join(tmpdir(), 'bgc-r6-'));
    cpSync(join(root, 'packages/games/hex'), dir, { recursive: true, filter: (f) => !f.includes('node_modules') });
    // The copy builds its UI against the workspace's stack, as a Designer's npm install would provide.
    symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'), 'junction');
    const manifest = () => JSON.parse(readFileSync(join(dir, 'bgc.json'), 'utf8'));
    writeFileSync(join(dir, 'bgc.json'), JSON.stringify({ ...manifest(), version: '1.0.0' }));
    const v1 = await push(stack, dir);
    const link = v1.linkToken;

    type Played = { tableId: string; token: string; winners: string[]; moves: number; ms: number };
    const match = async (): Promise<Played> => {
      const t0 = Date.now();
      const { tableId } = await createTable(stack, link, 2, [1]);
      const { token } = await joinTable(stack, tableId, 'tester');
      return { tableId, token, ...(await playOut(stack, tableId, token)), ms: Date.now() - t0 };
    };
    const on1: Played[] = [];
    for (let i = 0; i < 3; i++) on1.push(await match());
    // A tester who makes one move and never comes back: abandoned once the table is STALE_MS quiet.
    const stale = await createTable(stack, link, 2, [1]);
    const staleSeat = await joinTable(stack, stale.tableId, 'gone');
    const gone = new Seat(stack, stale.tableId, staleSeat.token);
    const gf = await gone.connect();
    gone.send({ t: 'move', move: gf.legalMoves[0], clientMoveId: 'only' });
    await gone.frameAtLeast(gf.seq + 1, 30_000);
    gone.close();
    const staleSince = Date.now();

    // 1.1.0 scores every finished game as shared by both seats, so its win rates are a tie split.
    writeFileSync(join(dir, 'bgc.json'), JSON.stringify({ ...manifest(), version: '1.1.0' }));
    const src = readFileSync(join(dir, 'src/index.ts'), 'utf8');
    assert.ok(src.includes('{ winners: [s.winner] }'), 'the Hex outcome this check rewrites');
    writeFileSync(join(dir, 'src/index.ts'), src.replace('{ winners: [s.winner] }', "{ winners: ['s0', 's1'] }"));
    const v2 = await push(stack, dir);
    const on2: Played[] = [];
    for (let i = 0; i < 2; i++) on2.push(await match());
    assert.ok(on2.every((m) => m.winners.length === 2));

    // End-of-match feedback, one per seat per table, once the match has an outcome.
    const fb = (tableId: string, body: object) => api(stack, 'POST', `/api/v1/tables/${tableId}/feedback`, body);
    assert.equal((await fb(on1[0].tableId, { token: on1[0].token, rating: 5, comment: '  Great pacing.  ' })).status, 201);
    assert.equal((await fb(on1[1].tableId, { token: on1[1].token, rating: 2 })).status, 201);
    assert.equal((await fb(on2[0].tableId, { token: on2[0].token, rating: 4 })).status, 201);
    assert.equal((await fb(on1[0].tableId, { token: on1[0].token, rating: 3 })).status, 409, 'a second rating from one seat');
    assert.equal((await fb(stale.tableId, { token: staleSeat.token, rating: 3 })).status, 409, 'an unfinished match');
    for (const rating of [0, 6, 3.5, '4']) assert.equal((await fb(on1[2].tableId, { token: on1[2].token, rating })).status, 400, `rating ${rating}`);
    assert.equal((await fb(on1[2].tableId, { token: on1[2].token, rating: 3, comment: 'x'.repeat(1001) })).status, 400, 'a long comment');
    assert.equal((await fb(on1[2].tableId, { token: on2[0].token, rating: 3 })).status, 403, "another table's seat token");

    const analytics = (bearer?: string, gameId = 'hex') =>
      fetch(`${stack.apiUrl}/api/v1/games/${gameId}/analytics`, { headers: bearer ? { authorization: `Bearer ${bearer}` } : {} }).then(async (r) => ({ status: r.status, body: await r.json() }));
    assert.equal((await analytics()).status, 404, 'no token');
    assert.equal((await analytics('0'.repeat(32))).status, 404, 'wrong token');
    assert.equal((await analytics(link, 'nope')).status, 404, 'unknown game');
    assert.equal((await fetch(`${stack.shellUrl}/g/${'0'.repeat(32)}/dashboard`)).status, 404, 'dashboard of an unknown link');
    const other = await push(stack, `${root}/packages/games/terraces`);
    assert.equal((await analytics(other.linkToken)).status, 404, "another game's private link");

    await new Promise((r) => setTimeout(r, Math.max(0, STALE_MS + 200 - (Date.now() - staleSince))));
    const res = await analytics(link);
    assert.equal(res.status, 200);
    const a = res.body;
    assert.equal(a.gameId, 'hex');
    assert.deepEqual(a.versions.map((v: any) => [v.versionId, v.semver]), [[v2.versionId, '1.1.0'], [v1.versionId, '1.0.0']], 'newest first');
    const [r2, r1] = a.versions;

    assert.deepEqual(r1.matches, { total: 4, completed: 3, abandoned: 1, inProgress: 0, revoked: 0 });
    assert.deepEqual(r2.matches, { total: 2, completed: 2, abandoned: 0, inProgress: 0, revoked: 0 });
    assert.equal(r1.abandonmentRate, 0.25);
    assert.equal(r2.abandonmentRate, 0);

    const seatRates = (played: Played[]) =>
      ['s0', 's1'].map((seat) => {
        const won = played.filter((m) => m.winners.includes(seat));
        const credit = won.reduce((n, m) => n + 1 / m.winners.length, 0);
        return { seat, matches: played.length, wins: won.filter((m) => m.winners.length === 1).length, ties: won.filter((m) => m.winners.length > 1).length, winRate: round(credit / played.length, 4) };
      });
    assert.deepEqual(r1.winRateBySeat, seatRates(on1));
    assert.equal(r1.winRateBySeat[0].winRate + r1.winRateBySeat[1].winRate, 1);
    assert.deepEqual(r2.winRateBySeat, [{ seat: 's0', matches: 2, wins: 0, ties: 2, winRate: 0.5 }, { seat: 's1', matches: 2, wins: 0, ties: 2, winRate: 0.5 }]);

    for (const [r, played] of [[r1, on1], [r2, on2]] as const) {
      const moves = played.map((m) => m.moves);
      assert.equal(r.matchLength.avgMoves, round(moves.reduce((x, y) => x + y) / moves.length, 2));
      assert.equal(r.matchLength.medianMoves, mid(moves));
      // Seconds run from table creation to the final move, inside what the check measured around each match.
      // The lower bound is half the quickest measured match: the room's clock skips only the join and connect.
      const most = Math.max(...played.map((m) => m.ms)) / 1000;
      const least = Math.min(...played.map((m) => m.ms)) / 2000;
      for (const k of ['avgDurationSeconds', 'medianDurationSeconds']) assert.ok(r.matchLength[k] >= least && r.matchLength[k] <= most, `${k} ${r.matchLength[k]} within ${least}..${most}`);
    }

    const entries = (r: any) => r.feedback.entries.map((e: any) => ({ seat: e.seat, rating: e.rating, comment: e.comment })).sort((x: any, y: any) => y.rating - x.rating);
    assert.deepEqual([r1.feedback.count, r1.feedback.avgRating], [2, 3.5]);
    assert.deepEqual(entries(r1), [{ seat: 's0', rating: 5, comment: 'Great pacing.' }, { seat: 's0', rating: 2, comment: null }]);
    assert.deepEqual([r2.feedback.count, r2.feedback.avgRating], [1, 4]);

    await stack.restart();
    assert.deepEqual((await analytics(link)).body, a, 'the numbers survive a restart');

    const b = await browser();
    try {
      const dashboard = async (vp: { width: number; height: number; mobile: boolean }, expected: any) => {
        const ctx = await b.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.mobile, hasTouch: vp.mobile });
        const page = await ctx.newPage();
        await page.goto(`${stack.shellUrl}/g/${link}/dashboard`);
        await page.locator('[data-testid=analytics-dashboard][data-game-id=hex] [data-testid=version-analytics]').nth(1).waitFor();
        await audit(page, vp.mobile, `dashboard ${vp.width}`);
        const shown = await page.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>('[data-testid=version-analytics]')].map((v) => {
            const d = (sel: string) => ({ ...v.querySelector<HTMLElement>(`[data-testid=${sel}]`)!.dataset });
            return {
              versionId: v.dataset.versionId, semver: v.dataset.semver, matches: d('metric-matches'), abandonment: d('metric-abandonment'), length: d('metric-length'), feedback: d('feedback-summary'),
              seats: [...v.querySelectorAll<HTMLElement>('[data-testid=seat-win-rate]')].map((s) => ({ ...s.dataset })),
              entries: [...v.querySelectorAll('[data-testid=feedback-entry]')].map((e) => e.textContent),
            };
          }),
        );
        const s = (x: unknown) => String(x ?? '');
        assert.deepEqual(shown.map(({ entries, ...rest }) => rest), expected.versions.map((r: any) => ({
          versionId: r.versionId, semver: r.semver,
          matches: { testid: 'metric-matches', total: s(r.matches.total), completed: s(r.matches.completed), abandoned: s(r.matches.abandoned), inProgress: s(r.matches.inProgress) },
          abandonment: { testid: 'metric-abandonment', rate: s(r.abandonmentRate) },
          length: { testid: 'metric-length', avgMoves: s(r.matchLength.avgMoves), medianMoves: s(r.matchLength.medianMoves), avgSeconds: s(r.matchLength.avgDurationSeconds), medianSeconds: s(r.matchLength.medianDurationSeconds) },
          feedback: { testid: 'feedback-summary', count: s(r.feedback.count), avgRating: s(r.feedback.avgRating) },
          seats: r.winRateBySeat.map((w: any) => ({ testid: 'seat-win-rate', seat: w.seat, matches: s(w.matches), wins: s(w.wins), ties: s(w.ties), winRate: s(w.winRate) })),
        })), `dashboard ${vp.width} shows the API's numbers`);
        assert.deepEqual(shown.map((v) => v.entries.length), expected.versions.map((r: any) => r.feedback.count));
        // What a person reads, not only the data attributes: each number appears in the visible text.
        const pct = (x: number) => `${Math.round(x * 1000) / 10}%`;
        const text = await page.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>('[data-testid=version-analytics]')].map((v) => {
            const t = (sel: string) => v.querySelector<HTMLElement>(`[data-testid=${sel}]`)!.innerText;
            return { matches: t('metric-matches'), abandonment: t('metric-abandonment'), length: t('metric-length'), feedback: t('feedback-summary'), seats: [...v.querySelectorAll<HTMLElement>('[data-testid=seat-win-rate]')].map((s) => s.innerText) };
          }),
        );
        expected.versions.forEach((r: any, i: number) => {
          const shownText = text[i];
          assert.ok(shownText.matches.includes(`${r.matches.total}: ${r.matches.completed} finished, ${r.matches.abandoned} abandoned, ${r.matches.inProgress} in play`), shownText.matches);
          assert.ok(shownText.abandonment.includes(pct(r.abandonmentRate)), shownText.abandonment);
          assert.ok(shownText.length.includes(`${r.matchLength.avgMoves}, ${r.matchLength.medianMoves} moves`), shownText.length);
          assert.ok(r.feedback.count === 0 || shownText.feedback.includes(`average ${r.feedback.avgRating} of 5`), shownText.feedback);
          r.winRateBySeat.forEach((w: any, k: number) => assert.ok(shownText.seats[k].includes(pct(w.winRate)) && shownText.seats[k].includes(String(w.wins)), shownText.seats[k]));
        });
        return { ctx, shown };
      };
      const first = await dashboard({ width: 375, height: 812, mobile: true }, a);
      assert.ok(first.shown[1].entries.some((t) => t!.includes('Great pacing.')));
      await first.ctx.close();
      await (await dashboard({ width: 1440, height: 900, mobile: false }, a)).ctx.close();

      // A tester rates a finished 1.1.0 match from the table page, and the rating reaches the dashboard.
      const ctx = await b.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
      const page = await ctx.newPage();
      const { tableId, joinUrl } = await createTable(stack, link, 2, [1]);
      await page.goto(joinUrl);
      await page.locator('input[name=nickname]').fill('phone');
      await page.locator('[data-testid=join]').click();
      await page.locator('[data-testid=seat-view][data-your-turn=true]').waitFor();
      assert.equal(await page.locator('[data-testid=feedback-form]').count(), 0, 'no feedback form mid-match');
      await playOut(stack, tableId, await page.evaluate(() => (window as any).__bgcToken));
      // With the summary closed, the game's own result has the phone's screen and the rating is one tap away.
      await page.locator('[data-testid=summary-close]').click();
      await page.getByRole('button', { name: 'Rate this game' }).click();
      await page.locator('[data-testid=feedback-form]').waitFor();
      await audit(page, true, 'finished table with feedback form');
      assert.equal(await page.locator('[data-testid=feedback-rating]').inputValue(), '', 'no rating is chosen for the player');
      assert.ok(await page.locator('[data-testid=feedback-submit]').isDisabled(), 'nothing to send until one is chosen');
      await page.locator('[data-testid=feedback-rating]').selectOption('1');
      await page.locator('[data-testid=feedback-comment]').fill('Played on my phone.');
      await page.locator('[data-testid=feedback-submit]').click();
      await page.locator('[data-testid=feedback-sent]').waitFor();
      await ctx.close();
      const after = (await analytics(link)).body;
      assert.deepEqual([after.versions[0].feedback.count, after.versions[0].feedback.avgRating], [2, 2.5]);
      const last = await dashboard({ width: 375, height: 812, mobile: true }, after);
      assert.ok(last.shown[0].entries.some((t) => t!.includes('Played on my phone.')));
      await last.ctx.close();
      // A table started just now is in play, not abandoned (read at once: the check's stale window is 2 s).
      await createTable(stack, link, 2, [1]);
      const live = (await analytics(link)).body.versions[0].matches;
      assert.deepEqual(live, { ...after.versions[0].matches, total: after.versions[0].matches.total + 1, inProgress: 1 });
    } finally {
      await b.close();
    }
  }, { analyticsStaleMs: STALE_MS });
});
