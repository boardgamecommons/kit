// Voice notes on a host (boardgamecommons#178), with a stand-in that writes recordings out: each recording here carries its own script.
// What gets through, what never leaves the host, who can fetch it, and what is left of it afterwards.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join as path } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { api, push, root, Seat, withStack, type Stack } from '../../../checks/lib.ts';
import { readBody } from '../src/body.ts';
import { refusedIn } from '../src/filter.ts';
import { catalogFile, roomsDir } from '../src/miniflare.ts';
import { exportHost, importHost, startStack } from '../src/stack.ts';
import { OVER_SHARE, audioType, judge, readNote, transcriberFrom, type Transcriber, type WrittenOut } from '../src/voice.ts';

const DAY = 86_400_000;
const post = (stack: Stack, at: string, body: object) => api(stack, 'POST', `/api/v1${at}`, body);

/** A recording that says these words, half a second each. A script that starts with "!" makes the stand-in misbehave. */
const recording = (script: string, pad = 0) => {
  const text = Buffer.from(script);
  const head = Buffer.alloc(16);
  head.write('RIFF', 0);
  head.write('WAVE', 8);
  head.writeUInt32LE(text.length, 12);
  return Buffer.concat([head, text, Buffer.alloc(pad)]);
};
const wordsOf = (said: string) => said.split(' ').filter(Boolean).map((text, i) => ({ text, from: i / 2, to: i / 2 + 0.4 }));
const heard: string[] = [];
let gate: Promise<void> | null = null;
const transcribe: Transcriber = async (bytes, type) => {
  const b = Buffer.from(bytes);
  assert.equal(type, 'audio/wav');
  const script = b.subarray(16, 16 + b.readUInt32LE(12)).toString();
  heard.push(script);
  if (script === '!broken') throw new Error('the words were: secret');
  if (script === '!garbled') return { text: 'secret' } as unknown as WrittenOut;
  if (script === '!long') return { seconds: 300, words: [] };
  if (script.startsWith('!slow ')) await gate;
  // Heard as it is the first time, and as something harmless from then on.
  if (script.startsWith('!once ') && heard.filter((s) => s === script).length > 1) return { seconds: 2, words: wordsOf('quite a nice move') };
  const words = wordsOf(script.replace(/^!(slow|once) /, ''));
  return { seconds: Math.max(1, words.length / 2), words };
};

type Note = { id: string; levels?: number[]; screams?: number[][] };
async function send(stack: Stack, tableId: string, token: string, note: Note | string, file: Buffer | null) {
  const form = new FormData();
  form.set('note', typeof note === 'string' ? note : JSON.stringify({ levels: [0.2, 1], screams: [], ...note }));
  if (file) form.set('file', new Blob([new Uint8Array(file)], { type: 'text/html' }));
  const res = await fetch(`${stack.apiUrl}/api/v1/tables/${tableId}/voice`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form });
  return { status: res.status, body: (await res.json()) as any };
}
const fetchNote = (stack: Stack, tableId: string, token: string | null, id: string) =>
  fetch(`${stack.apiUrl}/api/v1/tables/${tableId}/voice/${encodeURIComponent(id)}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
const isNote = (id: string) => (m: any) => m.t === 'chat' && m.message.id === id;

async function table(stack: Stack, link?: string, visibility = 'private') {
  const linkToken = link ?? (await push(stack, `${root}/packages/games/hex`)).linkToken;
  const { tableId } = (await post(stack, '/tables', { linkToken, seats: 2, visibility, testerId: 'ana' })).body;
  const seats: { seat: Seat; token: string }[] = [];
  for (const who of ['Ana', 'Ben']) {
    const { token } = (await post(stack, `/tables/${tableId}/join`, { nickname: who, testerId: who.toLowerCase() })).body;
    seats.push({ seat: new Seat(stack, tableId, token), token });
  }
  for (const { seat } of seats) await seat.connect();
  return { linkToken, tableId, ana: seats[0], ben: seats[1], close: () => seats.forEach(({ seat }) => seat.close()) };
}
/** What the rooms on this host hold in one of their tables. */
const rows = (stack: Stack, sql: string) => readdirSync(roomsDir(stack.dataDir)).filter((f) => /^[0-9a-f]{64}\.sqlite$/.test(f)).flatMap((f) => {
  const db = new DatabaseSync(path(roomsDir(stack.dataDir), f), { readOnly: true });
  try {
    return db.prepare(sql).all();
  } finally {
    db.close();
  }
});
/** Everything the host has on disk. */
const onDisk = (dir: string) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => readFileSync(path(f.parentPath, f.name)).toString('latin1')).join('\n');

test('a note reaches the table as words and a recording, and only its players can fetch it', async () => {
  await withStack(async (stack) => {
    const { tableId, linkToken, ana, ben, close } = await table(stack);
    assert.equal(((await ben.seat.next((m: any) => m.t === 'chat-settings')) as any).settings.voice, true);
    const watcher = new Seat(stack, tableId, '');
    await watcher.connect();
    const file = recording('nice move Ben');
    const arrives = ben.seat.next(isNote('n/1'));
    const seen = watcher.next(isNote('n/1'));
    assert.deepEqual(await send(stack, tableId, ana.token, { id: 'n/1' }, file), { status: 200, body: {} });
    const { message } = (await arrives) as any;
    assert.deepEqual({ ...message, ts: 0 }, { id: 'n/1', seat: 's0', text: 'nice move Ben', ts: 0, voice: { seconds: 1.5, levels: [0.2, 1], words: ['nice', 'move', 'Ben'], screams: [] } });
    assert.equal('voice' in ((await seen) as any).message, false, 'someone watching gets the words');

    const res = await fetchNote(stack, tableId, ben.token, 'n/1');
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), file);
    assert.equal(res.headers.get('content-type'), 'audio/wav', 'what it is, not what its sender called it');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.match(res.headers.get('content-security-policy')!, /sandbox/);
    assert.equal(res.headers.get('cache-control'), 'no-store');

    const other = await table(stack, linkToken);
    for (const token of [null, 'nonsense', linkToken, other.ana.token]) {
      assert.equal((await fetchNote(stack, tableId, token, 'n/1')).status, 403);
      assert.equal((await send(stack, tableId, token ?? '', { id: 'x' }, file)).status, 403);
    }
    assert.equal((await fetchNote(stack, other.tableId, other.ana.token, 'n/1')).status, 404);

    // Sent twice, it arrives once, whether or not the first has been answered.
    const before = heard.length;
    const both = await Promise.all([send(stack, tableId, ana.token, { id: 'n2' }, file), send(stack, tableId, ana.token, { id: 'n2' }, file)]);
    assert.deepEqual(both.map((r) => r.body), [{}, {}]);
    assert.deepEqual((await send(stack, tableId, ana.token, { id: 'n2' }, file)).body, {});
    assert.equal(heard.length, before + 1);
    assert.equal((await send(stack, tableId, ben.token, { id: 'n2' }, file)).status, 409, 'an id is one player’s');
    const again = new Seat(stack, tableId, ben.token);
    void again.connect();
    const { messages } = (await again.next((m: any) => m.t === 'chat-history')) as any;
    assert.deepEqual(messages.map((m: any) => [m.id, m.voice.words.length]), [['n/1', 3], ['n2', 3]]);
    again.close();
    watcher.close();
    other.close();
    close();
  }, { transcribe });
});

test('a refused word is in no recording, words, log or answer, and the same recording is refused every time', async () => {
  const lines: string[] = [];
  const real = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  for (const k of Object.keys(real) as (keyof typeof real)[]) console[k] = (...a: unknown[]) => void lines.push(a.join(' '));
  try {
    await withStack(async (stack) => {
      const { tableId, ana, ben, close } = await table(stack);
      const rude = recording('well that was a shit move wasn’t it');
      for (let i = 0; i < 2; i++) assert.deepEqual(await send(stack, tableId, ana.token, { id: 'r1' }, rude), { status: 200, body: { cut: [[2, 2.4]] } });
      assert.equal((await fetchNote(stack, tableId, ana.token, 'r1')).status, 404);
      // The page cuts it, puts a scream there and sends that. The host hears the scream as a word.
      const arrives = ben.seat.next(isNote('r1'));
      assert.deepEqual((await send(stack, tableId, ana.token, { id: 'r1', screams: [[1.9, 2.45]] }, recording('well that was a aaah move wasn’t it'))).body, {});
      const { message } = (await arrives) as any;
      assert.deepEqual(message.voice.words, ['well', 'that', 'was', 'a', null, 'move', 'wasn’t', 'it']);
      assert.equal(message.text, 'well that was a move wasn’t it');
      // Saying there is a scream where the word is changes nothing.
      assert.deepEqual((await send(stack, tableId, ana.token, { id: 'r2', screams: [[1.9, 2.45]] }, rude)).body, { cut: [[2, 2.4]] });
      // Heard as something else the second time, the same recording still gets its first answer, under any id.
      const lucky = recording('!once well that was a shit move');
      const n = heard.length;
      for (const id of ['o1', 'o1', 'o2']) assert.deepEqual((await send(stack, tableId, ana.token, { id }, lucky)).body, { cut: [[2, 2.4]] });
      assert.equal(heard.length, n + 1, 'it is written out once');
      // Mostly refused words, and one that is refused as a whole.
      const mostly = await send(stack, tableId, ana.token, { id: 'r3' }, recording('fuck you shit'));
      assert.equal(mostly.status, 422);
      assert.match(mostly.body.error, /^Not sent/);
      assert.equal(ben.seat.raw.some((r) => /shit|fuck/.test(r) || r.includes('r3')), false, 'nobody else hears of it');
      const disk = onDisk(stack.dataDir) + lines.join('\n');
      for (const word of ['shit', 'fuck', Buffer.from('a shit move').toString('base64').slice(2, -2), rude.toString('base64')]) assert.equal(disk.includes(word), false, word);
      close();
    }, { transcribe, logLevel: 'info' });
  } finally {
    Object.assign(console, real);
  }
  assert.ok(lines.some((l) => l.includes('tables/:id/voice')), 'the log was read');
  assert.equal(lines.some((l) => /well that|nice move|Bearer/.test(l)), false);
});

test('a note that can’t be written out isn’t sent, and says it can be tried again', async () => {
  await withStack(async (stack) => {
    const { tableId, ana, ben, close } = await table(stack);
    for (const script of ['!broken', '!garbled']) {
      const r = await send(stack, tableId, ana.token, { id: script }, recording(script));
      assert.equal(r.status, 503);
      assert.doesNotMatch(r.body.error, /secret/);
    }
    assert.equal((await send(stack, tableId, ana.token, { id: 'long' }, recording('!long'))).status, 400);

    const n = heard.length;
    const good = recording('hello');
    const page = Buffer.from('<!doctype html><script>alert(1)</script>');
    assert.equal((await send(stack, tableId, ana.token, { id: 'a' }, page)).status, 415);
    assert.equal((await send(stack, tableId, ana.token, { id: 'a' }, recording('hello', 1200 * 1024))).status, 413);
    assert.equal((await send(stack, tableId, ana.token, { id: 'a' }, null)).status, 400);
    for (const note of ['', 'null', '{', '[]', JSON.stringify({ id: 'a' }), { id: '' }, { id: 'x'.repeat(129) }, { id: 'a', levels: [2] }, { id: 'a', levels: Array(65).fill(0) }, { id: 'a', levels: ['1'] as never },
      { id: 'a', screams: [[2, 1]] }, { id: 'a', screams: [[1, 2], [1.5, 3]] }, { id: 'a', screams: [[0, 99]] }, { id: 'a', screams: [[1]] }])
      assert.equal((await send(stack, tableId, ana.token, note, good)).status, 400, JSON.stringify(note));
    const huge = await fetch(`${stack.apiUrl}/api/v1/tables/${tableId}/voice`, { method: 'POST', headers: { authorization: `Bearer ${ana.token}` }, body: Buffer.alloc(3_000_000) }).then((r) => r.status, () => 413);
    assert.equal(huge, 413);
    assert.equal(heard.length, n, 'none of them was written out');
    assert.equal(ben.seat.raw.some((r) => r.includes('"chat"')), false);
    close();
  }, { transcribe });
});

test('writing out holds up no move, and what changes meanwhile is minded', async () => {
  await withStack(async (stack) => {
    const { tableId, ana, ben, close } = await table(stack);
    let open = () => {};
    const shut = () => void (gate = new Promise((done) => (open = done)));
    /** Sends a slow note, does this while it is written out, and says what became of it. */
    const meanwhile = async (id: string, job: () => Promise<unknown>) => {
      shut();
      const n = heard.length;
      const answer = send(stack, tableId, ana.token, { id }, recording('!slow hello there'));
      while (heard.length === n) await new Promise((r) => setTimeout(r, 5));
      await job();
      open();
      return answer;
    };
    const settings = (change: object) => post(stack, `/tables/${tableId}/chat-settings`, { token: ana.token, ...change });
    const sent = await meanwhile('s1', async () => {
      const f = ana.seat.latestFrame()!;
      ana.seat.send({ t: 'move', move: f.legalMoves[0], clientMoveId: 'm' });
      await ben.seat.frameAtLeast(f.seq + 1);
      // Two at once is as many as one player has in hand.
      const second = send(stack, tableId, ana.token, { id: 's1b' }, recording('!slow two'));
      await new Promise((r) => setTimeout(r, 200));
      assert.equal((await send(stack, tableId, ana.token, { id: 's1c' }, recording('three'))).status, 429);
      open();
      assert.equal((await second).status, 200);
    });
    assert.equal(sent.status, 200);

    assert.equal((await meanwhile('s2', () => settings({ reactionsOnly: true }))).status, 409);
    assert.equal((await send(stack, tableId, ana.token, { id: 's3' }, recording('hello'))).status, 409);
    await settings({ reactionsOnly: false, filter: false });
    // With the filter off a note goes out as it was said. If it is turned on meanwhile, the note has to be read again.
    assert.equal((await meanwhile('s4', () => settings({ filter: true }))).status, 503);
    await settings({ filter: false });
    const rude = ben.seat.next(isNote('s5'));
    assert.deepEqual((await send(stack, tableId, ana.token, { id: 's5' }, recording('oh shit'))).body, {});
    assert.deepEqual(((await rude) as any).message.voice.words, ['oh', 'shit']);
    // Taken back while it was on its way.
    assert.equal((await meanwhile('s6', () => post(stack, `/tables/${tableId}/forget`, { token: ana.token }))).status, 409);
    assert.equal(ben.seat.raw.some((r) => /"s[2346]"/.test(r) && r.includes('"t":"chat"')), false);
    close();
  }, { transcribe });
});

test('forgetting, reporting and time do to a recording what they do to its message', async () => {
  await withStack(async (stack) => {
    const swept = stack as Stack & { sweep(now?: number): Promise<void> };
    const { tableId, ana, ben, close } = await table(stack);
    const file = recording('remember me');
    await send(stack, tableId, ana.token, { id: 'f1' }, file);
    assert.equal((await post(stack, `/tables/${tableId}/message-reports`, { token: ben.token, messageId: 'f1' })).status, 201);
    await send(stack, tableId, ana.token, { id: 'f0' }, recording('and this'));
    await send(stack, tableId, ana.token, { id: 'r' }, recording('well that was shit wasn’t it'));
    assert.equal(rows(stack, 'SELECT * FROM refused').length, 1);
    assert.equal((await post(stack, `/tables/${tableId}/forget`, { token: ana.token })).body.messages, 2);
    assert.deepEqual([rows(stack, 'SELECT id FROM recordings'), rows(stack, 'SELECT id FROM refused')], [[], []], 'deleted, not only hidden');
    assert.equal((await fetchNote(stack, tableId, ben.token, 'f1')).status, 404, 'nobody can play it');
    // Its words can still be reported for a while, as chat can. A report made before keeps its recording.
    assert.equal((await post(stack, `/tables/${tableId}/message-reports`, { token: ben.token, messageId: 'f0' })).status, 201);
    const reports = new DatabaseSync(catalogFile(stack.dataDir), { readOnly: true });
    assert.deepEqual(reports.prepare('SELECT message_id AS id, recording IS NOT NULL AS sound FROM message_reports ORDER BY id').all().map((m) => ({ ...m })), [{ id: 'f0', sound: 0 }, { id: 'f1', sound: 1 }]);
    reports.close();
    assert.equal((await send(stack, tableId, ana.token, { id: 'f1' }, file)).status, 409, 'nor send it again');

    // In play, a recording goes after 30 days and its words stay. Laughter leaves nothing.
    await send(stack, tableId, ben.token, { id: 'f2' }, recording('still here'));
    await send(stack, tableId, ben.token, { id: 'f3' }, recording(''));
    const start = Date.now();
    await swept.sweep(start + 29 * DAY);
    assert.equal((await fetchNote(stack, tableId, ana.token, 'f2')).status, 200);
    const told = ana.seat.next((m: any) => m.t === 'chat-history' && m.messages.length === 1);
    await swept.sweep(start + 31 * DAY);
    assert.deepEqual(((await told) as any).messages.map((m: any) => [m.id, m.text, m.voice]), [['f2', 'still here', undefined]]);
    assert.equal((await fetchNote(stack, tableId, ana.token, 'f2')).status, 404);

    // Over, it goes a day later.
    await send(stack, tableId, ben.token, { id: 'f4' }, recording('good game'));
    await post(stack, `/tables/${tableId}/leave`, { token: ana.token });
    for (let f = await ben.seat.turnAfter(-1); !f.outcome; f = await ben.seat.turnAfter(f.seq)) ben.seat.send({ t: 'move', move: f.legalMoves[0], clientMoveId: `e${f.seq}` });
    await swept.sweep(Date.now() + DAY / 2);
    assert.equal((await fetchNote(stack, tableId, ben.token, 'f4')).status, 200);
    await swept.sweep(Date.now() + DAY + 60_000);
    assert.equal((await fetchNote(stack, tableId, ben.token, 'f4')).status, 404);
    close();
  }, { transcribe });
});

test('a note saved while the sweep runs is still swept, and what is kept of a refused one goes too', async () => {
  await withStack(async (stack) => {
    const swept = stack as Stack & { sweep(now?: number): Promise<void> };
    const { tableId, ana, ben, close } = await table(stack);
    await send(stack, tableId, ben.token, { id: 'old' }, recording('first'));
    await send(stack, tableId, ben.token, { id: 'no' }, recording('well that was shit wasn’t it'));
    const start = Date.now();
    let open = () => {};
    gate = new Promise((done) => (open = done));
    const n = heard.length;
    const answer = send(stack, tableId, ana.token, { id: 'late' }, recording('!slow second'));
    while (heard.length === n) await new Promise((r) => setTimeout(r, 5));
    await swept.sweep(start + 31 * DAY);
    assert.deepEqual([rows(stack, 'SELECT id FROM recordings'), rows(stack, 'SELECT id FROM refused')], [[], []]);
    open();
    assert.equal((await answer).status, 200);
    assert.equal(rows(stack, 'SELECT id FROM recordings').length, 1);
    await swept.sweep(start + 62 * DAY);
    assert.deepEqual(rows(stack, 'SELECT id FROM recordings'), []);
    close();
  }, { transcribe });
});

test('one seat’s slow uploads stop no other table, and a slow one is ended', async () => {
  await withStack(async (stack) => {
    const a = await table(stack);
    const b = await table(stack, a.linkToken);
    const held = Array.from({ length: 12 }, () => {
      const r = http.request(`${stack.apiUrl}/api/v1/tables/${a.tableId}/voice`, { method: 'POST', headers: { authorization: `Bearer ${a.ana.token}`, 'content-type': 'multipart/form-data; boundary=x' } });
      const status = new Promise<number>((done) => void r.on('response', (res) => (res.resume(), done(res.statusCode!))).on('error', () => done(0)));
      r.write('--x\r\n');
      return { r, status };
    });
    await Promise.race(held.map((h) => h.status)); // the ones past two are turned away
    assert.equal((await send(stack, a.tableId, a.ana.token, { id: 'z' }, recording('hello'))).status, 429);
    assert.equal((await send(stack, a.tableId, a.ben.token, { id: 'y' }, recording('hello'))).status, 200);
    assert.equal((await send(stack, b.tableId, b.ana.token, { id: 'z' }, recording('hello'))).status, 200);
    held.forEach(({ r }) => r.destroy());
    a.close();
    b.close();
  }, { transcribe });
  const slow = new Request('http://x', { method: 'POST', body: new ReadableStream({ start: (c) => c.enqueue(new Uint8Array(3)) }), duplex: 'half' } as RequestInit);
  await assert.rejects(readBody(slow, 100, 30), { status: 408 });
  assert.equal((await readBody(new Request('http://x', { method: 'POST', body: 'abc' }), 100, 30)).toString(), 'abc');
});

test('strangers get no sound without words, and a flood of recordings is not written out', async () => {
  await withStack(async (stack) => {
    const { tableId, ana, ben, close } = await table(stack, undefined, 'public');
    const wordless = await send(stack, tableId, ana.token, { id: 'w' }, recording(''));
    assert.equal(wordless.status, 422);
    assert.match(wordless.body.error, /no words/);
    assert.equal((await send(stack, tableId, ana.token, { id: 'w2' }, recording('hello'))).status, 200);
    // Each a little different, so each is heard anew.
    const n = heard.length;
    const answers: number[] = [];
    for (let i = 0; i < 15; i++) answers.push((await send(stack, tableId, ana.token, { id: `x${i}` }, recording(`fuck shit ${i}`))).status);
    assert.deepEqual(answers.slice(-3), [422, 429, 429]);
    assert.equal(heard.length - n, 13);
    assert.equal((await send(stack, tableId, ben.token, { id: 'w3' }, recording('hello'))).status, 200, 'the other player still can');
    close();
  }, { transcribe });
});

test('a report holds every word heard, also under a scream', async () => {
  await withStack(async (stack) => {
    const { tableId, ana, ben, close } = await table(stack);
    // The host asks for one cut, and what comes back has other words where the scream should be.
    await send(stack, tableId, ana.token, { id: 'q' }, recording('nice shit now go away please'));
    const arrives = ben.seat.next(isNote('q'));
    await send(stack, tableId, ana.token, { id: 'q', screams: [[1, 2]] }, recording('nice move go away please'));
    assert.equal(((await arrives) as any).message.text, 'nice move please');
    assert.equal((await post(stack, `/tables/${tableId}/message-reports`, { token: ben.token, messageId: 'q' })).status, 201);
    const db = new DatabaseSync(catalogFile(stack.dataDir), { readOnly: true });
    assert.equal(JSON.parse(String(db.prepare('SELECT messages FROM message_reports').get()!.messages)).at(-1).text, 'nice move go away please');
    db.close();
    close();
  }, { transcribe });
});

test('each seat has its own share of what a table keeps, and nothing recent goes', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE chat (id TEXT, seat TEXT); CREATE TABLE recordings (id TEXT, ts INTEGER, base64 TEXT)');
  for (const [id, seat, ts] of [['b1', 's1', 1], ['a1', 's0', 2], ['a2', 's0', 3], ['a3', 's0', 4], ['a4', 's0', 5]] as const) {
    db.prepare('INSERT INTO chat VALUES (?, ?)').run(id, seat);
    db.prepare('INSERT INTO recordings VALUES (?, ?, ?)').run(id, ts, 'x'.repeat(10));
  }
  const over = (before: number) => db.prepare(OVER_SHARE).all(20, before).map((r) => r.id);
  assert.deepEqual(over(9), ['a2', 'a1']);
  assert.deepEqual(over(3), ['a1']);
});

test('a backup carries the notes', async () => {
  const dir = mkdtempSync(path(tmpdir(), 'bgc-voice-'));
  try {
    const old = await startStack({ dataDir: path(dir, 'old'), transcribe });
    const { tableId, ana, ben, close } = await table(old as unknown as Stack);
    const file = recording('see you there');
    await send(old as unknown as Stack, tableId, ana.token, { id: 'b1' }, file);
    close();
    await old.stop();
    await exportHost(path(dir, 'old'), path(dir, 'backup'));
    await importHost(path(dir, 'backup'), path(dir, 'new'));
    // On a host that takes no voice notes, the old ones still play.
    const now = (await startStack({ dataDir: path(dir, 'new') })) as unknown as Stack & { stop(): Promise<void> };
    try {
      assert.deepEqual(Buffer.from(await (await fetchNote(now, tableId, ben.token, 'b1')).arrayBuffer()), file);
      assert.equal((await send(now, tableId, ana.token, { id: 'b2' }, file)).status, 404);
    } finally {
      await now.stop();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('finding refused words among many takes as few as can be, and never long', () => {
  const words = (s: string) => s.split(' ');
  assert.deepEqual(refusedIn(words('you should kill yourself now')), [[2, 4]]);
  assert.deepEqual(refusedIn(words('one two f u c k three shit four')), [[2, 6], [7, 8]]);
  assert.deepEqual(refusedIn(words(`${'word '.repeat(40)}shit ${'word '.repeat(9)}kill your self`)), [[40, 41], [50, 53]]);
  assert.deepEqual(refusedIn(words('a perfectly nice thing to say')), []);
  const began = performance.now();
  refusedIn(words('kill yourself '.repeat(150).trim()));
  refusedIn(Array(300).fill('****'));
  assert.ok(performance.now() - began < 1500, `${performance.now() - began} ms`);
});

test('a recording is known by its bytes, and the times and words of a note are checked', async () => {
  assert.deepEqual(['\x1a\x45\xdf\xa3', 'OggS', 'RIFF    WAVE', '    ftypmp42', 'RIFF    AVI ', '', '<svg'].map((b) => audioType(Buffer.from(b, 'latin1'))),
    ['audio/webm', 'audio/ogg', 'audio/wav', 'audio/mp4', null, null, null]);
  const note = readNote('{"id":"a","levels":[],"screams":[[0,4]]}')!;
  // A page hides no words by saying there is a scream there: not where the host asked for no cut, for one too many, or for one too long.
  const written = { seconds: 5, words: wordsOf('meet me behind the shed tonight') };
  const claim = (screams: [number, number][], asked: number) => {
    const j = judge(written, { ...note, screams }, true, asked);
    assert.ok(j.is === 'fine');
    assert.equal(j.said, 'meet me behind the shed tonight');
    return [j.text, j.voice.screams.length];
  };
  for (const [screams, asked] of [[[[0, 1]], 0], [[[0, 1], [2, 3]], 1], [[[0, 4]], 1]] as [[number, number][], number][]) assert.deepEqual(claim(screams, asked), ['meet me behind the shed tonight', 0]);
  assert.deepEqual(claim([[0, 1]], 1), ['behind the shed tonight', 1]);
  assert.equal(judge({ seconds: 41, words: [] }, note, false, 0).is, 'too-long');
  assert.equal(transcriberFrom({}), null);
  const slow = transcriberFrom({ TRANSCRIBE: { fetch: (_, init: any) => new Promise((_, fail) => init.signal.addEventListener('abort', () => fail(new Error('the words')))) } }, 20)!;
  await assert.rejects(slow(new Uint8Array(1), 'audio/wav'), { reason: 'too-slow', message: 'voice note not written out: too-slow' });
});
