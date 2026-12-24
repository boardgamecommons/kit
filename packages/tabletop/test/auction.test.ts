import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auction } from '../src/index.ts';

const seats = ['s0', 's1', 's2'];

test('open outcry auction runs clockwise until all others pass', () => {
  let a = auction.create('open', 's0', seats);
  assert.deepEqual(auction.activeSeats(a), ['s1']);
  a = auction.bid(a, 's1', 10);
  assert.deepEqual(auction.activeSeats(a), ['s2']);
  a = auction.bid(a, 's2', 15);
  assert.deepEqual(auction.activeSeats(a), ['s0']);
  a = auction.pass(a, 's0');
  assert.deepEqual(auction.activeSeats(a), ['s1']);
  a = auction.pass(a, 's1');
  assert.equal(a.resolved, true);
  assert.equal(a.winner, 's2');
  assert.equal(a.price, 15);
});

test('once-around auction gives each player one chance ending with auctioneer', () => {
  let a = auction.create('once-around', 's0', seats);
  a = auction.bid(a, 's1', 12);
  a = auction.pass(a, 's2');
  assert.deepEqual(auction.activeSeats(a), ['s0']);
  a = auction.bid(a, 's0', 13);
  assert.equal(a.resolved, true);
  assert.equal(a.winner, 's0');
  assert.equal(a.price, 13);
});

test('sealed-bid auction runs simultaneously, hides bids via secretsFor and breaks ties from auctioneer', () => {
  let a = auction.create('sealed', 's0', seats);
  assert.deepEqual(auction.activeSeats(a), ['s1', 's2', 's0']);
  a = auction.bid(a, 's2', 20);
  assert.deepEqual(auction.secretsFor(a, 's1'), ['sealed:s2:20']);
  assert.deepEqual(auction.secretsFor(a, 's2'), []);
  a = auction.bid(a, 's0', 20);
  a = auction.bid(a, 's1', 10);
  assert.equal(a.resolved, true);
  assert.equal(a.winner, 's0', 'auctioneer wins tie');
  assert.equal(a.price, 20);
  assert.deepEqual(auction.secretsFor(a, null), []);
});

test('fixed-price auction lets auctioneer set price and defaults back to auctioneer if all pass', () => {
  let a = auction.create('fixed', 's0', seats);
  assert.deepEqual(auction.activeSeats(a), ['s0']);
  a = auction.setPrice(a, 's0', 25);
  assert.deepEqual(auction.activeSeats(a), ['s1']);
  a = auction.pass(a, 's1');
  assert.deepEqual(auction.activeSeats(a), ['s2']);
  a = auction.pass(a, 's2');
  assert.equal(a.resolved, true);
  assert.equal(a.winner, 's0');
  assert.equal(a.price, 25);
});
