// Unit tests for Mirror target label-in-name composition (WCAG 2.2 SC 2.5.3, G208).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeVisibleText, targetAriaLabel } from '../src/scene.ts';

test('normalizeVisibleText strips decorative symbols and collapses whitespace', () => {
  assert.equal(normalizeVisibleText('✓ Pick'), 'Pick');
  assert.equal(normalizeVisibleText('✔  Pass'), 'Pass');
  assert.equal(normalizeVisibleText('• Passed ·'), 'Passed');
  assert.equal(normalizeVisibleText('★ Winner ★'), 'Winner');
  assert.equal(normalizeVisibleText('✓'), '');
  assert.equal(normalizeVisibleText('  Re-roll  '), 'Re-roll');
});

test('targetAriaLabel preserves clean labels when tag text is already contained case-insensitively', () => {
  assert.equal(targetAriaLabel('Ace of spades, pass', 'Pass'), 'Ace of spades, pass');
  assert.equal(targetAriaLabel('Ace of spades, picked to pass', '✓ Pick'), 'Ace of spades, picked to pass');
  assert.equal(targetAriaLabel('Queen of spades, passed', 'Passed'), 'Queen of spades, passed');
  assert.equal(targetAriaLabel('Two of clubs, play', 'Play'), 'Two of clubs, play');
});

test('targetAriaLabel appends normalized visible tag text when omitted from label', () => {
  assert.equal(targetAriaLabel('Ace of spades, selected to pass', '✓ Pick'), 'Ace of spades, selected to pass, Pick');
  assert.equal(targetAriaLabel('Ace of spades', 'Passed'), 'Ace of spades, Passed');
  assert.equal(targetAriaLabel('Ace of spades', '✓'), 'Ace of spades');
  assert.equal(targetAriaLabel('', '✓ Pick'), 'Pick');
  assert.equal(targetAriaLabel('Ace of spades'), 'Ace of spades');
});
