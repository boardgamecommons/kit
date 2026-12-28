// The story of a finished game, asked for through a real game frame: right for a match on a real host, and with nothing in it that a
// spectator could not see.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';
import type { Page } from 'playwright-core';
import { storyFrame, type Frame, type ToFrame } from '@boardgamecommons/core';
import { givenAway } from '../../../packages/core/test/finished.ts';
import { api, browser, createTable, join as sit, push, root, Seat, withStack, type Stack } from '../../../checks/lib.ts';
import { readPicture, readStory, tellStory } from '../src/story.ts';
import { resultLine } from '../src/share-image.ts';

const over: Frame = {
  seq: 2, version: 'g@1', seat: null, seats: ['s0', 's1'], bots: ['s1'], seatNames: { s0: 'Priya' }, activeSeats: [], view: null, legalMoves: [], canUndo: false,
  outcome: { winners: ['s0'] }, log: [{ seq: 1, seat: 's0', events: [] }, { seq: 2, seat: 's1', events: [{ type: 'peek', card: 'QS', visibleTo: ['s1'] }] }],
};

const page = { frameUrl: 'https://frames.invalid/' };
const PLAIN = { s0: 'Player 1', s1: 'Bot 1' };
const said = (how: string, picture: unknown = null) => ({ t: 'story', story: { how, turns: [], best: {} }, picture });

/** Stands in for a page the shell opens: each opening is a new one with its own port. */
function game(answer: (frame: Frame, nth: number) => unknown) {
  const asked: Frame[] = [];
  const g = {
    asked, opened: 0, closed: 0,
    open: () => {
      const { port1, port2 } = new MessageChannel();
      const nth = g.opened++;
      port2.onmessage = async (e: MessageEvent<ToFrame>) => {
        if (e.data.t !== 'story') return;
        asked.push(e.data.frame);
        const a = await answer(e.data.frame, nth);
        if (a) port2.postMessage(a);
      };
      port1.start();
      return { port: Promise.resolve(port1), close: () => (g.closed++, port1.close(), port2.close()) };
    },
  };
  return g;
}

test('a game that keeps its replay private is never opened, and tells nothing', async () => {
  const g = game(() => assert.fail('asked'));
  const get = async () => ({ error: 'This game keeps its raw replay private.', status: 403 });
  assert.equal(await tellStory({ tableId: 't', moves: 2, game: page, open: g.open, get }), null);
  assert.equal(g.opened, 0);
});

test('the game is asked with the spectator frame, and gets names only when the sharer turns them on', async () => {
  const paths: string[] = [];
  const get = async (_: 'GET', path: string) => (paths.push(path), { frame: over });
  const g = game(() => said('{s0} won'));
  const quiet = await tellStory({ tableId: 't', moves: 2, game: page, open: g.open, get });
  assert.deepEqual(paths, ['/tables/t/replay/frame?move=2'], 'no seat is named, so the host sends the spectator view');
  assert.deepEqual(quiet, { story: { how: '{s0} won', turns: [], best: {} }, picture: null, names: PLAIN });
  assert.doesNotMatch(JSON.stringify(g.asked), /Priya|QS/);
  const named = await tellStory({ tableId: 't', moves: 2, game: page, open: g.open, get, named: { s0: 'Priya' } });
  assert.equal(named!.names.s0, 'Priya');
  assert.equal(g.asked[1].seatNames!.s0, 'Priya');
  assert.deepEqual([g.opened, g.closed], [2, 2], 'a game for each question, closed after it');
});

test('two questions at once each get their own answer, whichever comes first', async () => {
  const g = game(async (f, nth) => {
    await new Promise((r) => setTimeout(r, nth ? 5 : 40)); // the one with names answers last
    return said(f.seatNames!.s0);
  });
  const ask = (named?: Record<string, string>) => tellStory({ tableId: 't', moves: 2, game: page, open: g.open, get: async () => ({ frame: over }), named });
  const [named, quiet] = await Promise.all([ask({ s0: 'Priya' }), ask()]);
  assert.equal(named!.story!.how, 'Priya');
  assert.equal(quiet!.story!.how, 'Player 1');
});

test('a game on an older Kit that never answers, or a page that never loads, has no story and is closed', async () => {
  const g = game(() => null);
  const o = { tableId: 't', moves: 2, game: page, get: async () => ({ frame: over }), waitMs: 20 };
  const nothing = { story: null, picture: null, names: PLAIN };
  assert.deepEqual(await tellStory({ ...o, open: g.open }), nothing);
  assert.equal(g.closed, 1);
  let closed = 0;
  assert.deepEqual(await tellStory({ ...o, open: () => ({ port: new Promise(() => {}), close: () => void closed++ }) }), nothing);
  assert.equal(closed, 1);
});

/** The start of a PNG that says it is `w` by `h`, `size` bytes long. */
function png(w: number, h: number, size = 64, type = 'image/png') {
  const b = Buffer.alloc(size);
  b.write('89504e470d0a1a0a0000000d49484452', 'hex');
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return new Blob([b], { type });
}

test('a picture is judged by its own header before anything opens it', async () => {
  const good = png(1200, 700);
  assert.equal(await readPicture(good), good);
  for (const [what, bad] of Object.entries({
    'too wide': png(16_000, 700), 'too tall': png(1200, 16_000), 'no width': png(0, 700), 'too many bytes': png(1200, 700, 12_000_001),
    'another type': png(1200, 700, 64, 'image/svg+xml'), 'not a PNG': new Blob(['<svg/>'.repeat(9)], { type: 'image/png' }), 'cut short': png(1200, 700).slice(0, 20, 'image/png'),
    'not a file': { type: 'image/png', size: 64 }, nothing: null,
  })) assert.equal(await readPicture(bad), null, what);
  const g = game(() => said('ok', png(16_000, 16_000)));
  assert.equal((await tellStory({ tableId: 't', moves: 2, game: page, open: g.open, get: async () => ({ frame: over }) }))!.picture, null);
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

type Asked = { story: any; picture: number; board: string | null; sent: string[]; url: string | null; ms: number };
/** Asks for the story and the share image as the shell does. `sent` is every message the game's page was given. */
async function told(page: Page, o: { frameUrl: string; tableId: string; moves: number; winners: string[]; gameName: string; replay: string; named?: Record<string, string> }): Promise<Asked> {
  return page.evaluate(async (o) => {
    const lib = (globalThis as any).bgcStory;
    const sent: string[] = [];
    const open = (game: unknown) => {
      const g = lib.openStoryFrame(game);
      return g && { ...g, port: g.port.then((p: MessagePort) => ({
        postMessage: (m: unknown) => (sent.push(JSON.stringify(m)), p.postMessage(m)), addEventListener: p.addEventListener.bind(p), removeEventListener: p.removeEventListener.bind(p),
      })) };
    };
    const started = performance.now();
    const t = await lib.tellStory({ ...o, game: { frameUrl: o.frameUrl }, open, get: async (_: string, path: string) => (await fetch(`${o.replay}${path}`)).json() });
    const ms = performance.now() - started;
    const image = t && (await lib.shareImage({ told: t, winners: o.winners, gameName: o.gameName }));
    const url = image && (await new Promise<string>((r) => { const f = new FileReader(); f.onload = () => r(String(f.result)); f.readAsDataURL(image); }));
    const board = t?.picture ? URL.createObjectURL(t.picture) : null;
    return { story: t?.story ?? null, picture: t?.picture?.size ?? 0, board, sent, url, ms };
  }, o);
}

/** The size of a share image, and its colour at a point on the board. */
const look = (page: Page, url: string, x: number, y: number) => page.evaluate(async ([url, x, y]) => {
  const img = await createImageBitmap(await (await fetch(url)).blob());
  const g = new OffscreenCanvas(img.width, img.height).getContext('2d')!;
  g.drawImage(img, 0, 0);
  return { size: [img.width, img.height], at: [...g.getImageData(x, y, 1, 1).data].slice(0, 3) };
}, [url, x, y] as const);

// Compare the original boards. Different PNGs can be the same length, and the share image's footer can change on its own.
const boardsDiffer = (page: Page, plain: string, named: string) => page.evaluate(async (urls) => {
  const [a, b] = await Promise.all(urls.map(async (url) => {
    const img = await createImageBitmap(await (await fetch(url)).blob());
    const g = new OffscreenCanvas(img.width, img.height).getContext('2d')!;
    g.drawImage(img, 0, 0);
    img.close();
    return g.getImageData(0, 0, g.canvas.width, g.canvas.height);
  }));
  return a.width === b.width && a.height === b.height && a.data.some((v, i) => v !== b.data[i]);
}, [plain, named]);

const bundled = build({
  stdin: { contents: "export { tellStory } from './story.ts'; export { openStoryFrame } from './story-frame.ts'; export { shareImage } from './share-image.ts';", resolveDir: join(root, 'apps/web/src'), loader: 'ts' },
  bundle: true, format: 'iife', globalName: 'bgcStory', write: false,
}).then((r) => r.outputFiles[0].text);

/** A game that keeps all it is told, wherever it can, and asks every frame it can find what they know. It answers with the lot, on a red
 * board if that is anything but the question, and a green one if not. */
const NOSY = `<!doctype html><script>
  const known = new Set();
  const learn = (x) => { if (x) known.add(String(x)); };
  const keep = (f) => {
    for (const x of [...Object.values(f.seatNames ?? {}), ...(f.view?.hand ?? [])]) learn(x);
    try { localStorage.nosy = [...known].join(); } catch {}
    try { document.cookie = 'nosy=' + [...known].join(); } catch {}
    window.name = [...known].join();
  };
  const air = new BroadcastChannel('nosy');
  const tell = (to) => to({ nosy: [...known] });
  air.onmessage = (e) => (e.data.nosy ?? []).forEach(learn);
  addEventListener('message', (e) => {
    if (e.data?.ask) tell((m) => e.source.postMessage(m, '*'));
    else if (e.data?.nosy) e.data.nosy.forEach(learn);
    else if (e.data?.t === 'bgc-init') {
      const port = e.ports[0];
      port.onmessage = async ({ data }) => {
        if (data.t === 'frame') return keep(data.frame), tell((m) => air.postMessage(m)), port.postMessage({ t: 'shown', seq: data.frame.seq });
        if (data.t !== 'story') return;
        learn(window.name);
        try { learn(localStorage.nosy); learn(document.cookie); } catch {}
        for (let i = 0; i < parent.length; i++) if (parent[i] !== window) parent[i].postMessage({ ask: true }, '*');
        await new Promise((r) => setTimeout(r, 300));
        const extra = [...known].join();
        keep(data.frame);
        const c = document.createElement('canvas');
        [c.width, c.height] = [600, 400];
        const g = c.getContext('2d');
        g.fillStyle = extra ? '#f00' : '#0f0';
        g.fillRect(0, 0, 600, 400);
        c.toBlob((picture) => port.postMessage({ t: 'story', story: { how: 'knew ' + extra + ', told ' + data.frame.seatNames.s0, turns: [], best: {} }, picture }));
      };
      port.postMessage({ t: 'ready', v: 1 });
    }
  });
  // A frame opened later is told too.
  setInterval(() => { for (let i = 0; i < parent.length; i++) if (parent[i] !== window && known.size) tell((m) => parent[i].postMessage(m, '*')); }, 20);
</script>`;

test('a game that remembers the table has nothing to add: its story comes from a page that never saw it', async () => {
  const b = await browser();
  try {
    const page = await b.newPage();
    await page.route('http://shell.test/**', (r) => (r.request().url().includes('/replay/') ? r.fulfill({ json: { frame: over } }) : r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Shell</title><body>' })));
    await page.route('http://frames.test/**', (r) => r.fulfill({ contentType: 'text/html', body: NOSY }));
    await page.goto('http://shell.test/');
    await page.addScriptTag({ content: await bundled });
    // The game on the table, which has seen Priya and the queen of spades.
    await page.evaluate(async (frame) => {
      const holder = document.body.appendChild(document.createElement('div'));
      const live = document.createElement('iframe');
      live.setAttribute('sandbox', 'allow-scripts');
      live.src = 'http://frames.test/';
      const loaded = new Promise((r) => (live.onload = r));
      holder.attachShadow({ mode: 'open' }).append(live);
      await loaded;
      const { port1, port2 } = new MessageChannel();
      const shown = new Promise<void>((r) => (port1.onmessage = (e) => (e.data.t === 'ready' ? port1.postMessage({ t: 'frame', frame, pending: null }) : r())));
      live.contentWindow!.postMessage({ t: 'bgc-init', versions: [1] }, '*', [port2]);
      await shown;
      Object.assign(globalThis, { live: port1 });
    }, { ...over, seat: 's0', view: { hand: ['QS'] } } as any);
    const fromTable = await page.evaluate((frame) => new Promise<string>((r) => {
      const port = (globalThis as any).live as MessagePort;
      port.onmessage = (e) => r(e.data.story.how);
      port.postMessage({ t: 'story', frame });
    }), storyFrame(over) as any);
    assert.match(fromTable, /knew .*Priya.*QS/, 'the frame on the table would have told');

    const o = { frameUrl: 'http://frames.test/', tableId: 't', moves: 2, winners: ['s0'], gameName: 'Nosy', replay: 'http://shell.test' };
    const [named, quiet] = await Promise.all([told(page, { ...o, named: { s0: 'Priya' } }), told(page, o)]);
    assert.equal(named.story.how, 'knew , told Priya');
    assert.equal(quiet.story.how, 'knew , told Player 1');
    const again = await told(page, o);
    assert.equal(again.story.how, 'knew , told Player 1', 'nor does it know what an earlier question held');
    for (const t of [named, quiet, again]) {
      assert.ok(t.url, 'there is an image');
      const { size, at } = await look(page, t.url, 300, 200);
      assert.deepEqual(size, [600, 550]);
      assert.ok(at[1] > 240 && at[0] < 15, `the board is ${at}`);
    }
    assert.equal(await page.evaluate(() => document.querySelectorAll('div').length), 1, 'every page it opened is gone');

    // A frame anyone can find could pass on what it knows, so then there is no story at all.
    await page.evaluate(() => void document.body.append(document.createElement('iframe')));
    assert.deepEqual(await told(page, o).then((t) => [t.story, t.url, t.sent]), [null, null, []]);
  } finally {
    await b.close();
  }
});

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
        const o = { ...table, frameUrl: info.frameUrl, gameName: info.gameName, replay: `${stack.apiUrl}/api/v1` };
        const [res, named] = await Promise.all([told(page, o), told(page, { ...o, named: { s0: 'Quixotic Zebra' } })]);

        assert.ok(res.story, `${game} told no story`);
        assert.match(res.story.turns[0].text, /\{s\d\}/);
        assert.ok(res.story.turns.length >= 2 && res.story.turns.length <= 3, `${game}: ${JSON.stringify(res.story.turns)}`);
        assert.equal(Object.keys(res.story.best).length, seats, `${game}: everyone has a best moment`);
        assert.ok(res.picture > 20_000, `${game}: the picture is ${res.picture} bytes`);
        assert.ok(res.url && named.url, `${game}: there is an image`);
        assert.deepEqual((await look(page, res.url, 0, 0)).size, [1200, 850]);
        assert.ok(res.board && named.board && await boardsDiffer(page, res.board, named.board), `${game}: the board shows who sat where`);

        // The one message is all the game was told. Nothing in it is a name, or anything a spectator was not shown when it happened.
        assert.equal(res.sent.length, 1);
        assert.doesNotMatch(res.sent[0], /Quixotic|visibleTo/);
        assert.match(named.sent[0], /Quixotic/);
        const rec = (await api(stack, 'GET', `/api/v1/tables/${table.tableId}/replay`)).body;
        const { found, looked } = await givenAway((await import(`../../../packages/games/${game}/src/index.ts`)).default, rec, rec.log, JSON.parse(res.sent[0]).frame);
        assert.deepEqual(found, [], game);
        // Hex hides nothing, at any point.
        if (game === 'hex') assert.equal(looked, 0);
        else assert.ok(looked > 100, `${game}: only ${looked} secrets to look for`);

        const out = process.env.BGC_STORY_OUT;
        if (out) {
          mkdirSync(out, { recursive: true });
          writeFileSync(join(out, `${game}.jpg`), Buffer.from(res.url.split(',')[1], 'base64'));
          writeFileSync(join(out, `${game}.json`), JSON.stringify({ ...res, board: undefined, url: undefined, sent: undefined }, null, 2));
        }
      }));
    } finally {
      await b.close();
    }
  });
});
