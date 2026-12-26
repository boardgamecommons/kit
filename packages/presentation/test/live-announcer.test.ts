import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  LiveAnnouncer,
  LiveAnnouncerProvider,
  createLiveAnnouncerController,
} from '@boardgamecommons/presentation/live-announcer';

function createFakeSchedulers() {
  let nextId = 1;
  const timers = new Map<number, { fn: () => void; delayMs: number }>();
  const frames = new Map<number, () => void>();
  return {
    schedulers: {
      setTimeout(fn: () => void, delayMs: number) {
        const id = nextId++;
        timers.set(id, { fn, delayMs });
        return id;
      },
      clearTimeout(handle: unknown) {
        timers.delete(handle as number);
      },
      scheduleFrame(fn: () => void) {
        const id = nextId++;
        frames.set(id, fn);
        return id;
      },
      cancelFrame(handle: unknown) {
        frames.delete(handle as number);
      },
    },
    flushTimers() {
      const entries = [...timers.entries()];
      timers.clear();
      for (const [, entry] of entries) entry.fn();
    },
    flushFrames() {
      const entries = [...frames.entries()];
      frames.clear();
      for (const [, fn] of entries) fn();
    },
    pendingTimers: () => timers.size,
    pendingFrames: () => frames.size,
  };
}

test('LiveAnnouncer renders an empty polite atomic role="status" container on initial load', () => {
  const html = renderToStaticMarkup(createElement(LiveAnnouncerProvider, null, createElement('span', null, 'Board')));
  assert.match(html, /role="status"/);
  assert.match(html, /aria-live="polite"/);
  assert.match(html, /aria-atomic="true"/);
  assert.match(html, /<div[^>]*role="status"[^>]*><\/div>/);

  const direct = renderToStaticMarkup(createElement(LiveAnnouncer, { message: 'Your turn' }));
  assert.match(direct, /role="status"/);
  assert.match(direct, />Your turn<\/div>/);
});

test('controller debounces high-frequency announcements and emits only the final message', () => {
  const fake = createFakeSchedulers();
  const seen: string[] = [];
  const controller = createLiveAnnouncerController(fake.schedulers);
  controller.subscribe((msg) => seen.push(msg));

  controller.announce('Showing 12 games', { debounceMs: 350 });
  controller.announce('Showing 4 games', { debounceMs: 350 });
  controller.announce('Showing 1 game', { debounceMs: 350 });

  assert.equal(seen.length, 0);
  assert.equal(fake.pendingTimers(), 1);

  fake.flushTimers();
  assert.deepEqual(seen, ['Showing 1 game']);
  assert.equal(controller.getMessage(), 'Showing 1 game');
  controller.dispose();
});

test('controller re-announces identical consecutive messages by clearing and restoring on the next frame', () => {
  const fake = createFakeSchedulers();
  const seen: string[] = [];
  const controller = createLiveAnnouncerController(fake.schedulers);
  controller.subscribe((msg) => seen.push(msg));

  controller.announce('Your turn');
  assert.deepEqual(seen, ['Your turn']);

  controller.announce('Your turn');
  assert.deepEqual(seen, ['Your turn', '']);
  assert.equal(fake.pendingFrames(), 1);

  fake.flushFrames();
  assert.deepEqual(seen, ['Your turn', '', 'Your turn']);
  controller.dispose();
});
