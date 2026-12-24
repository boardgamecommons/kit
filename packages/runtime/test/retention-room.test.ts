// What a room says before the sweep may delete its table (boardgamecommons#95), with the room's own Worker and nothing around it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { Miniflare, Response as MfResponse } from 'miniflare';
import { callGame, type Game } from '@boardgamecommons/core';
import { bundleWorker } from '../src/miniflare.ts';

type S = { n: number };
const game: Game<S, 'step', S> = {
  id: 'steps', name: 'Steps', minSeats: 1, maxSeats: 2,
  setup: () => ({ n: 0 }),
  activeSeats: (s) => (s.n < 2 ? ['s0'] : []),
  getLegalMoves: () => ['step'],
  applyMove: (s) => ({ ok: true, state: { n: s.n + 1 }, events: [] }),
  projectView: (s) => s,
  computeBotMove: () => 'step',
  handleAbandon: (s) => s,
  outcome: (s) => (s.n < 2 ? null : { winners: ['s0'], scores: { s0: 2 } }),
};

test('a room gives itself up only if nothing has changed since it was asked, and owns up to what the catalogue missed', async () => {
  let hears = true;
  let rulesWork = true;
  const mf = new Miniflare({
    modules: true,
    script: await bundleWorker(build, 'index.ts'),
    compatibilityDate: '2026-07-01',
    durableObjects: { ROOMS: { className: 'MatchRoom', useSQLite: true } },
    bindings: { INTERNAL_KEY: 'key' },
    serviceBindings: {
      async SANDBOX(req: any) {
        if (!rulesWork) return new MfResponse('{"error":"no rules"}', { status: 422 });
        const { op, args } = await req.json();
        return new MfResponse(JSON.stringify({ value: JSON.stringify(callGame(game as unknown as Game, op, JSON.parse(args))) }));
      },
      TELEMETRY: async () => new MfResponse('{}', { status: hears ? 200 : 500 }),
    },
  });
  try {
    const ask = async (id: string, op: string, body: object = {}) => {
      const res = await mf.dispatchFetch(`http://room/room/${id}/${op}`, { method: 'POST', headers: { 'x-bgc-key': 'key' }, body: JSON.stringify(body) });
      return { status: res.status, body: (await res.json()) as any };
    };
    const make = (id: string, seats: string[]) => ask(id, 'init', { version: 'v', seats, bots: [], seed: 'x' });
    const step = async (id: string) => {
      const ws = (await mf.dispatchFetch(`http://room/room/${id}/ws`, { headers: { 'x-bgc-key': 'key', 'x-bgc-seat': 's0', upgrade: 'websocket' } })).webSocket!;
      let frames = 0;
      const moved = new Promise<void>((done) => ws.addEventListener('message', (e) => JSON.parse(String(e.data)).t === 'frame' && ++frames === 2 && done()));
      ws.accept();
      ws.send(JSON.stringify({ t: 'move', move: 'step' }));
      await moved;
      ws.close();
    };
    const erase = async (id: string, stands: string) => (await ask(id, 'erase', { stands })).status;

    // Waiting for players: a new player, and then the start of the match, each change the answer.
    await make('waiting', ['s0', 's1']);
    const empty = (await ask('waiting', 'settle')).body.stands;
    await ask('waiting', 'seatname', { seat: 's0', nickname: 'Maya' });
    const one = (await ask('waiting', 'settle')).body.stands;
    assert.equal((await ask('waiting', 'start', { by: 's0' })).status, 200); // a bot takes the open seat
    assert.equal(await erase('waiting', one), 409, 'the match has started, with no move yet');

    // In play: so does a move.
    await make('playing', ['s0']);
    const before = (await ask('playing', 'settle')).body;
    assert.equal(before.end, undefined);
    await step('playing');
    assert.equal(await erase('playing', before.stands), 409);

    // The catalogue missed the last move, which also ended the game.
    hears = false;
    await step('playing');
    assert.equal((await ask('playing', 'settle')).status, 503, 'not until the catalogue has heard');
    hears = true;
    const { end, stands } = (await ask('playing', 'settle')).body;
    assert.deepEqual(end, { moves: 2, winners: ['s0'], scores: { s0: 2 } });
    rulesWork = false;
    assert.equal((await ask('playing', 'settle')).status, 422, 'nobody can say whether it is over');
    rulesWork = true;

    // Chat a player took back stays until its week is over; the rest is not touched.
    await make('talk', ['s0', 's1']);
    await ask('talk', 'seatname', { seat: 's0', nickname: 'Maya' });
    const ws = (await mf.dispatchFetch('http://room/room/talk/ws', { headers: { 'x-bgc-key': 'key', 'x-bgc-seat': 's0', upgrade: 'websocket' } })).webSocket!;
    ws.accept();
    const say = async (id: string) => {
      const heard = new Promise<void>((done) => ws.addEventListener('message', (e) => JSON.parse(String(e.data)).message?.id === id && done()));
      ws.send(JSON.stringify({ t: 'chat', text: id, clientMessageId: id }));
      await heard;
    };
    await say('taken back');
    assert.equal((await ask('talk', 'forget', { seat: 's0' })).body.messages, 1);
    await say('kept');
    const purge = async (hiddenBefore: number) => {
      const { recordings, recordingsFrom, ...chat } = (await ask('talk', 'clear', { chat: false, names: false, hiddenBefore })).body;
      assert.deepEqual([recordings, recordingsFrom], [0, null], 'nobody has talked');
      return chat;
    };
    const { messages, hiddenFrom } = await purge(0);
    assert.equal(messages, 0);
    assert.deepEqual(await purge(hiddenFrom - 1), { messages: 0, hiddenFrom });
    assert.deepEqual(await purge(hiddenFrom), { messages: 1, hiddenFrom: null });
    assert.equal((await ask('talk', 'chatcontext', { id: 'taken back', by: 's0' })).status, 404);
    assert.equal((await ask('talk', 'chatcontext', { id: 'kept', by: 's0' })).body.messages.length, 1);

    // The rules can't say who is on a team: the message comes back to its writer by its id, and tries count towards the chat limit.
    const refusal = (id: string) => new Promise<string>((done) => {
      ws.addEventListener('message', (e) => { const m = JSON.parse(String(e.data)); if (m.clientMessageId === id) done(m.error); });
      ws.send(JSON.stringify({ t: 'chat', text: id, clientMessageId: id, to: 'team' }));
    });
    assert.equal((await ask('talk', 'start', { by: 's0' })).status, 200);
    rulesWork = false;
    assert.match(await refusal('busy'), /try again/);
    let last = '';
    for (let i = 0; i < 10; i++) last = await refusal(`busy ${i}`);
    assert.doesNotMatch(last, /could not be reached/, 'the limit is met before the rules are asked');
    rulesWork = true;
    ws.close();

    assert.equal(await erase('playing', stands), 200);
    assert.equal((await ask('playing', 'settle')).status, 404);
  } finally {
    await mf.dispose();
  }
});
