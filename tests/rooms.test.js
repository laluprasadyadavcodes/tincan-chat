import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRooms, GRACE_MS, MAX_TEXT, MAX_NAME, MAX_HISTORY, MAX_ROOMS, RATE } from '../rooms.js';

// A fake connection just records what it was sent.
const conn = () => ({ got: [] });
const last = (c) => c.got.at(-1);
const setup = () => createRooms((c, m) => c.got.push(m));

// Maker + friend in one room, both online.
function pair(r, now = 0) {
  const a = conn(), b = conn();
  r.handle(a, { t: 'make' }, now);
  const { id, key } = last(a);
  r.handle(b, { t: 'join', id }, now);
  return { a, b, id, keyA: key, keyB: last(b).key };
}

test('make gives a short random room id and a seat key', () => {
  const r = setup(), a = conn();
  r.handle(a, { t: 'make' }, 0);
  const m = last(a);
  assert.equal(m.t, 'room');
  assert.match(m.id, /^[a-z0-9]{10}$/);
  assert.match(m.key, /^[0-9a-f-]{36}$/);
  assert.equal(m.seat, 1);
  assert.equal(m.friend, null);
  assert.deepEqual(m.history, []);
});

test('friend picks up: takes seat 2 and the maker is told', () => {
  const r = setup();
  const { a, b } = pair(r);
  assert.equal(last(b).t, 'room');
  assert.equal(last(b).seat, 2);
  assert.deepEqual(last(b).friend, { name: '', online: true });
  assert.deepEqual(last(a), { t: 'friend', name: '', online: true });
});

test('the link works once: a third person is refused', () => {
  const r = setup();
  const { id } = pair(r);
  const c = conn();
  r.handle(c, { t: 'join', id }, 0);
  assert.deepEqual(c.got, [{ t: 'cut' }]);
  r.handle(c, { t: 'join', id, key: 'made-up' }, 0);
  assert.deepEqual(last(c), { t: 'cut' });
});

test('joining a room that does not exist says cut', () => {
  const r = setup(), c = conn();
  for (const id of ['nope', undefined, 42, '__proto__']) r.handle(c, { t: 'join', id }, 0);
  assert.deepEqual(c.got, Array(4).fill({ t: 'cut' }));
});

test('talking: both sides get the message, labelled you/friend', () => {
  const r = setup();
  const { a, b } = pair(r);
  r.handle(a, { t: 'say', text: 'you there?' }, 5);
  assert.deepEqual(last(a), { t: 'say', from: 'you', text: 'you there?', at: 5 });
  assert.deepEqual(last(b), { t: 'say', from: 'friend', text: 'you there?', at: 5 });
});

test('the maker cannot talk before the friend picks up', () => {
  const r = setup(), a = conn();
  r.handle(a, { t: 'make' }, 0);
  r.handle(a, { t: 'say', text: 'hello?' }, 0);
  assert.equal(last(a).t, 'oops');
  const b = conn();
  r.handle(b, { t: 'join', id: a.got[0].id }, 0);
  assert.deepEqual(last(b).history, []); // nothing was stored
});

test('message length: 2000 is fine, 2001 is refused, blank is ignored', () => {
  const r = setup();
  const { a, b } = pair(r);
  r.handle(a, { t: 'say', text: 'x'.repeat(MAX_TEXT) }, 0);
  assert.equal(last(b).text.length, MAX_TEXT);
  const before = b.got.length;
  r.handle(a, { t: 'say', text: 'x'.repeat(MAX_TEXT + 1) }, 0);
  assert.equal(last(a).t, 'oops');
  r.handle(a, { t: 'say', text: '   \n ' }, 0);
  r.handle(a, { t: 'say', text: 123 }, 0);
  r.handle(a, { t: 'say' }, 0);
  assert.equal(b.got.length, before);
});

test('rate limit: 5 per second per seat, then it recovers', () => {
  const r = setup();
  const { a, b } = pair(r);
  for (let n = 0; n < RATE; n++) r.handle(a, { t: 'say', text: `m${n}` }, 100);
  r.handle(a, { t: 'say', text: 'too fast' }, 500);
  assert.equal(last(a).t, 'oops');
  assert.equal(last(b).text, 'm4');
  r.handle(a, { t: 'say', text: 'ok now' }, 1100);
  assert.equal(last(b).text, 'ok now');
});

test('rate limit survives a reconnect (it lives on the seat)', () => {
  const r = setup();
  const { a, id, keyA } = pair(r);
  for (let n = 0; n < RATE; n++) r.handle(a, { t: 'say', text: 'x' }, 0);
  r.leave(a, 0);
  const a2 = conn();
  r.handle(a2, { t: 'join', id, key: keyA }, 0);
  r.handle(a2, { t: 'say', text: 'sneaky' }, 10);
  assert.equal(last(a2).t, 'oops');
});

test('history keeps only the last 500 messages', () => {
  const r = setup();
  const { a, id, keyA } = pair(r);
  for (let n = 0; n < MAX_HISTORY + 3; n++) r.handle(a, { t: 'say', text: `m${n}` }, n * 1000);
  r.leave(a, 0);
  const a2 = conn();
  r.handle(a2, { t: 'join', id, key: keyA }, 0);
  const h = last(a2).history;
  assert.equal(h.length, MAX_HISTORY);
  assert.equal(h[0].text, 'm3');
});

test('refresh within the grace period: same seat, conversation intact, friend told', () => {
  const r = setup();
  const { a, b, id, keyB } = pair(r);
  r.handle(a, { t: 'say', text: 'hi' }, 0);
  r.handle(b, { t: 'say', text: 'hey' }, 0);
  r.leave(b, 1000);
  assert.deepEqual(last(a), { t: 'friend', name: '', online: false });
  r.sweep(1000 + GRACE_MS - 1);
  const b2 = conn();
  r.handle(b2, { t: 'join', id, key: keyB }, 1000 + GRACE_MS - 1);
  const m = last(b2);
  assert.equal(m.seat, 2);
  assert.deepEqual(m.history.map((h) => [h.from, h.text]), [['friend', 'hi'], ['you', 'hey']]);
  assert.deepEqual(last(a), { t: 'friend', name: '', online: true });
});

test('both gone for 30s: the room is deleted', () => {
  const r = setup();
  const { a, b, id, keyA } = pair(r);
  r.leave(a, 0);
  r.leave(b, 5000);
  r.sweep(5000 + GRACE_MS - 1);
  assert.equal(r.size(), 1); // grace counts from the LAST person leaving
  r.sweep(5000 + GRACE_MS);
  assert.equal(r.size(), 0);
  const a2 = conn();
  r.handle(a2, { t: 'join', id, key: keyA }, 0);
  assert.deepEqual(a2.got, [{ t: 'cut' }]);
});

test('one person still there: the room never expires, the other can come back', () => {
  const r = setup();
  const { a, id, keyB, b } = pair(r);
  r.leave(b, 0);
  r.sweep(GRACE_MS * 100);
  assert.equal(r.size(), 1);
  const b2 = conn();
  r.handle(b2, { t: 'join', id, key: keyB }, GRACE_MS * 100);
  assert.equal(last(b2).t, 'room');
  assert.equal(last(a).online, true);
});

test('an unused link dies 30s after the maker leaves', () => {
  const r = setup(), a = conn();
  r.handle(a, { t: 'make' }, 0);
  r.leave(a, 0);
  r.sweep(GRACE_MS);
  assert.equal(r.size(), 0);
});

test('the friend can still pick up while the maker is briefly away', () => {
  const r = setup(), a = conn(), b = conn();
  r.handle(a, { t: 'make' }, 0);
  r.leave(a, 0);
  r.handle(b, { t: 'join', id: a.got[0].id }, 10_000);
  assert.equal(last(b).seat, 2);
  assert.deepEqual(last(b).friend, { name: '', online: false });
});

test('messages sent while the friend is away are there when they return', () => {
  const r = setup();
  const { a, b, id, keyB } = pair(r);
  r.leave(b, 0);
  r.handle(a, { t: 'say', text: 'still there?' }, 1);
  const b2 = conn();
  r.handle(b2, { t: 'join', id, key: keyB }, 2);
  assert.deepEqual(last(b2).history.map((h) => h.text), ['still there?']);
});

test('newest tab wins: old tab is told, then ignored', () => {
  const r = setup();
  const { a, b, id, keyA } = pair(r);
  const a2 = conn();
  r.handle(a2, { t: 'join', id, key: keyA }, 0);
  assert.deepEqual(last(a), { t: 'replaced' });
  assert.equal(last(a2).seat, 1);
  const bCount = b.got.length;
  r.handle(a, { t: 'say', text: 'from old tab' }, 0);
  r.leave(a, 0); // old tab closing must not take the seat offline
  assert.equal(b.got.length, bCount); // the old tab reaches nobody
  r.handle(a2, { t: 'say', text: 'from new tab' }, 0);
  assert.equal(last(b).text, 'from new tab');
  r.sweep(GRACE_MS * 10);
  assert.equal(r.size(), 1);
});

test('cut: both are told, the room is gone, and nothing more gets through', () => {
  const r = setup();
  const { a, b, id, keyA } = pair(r);
  r.handle(b, { t: 'cut' }, 0);
  assert.deepEqual(last(a), { t: 'cut' });
  assert.deepEqual(last(b), { t: 'cut' });
  assert.equal(r.size(), 0);
  r.handle(a, { t: 'say', text: 'hello?' }, 0);
  assert.deepEqual(last(a), { t: 'cut' });
  const a2 = conn();
  r.handle(a2, { t: 'join', id, key: keyA }, 0);
  assert.deepEqual(a2.got, [{ t: 'cut' }]);
});

test('typing goes only to the friend, as a strict boolean', () => {
  const r = setup();
  const { a, b } = pair(r);
  const aCount = a.got.length;
  r.handle(a, { t: 'typing', on: true }, 0);
  assert.deepEqual(last(b), { t: 'typing', on: true });
  r.handle(a, { t: 'typing', on: 'yes' }, 0);
  assert.deepEqual(last(b), { t: 'typing', on: false });
  assert.equal(a.got.length, aCount);
});

test('names: trimmed, capped at 20, shown to the friend and kept on refresh', () => {
  const r = setup();
  const { a, b, id, keyB } = pair(r);
  r.handle(b, { t: 'name', name: '   Samantha Montgomery-Smith  ' }, 0);
  assert.equal(last(a).name, 'Samantha Montgomery-Smith'.slice(0, MAX_NAME));
  r.handle(b, { t: 'name', name: 7 }, 0);
  assert.equal(last(a).name.length, MAX_NAME);
  r.leave(b, 0);
  const b2 = conn();
  r.handle(b2, { t: 'join', id, key: keyB }, 0);
  assert.equal(last(b2).name, 'Samantha Montgomery-Smith'.slice(0, MAX_NAME));
});

test('a name sent with the join is in the very first "picked up" message', () => {
  const r = setup(), a = conn(), b = conn();
  r.handle(a, { t: 'make' }, 0);
  r.handle(b, { t: 'join', id: a.got[0].id, name: '  Sam ' }, 0);
  assert.deepEqual(last(a), { t: 'friend', name: 'Sam', online: true });
  assert.equal(last(b).name, 'Sam');
  const c = conn(); // a refused third person's name changes nothing
  r.handle(c, { t: 'join', id: a.got[0].id, name: 'Mallory' }, 0);
  assert.equal(last(a).name, 'Sam');
});

test('a connection already in a room cannot make or join another', () => {
  const r = setup();
  const { a } = pair(r);
  const count = a.got.length;
  r.handle(a, { t: 'make' }, 0);
  r.handle(a, { t: 'join', id: 'whatever' }, 0);
  assert.equal(a.got.length, count);
  assert.equal(r.size(), 1);
});

test('room cap: the 1001st room is refused politely', () => {
  const r = setup();
  for (let n = 0; n < MAX_ROOMS; n++) r.handle(conn(), { t: 'make' }, 0);
  const c = conn();
  r.handle(c, { t: 'make' }, 0);
  assert.equal(last(c).t, 'oops');
  assert.equal(r.size(), MAX_ROOMS);
});

test('garbage input never throws and does nothing', () => {
  const r = setup(), c = conn();
  for (const m of [null, undefined, 5, 'say', [], {}, { t: 5 }, { t: 'nope' }, { t: 'say', text: 'hi' }, { t: 'cut' }, { t: 'name', name: 'x' }]) {
    r.handle(c, m, 0);
  }
  r.leave(c, 0);
  r.leave(conn(), 0);
  assert.deepEqual(c.got, []);
});
