import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Host, Player, wait } from '../client.ts';

test('a slow phone hears its messages in order, even when the players’ process runs late', async () => {
  const host = new Host('http://127.0.0.1');
  const phone = () => new Player(host, 't', null, { slow: true }) as unknown as { later(bytes: number, fn: () => void): void };
  for (let round = 0; round < 8; round++) {
    // Many phones, a few milliseconds ahead, so that every length of wait is already in use.
    for (let i = 0; i < 200; i++) setTimeout((p: ReturnType<typeof phone>) => { for (let k = 0; k < 5; k++) p.later(1300 + (i % 7) * 100, () => {}); }, i % 9, phone());
    await wait(9);
    const heard: number[] = [];
    const p = phone();
    for (let k = 1; k <= 5; k++) p.later(1500, () => heard.push(k));
    setTimeout(() => { for (const t = performance.now(); performance.now() - t < 25; ); }, 80);
    await wait(200);
    assert.deepEqual(heard, [1, 2, 3, 4, 5]);
  }
});
