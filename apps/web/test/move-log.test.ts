// Full move log search, seat filter, sort toggle, and pagination (>50 entries) tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MOVE_LOG_PAGE_SIZE, queryMoveLog, type PublicLogEntry } from '../src/move-log.ts';

function makeEntries(count: number): PublicLogEntry[] {
  const seats = ['s0', 's1', 's2', 's3'];
  return Array.from({ length: count }, (_, i) => {
    const seq = i + 1;
    const seat = seats[i % seats.length];
    return {
      seq,
      seat,
      events: [{ type: 'hearts.play-card', card: seq === 42 ? 'QS' : `C${seq}`, summary: seq === 42 ? 'played Queen of Spades' : `played card #${seq}` }],
    };
  });
}

const seatNames: Record<string, string> = { s0: 'Alex', s1: 'Maya', s2: 'Elena', s3: 'Liam' };
const seatName = (s: string) => seatNames[s] ?? s;
const formatEntry = (e: PublicLogEntry) => e.events.map((ev) => String(ev.summary ?? ev.type)).join('; ');

test('queryMoveLog paginates beyond 50 entries and supports newest/oldest sorting', () => {
  const entries = makeEntries(120);

  const page1 = queryMoveLog(entries, { query: '', seat: 'all', order: 'newest', visibleCount: MOVE_LOG_PAGE_SIZE, seatName, formatEntry });
  assert.equal(page1.totalEntries, 120);
  assert.equal(page1.totalMatches, 120);
  assert.equal(page1.items.length, 50);
  assert.equal(page1.hasMore, true);
  assert.equal(page1.remaining, 70);
  assert.equal(page1.items[0].entry.seq, 120);
  assert.equal(page1.items[49].entry.seq, 71);

  const page2 = queryMoveLog(entries, { query: '', seat: 'all', order: 'newest', visibleCount: 100, seatName, formatEntry });
  assert.equal(page2.items.length, 100);
  assert.equal(page2.remaining, 20);

  const page3 = queryMoveLog(entries, { query: '', seat: 'all', order: 'newest', visibleCount: 150, seatName, formatEntry });
  assert.equal(page3.items.length, 120);
  assert.equal(page3.hasMore, false);
  assert.equal(page3.remaining, 0);
  assert.equal(page3.items[119].entry.seq, 1);

  const oldest = queryMoveLog(entries, { query: '', seat: 'all', order: 'oldest', visibleCount: MOVE_LOG_PAGE_SIZE, seatName, formatEntry });
  assert.equal(oldest.items[0].entry.seq, 1);
  assert.equal(oldest.items[49].entry.seq, 50);
  assert.equal(oldest.items[0].moveIndex, 1);
});

test('queryMoveLog filters by keyword and seat', () => {
  const entries = makeEntries(120);

  const byText = queryMoveLog(entries, { query: 'queen of spades', seat: 'all', order: 'oldest', visibleCount: 50, seatName, formatEntry });
  assert.equal(byText.totalMatches, 1);
  assert.equal(byText.items[0].entry.seq, 42);
  assert.equal(byText.items[0].seatName, 'Maya');

  const bySeat = queryMoveLog(entries, { query: '', seat: 's1', order: 'oldest', visibleCount: 50, seatName, formatEntry });
  assert.equal(bySeat.totalMatches, 30);
  assert.ok(bySeat.items.every((item) => item.entry.seat === 's1'));

  const bySeatAndQuery = queryMoveLog(entries, { query: 'queen', seat: 's0', order: 'oldest', visibleCount: 50, seatName, formatEntry });
  assert.equal(bySeatAndQuery.totalMatches, 0);

  const byMoveNum = queryMoveLog(entries, { query: '#108', seat: 'all', order: 'newest', visibleCount: 50, seatName, formatEntry });
  assert.equal(byMoveNum.totalMatches, 1);
  assert.equal(byMoveNum.items[0].entry.seq, 108);
});

test('an answer nobody else is told of is not listed or counted, and the moves after it keep their places', () => {
  const entries = makeEntries(4);
  entries[1] = { seq: 2, seat: '', events: [] };
  const page = queryMoveLog(entries, { query: '', seat: 'all', order: 'oldest', visibleCount: 50, seatName, formatEntry });
  assert.deepEqual(page.items.map((x) => x.entry.seq), [1, 3, 4]);
  assert.deepEqual([page.totalEntries, page.totalMatches], [3, 3]);
  const all = queryMoveLog(makeEntries(4), { query: '', seat: 'all', order: 'oldest', visibleCount: 50, seatName, formatEntry });
  assert.deepEqual(page.items, all.items.filter((x) => x.entry.seq !== 2));
});
