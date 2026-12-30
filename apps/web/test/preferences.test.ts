import { test } from 'node:test';
import assert from 'node:assert/strict';
import { displaySettings, motionOf, preferences, speeds } from '../src/preferences.ts';

test('device motion and compatibility overrides leave the player’s choices intact', () => {
  for (const animationSpeed of speeds) {
    const s = { text: 100, animationSpeed, motion: motionOf(animationSpeed), viewerMode: 'minimal', muted: true } as const;
    assert.equal(displaySettings(s, true).motion, 'off');
    assert.equal(displaySettings(s, false).animationSpeed, animationSpeed);
    assert.equal(displaySettings(s, false).graphics, 'compatibility');
    assert.equal(displaySettings(s, false).sound, false);
    assert.equal(preferences({ ...s, graphics: 'compatibility' }).viewerMode, 'compat');
    assert.equal(preferences({ ...s, reducedMotion: true, motion: 'off' }).animationSpeed, animationSpeed);
  }
});

test('legacy motion and graphics controls take precedence over stale preferences', () => {
  const s = { text: 100, motion: 'off', animationSpeed: 1.5, graphics: 'auto', viewerMode: 'compat' } as const;
  assert.equal(preferences(s).animationSpeed, 'instant');
  assert.equal(preferences(s).viewerMode, 'tactile');
  assert.equal(preferences({ ...s, motion: '1x' }).animationSpeed, 1);
});
