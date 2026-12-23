// The story of a finished game, asked for through a real game frame: right for a match on a real host, and with nothing in it that a
// spectator could not see.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';
import type { Page } from 'playwright-core';
import { hostOf, storyFrame, type Frame, type Game, type ToFrame } from '@boardgamecommons/core';
import { api, browser, createTable, join as sit, push, root, Seat, withStack, type Stack } from '../../../checks/lib.ts';
import { readStory, tellStory } from '../src/story.ts';
import { resultLine } from '../src/share-image.ts';

const over: Frame = {
  seq: 2, version: 'g@1', seat: null, seats: ['s0', 's1'], bots: ['s1'], seatNames: { s0: 'Priya' }, activeSeats: [], view: null, legalMoves: [], canUndo: false,
  outcome: { winners: ['s0'] }, log: [{ seq: 1, seat: 's0', events: [] }, { seq: 2, seat: 's1', events: [{ type: 'peek', card: 'QS', visibleTo: ['s1'] }] }],
};

/** A game frame's end of the port. */
function game(answer: (frame: Frame) => unknown) {
  const { port1, port2 } = new MessageChannel();
  const asked: Frame[] = [];
  port2.onmessage = (e: MessageEvent<ToFrame>) => {
    if (e.data.t !== 'story') return;
    asked.push(e.data.frame);
    const a = answer(e.data.frame);
    if (a) port2.postMessage(a);
  };
  port1.start();
  return { port: port1, asked, close: () => (port1.close(), port2.close()) };
}

test('a game that keeps its replay private is never asked, and tells nothing', async () => {
  const g = game(() => assert.fail('asked'));
  const get = async () => ({ error: 'This game keeps its raw replay private.', status: 403 });
  assert.equal(await tellStory({ tableId: 't', moves: 2, port: g.port, get }), null);
  assert.equal(g.asked.length, 0);
  g.close();
});

test('the game is asked with the spectator frame, and gets names only when the sharer turns them on', async () => {
  const paths: string[] = [];
  const get = async (_: 'GET', path: string) => (paths.push(path), { frame: over });
  const g = game((f) => ({ t: 'story', seq: f.seq, story: { how: '{s0} won', turns: [], best: {} }, picture: null }));
  const quiet = await tellStory({ tableId: 't', moves: 2, port: g.port, get });
  assert.deepEqual(paths, ['/tables/t/replay/frame?move=2'], 'no seat is named, so the host sends the spectator view');
  assert.deepEqual(quiet, { story: { how: '{s0} won', turns: [], best: {} }, picture: null, names: { s0: 'Player 1', s1: 'Bot 1' } });
  assert.doesNotMatch(JSON.stringify(g.asked), /Priya|QS/);
  const named = await tellStory({ tableId: 't', moves: 2, port: g.port, get, named: { s0: 'Priya' } });
  assert.equal(named!.names.s0, 'Priya');
  assert.equal(g.asked[1].seatNames!.s0, 'Priya');
  g.close();
});

test('a game on an older Kit that never answers has no story', async () => {
  const g = game(() => null);
  assert.deepEqual(await tellStory({ tableId: 't', moves: 2, port: g.port, get: async () => ({ frame: over }), waitMs: 20 }), { story: null, picture: null, names: { s0: 'Player 1', s1: 'Bot 1' } });
  g.close();
});

test("a game's answer is cut down to short plain lines about moves that were played", () => {
  const frame = storyFrame(over)!;
  const ok = { seq: 1, text: 'ok' };
  assert.equal(readStory(null, frame), null);
  assert.equal(readStory({ how: 'x'.repeat(161) }, frame), null);
  assert.equal(readStory({ how: 7 }, frame), null);
  assert.deepEqual(readStory({ how: ' {s0}\n\u202Ewon ', turns: [ok, null, { seq: 9, text: 'no such move' }, ok, ok, ok], best: { s0: ok, s7: ok, s1: { seq: 1 } } }, frame), {
    how: '{s0} won',
    turns: [ok, ok, ok],
    best: { s0: ok },
  });
  assert.deepEqual(readStory({ how: 'x', turns: 'no', best: null }, frame), { how: 'x', turns: [], best: {} });
});

test('the result reads as a sentence', () => {
  const names = { s0: 'Player 1', s1: 'Bot 1', s2: 'Player 3', s3: 'Player 4' };
  assert.equal(resultLine(['s0'], names), 'Player 1 won');
  assert.equal(resultLine(['s0', 's1', 's2'], names), 'Player 1, Bot 1 and Player 3 won');
  assert.equal(resultLine(['s0', 's1', 's2', 's3'], names), '4 players won');
  assert.equal(resultLine([], names), 'Nobody won');
});

/** Plays one person's seat until the game ends, or until they leave after `stay` moves and a bot finishes for them. */
async function playOut(stack: Stack, linkToken: string, seats: number, stay: number, options?: object) {
  const { tableId } = await createTable(stack, linkToken, seats, Array.from({ length: seats - 1 }, (_, i) => i + 1), options ? { options } : {});
  const { token } = await sit(stack, tableId, 'Quixotic Zebra');
  const seat = new Seat(stack, tableId, token);
  let f = await seat.connect();
  for (let n = 0; !f.outcome && n < stay; n++) {
    if (f.activeSeats.includes(f.seat!)) seat.send({ t: 'move', move: f.legalMoves[(n * 7) % f.legalMoves.length], clientMoveId: `m${n}` });
    f = await seat.frameAtLeast(f.seq + 1);
  }
  seat.close();
  if (!f.outcome) assert.equal((await api(stack, 'POST', `/api/v1/tables/${tableId}/leave`, { token })).status, 200);
  for (let i = 0; i < 300; i++) {
    const { body } = await api(stack, 'GET', `/api/v1/tables/${tableId}`);
    if (body.ended) return { tableId, moves: body.moves as number, winners: body.winners as string[] };
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`table ${tableId} never ended`);
}

const bundled = build({
  stdin: { contents: "export { tellStory } from './story.ts'; export { shareImage } from './share-image.ts';", resolveDir: join(root, 'apps/web/src'), loader: 'ts' },
  bundle: true, format: 'iife', globalName: 'bgcStory', write: false,
}).then((r) => r.outputFiles[0].text);

/** Opens the game's own page in a frame, as the shell does, and asks for the story and the share image. */
async function told(page: Page, stack: Stack, frameUrl: string, table: { tableId: string; moves: number; winners: string[] }, gameName: string) {
  return page.evaluate(async ({ apiUrl, frameUrl, table, gameName }) => {
    const lib = (globalThis as any).bgcStory;
    document.body.innerHTML = '';
    const frame = document.createElement('iframe');
    frame.sandbox.add('allow-scripts');
    frame.style.cssText = 'width:390px;height:700px';
    frame.src = frameUrl;
    document.body.append(frame);
    await new Promise((r) => (frame.onload = r));
    const ch = new MessageChannel();
    const ready = new Promise<void>((r) => ch.port1.addEventListener('message', (e) => e.data?.t === 'ready' && r()));
    ch.port1.start();
    frame.contentWindow!.postMessage({ t: 'bgc-init', versions: [1] }, '*', [ch.port2]);
    await ready;
    const sent: string[] = [];
    const get = async (_: string, path: string) => (await fetch(`${apiUrl}/api/v1${path}`)).json();
    const port = { postMessage: (m: unknown) => (sent.push(JSON.stringify(m)), ch.port1.postMessage(m)), addEventListener: ch.port1.addEventListener.bind(ch.port1), removeEventListener: ch.port1.removeEventListener.bind(ch.port1) };
    const started = performance.now();
    const t = await lib.tellStory({ tableId: table.tableId, moves: table.moves, port, get });
    const ms = performance.now() - started;
    const image = await lib.shareImage({ told: t, winners: table.winners, gameName });
    const url = image && (await new Promise<string>((r) => { const f = new FileReader(); f.onload = () => r(String(f.result)); f.readAsDataURL(image); }));
    return { story: t?.story, names: t?.names, picture: t?.picture?.size ?? 0, sent, url, ms };
  }, { apiUrl: stack.apiUrl, frameUrl, table, gameName });
}

test('Hearts, Hex and Terraces each tell a finished game from a real host, and paint its board, without a name or a hidden card', async () => {
  await withStack(async (stack) => {
    const b = await browser();
    try {
      // Hex is played to the end by the person; in the others they leave, and a bot finishes for them.
      const games = [['hex', 2, Infinity, { size: 7 }], ['terraces', 3, 4, undefined], ['hearts', 4, 4, undefined]] as const;
      await Promise.all(games.map(async ([game, seats, stay, options]) => {
        const page = await (await b.newContext({ bypassCSP: true })).newPage();
        await page.goto(stack.shellUrl);
        await page.addScriptTag({ content: await bundled });
        const { linkToken } = await push(stack, `${root}/packages/games/${game}`);
        const table = await playOut(stack, linkToken, seats, stay, options);
        const info = (await api(stack, 'GET', `/api/v1/tables/${table.tableId}`)).body;
        const served = (await api(stack, 'GET', `/api/v1/tables/${table.tableId}/replay/frame?move=${table.moves}`)).body;
        assert.match(JSON.stringify(served), /Quixotic/, 'the host does send names, so leaving them out is up to the shell');
        const res = await told(page, stack, info.frameUrl, table, info.gameName);

        assert.ok(res.story, `${game} told no story`);
        assert.match(res.story.turns[0].text, /\{s\d\}/);
        assert.ok(res.story.turns.length >= 2 && res.story.turns.length <= 3, `${game}: ${JSON.stringify(res.story.turns)}`);
        assert.equal(Object.keys(res.story.best).length, seats, `${game}: everyone has a best moment`);
        assert.ok(res.picture > 20_000, `${game}: the picture is ${res.picture} bytes`);

        // The frame the game worked from is all it was told. Nothing in it is a name, or a secret from a spectator.
        assert.equal(res.sent.length, 1);
        assert.doesNotMatch(res.sent[0], /Quixotic|visibleTo/);
        const rec = (await api(stack, 'GET', `/api/v1/tables/${table.tableId}/replay`)).body;
        const rules = hostOf((await import(`../../../packages/games/${game}/src/index.ts`)).default as Game);
        const { replay } = await import('@boardgamecommons/core');
        const { state } = await replay(rules, rec, rec.log);
        for (const secret of await rules.secrets!(state, null)) assert.ok(!res.sent[0].includes(JSON.stringify(secret)), `${game}: ${secret} was sent`);

        const out = process.env.BGC_STORY_OUT;
        if (out) {
          mkdirSync(out, { recursive: true });
          writeFileSync(join(out, `${game}.jpg`), Buffer.from(res.url!.split(',')[1], 'base64'));
          writeFileSync(join(out, `${game}.json`), JSON.stringify({ ...res, url: undefined, sent: undefined }, null, 2));
        }
      }));
    } finally {
      await b.close();
    }
  });
});
