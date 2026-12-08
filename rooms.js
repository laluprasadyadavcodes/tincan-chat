// Room and seat logic. No sockets and no timers: server.js passes in an opaque
// connection, the current time and a send(conn, msg) function. Keeping it pure is
// what lets rooms move to other servers later without touching this file.
import { randomBytes, randomUUID } from 'node:crypto';

export const GRACE_MS = 30_000;
export const MAX_TEXT = 2000;
export const MAX_NAME = 20;
export const MAX_HISTORY = 500;
export const MAX_ROOMS = 1000;
export const RATE = 5; // messages per second per seat

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const newRoomId = () => Array.from(randomBytes(10), (b) => ALPHABET[b % 36]).join('');
const newSeat = () => ({ key: randomUUID(), name: '', conn: null, offSince: null, sent: [] });

export function createRooms(send) {
  const rooms = new Map(); // id -> { id, seats: [seat, seat|null], history: [] }
  const where = new Map(); // conn -> { room, i }

  const friendOf = (room, i) => room.seats[1 - i];
  const info = (seat) => (seat ? { name: seat.name, online: !!seat.conn } : null);

  function tellFriend(room, i) {
    const friend = friendOf(room, i);
    if (friend?.conn) send(friend.conn, { t: 'friend', ...info(room.seats[i]) });
  }

  function attach(conn, room, i) {
    const seat = room.seats[i];
    if (seat.conn) {
      // Newest tab wins: the old tab is told and forgotten.
      send(seat.conn, { t: 'replaced' });
      where.delete(seat.conn);
    }
    seat.conn = conn;
    seat.offSince = null;
    where.set(conn, { room, i });
    send(conn, {
      t: 'room',
      id: room.id,
      key: seat.key,
      seat: i + 1,
      name: seat.name,
      friend: info(friendOf(room, i)),
      history: room.history.map((m) => ({ from: m.i === i ? 'you' : 'friend', text: m.text, at: m.at })),
    });
    tellFriend(room, i);
  }

  function cutRoom(room) {
    for (const seat of room.seats) {
      if (!seat?.conn) continue;
      send(seat.conn, { t: 'cut' });
      where.delete(seat.conn);
    }
    rooms.delete(room.id);
  }

  function handle(conn, msg, now) {
    if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return;
    const at = where.get(conn);

    if (msg.t === 'make') {
      if (at) return;
      if (rooms.size >= MAX_ROOMS) return send(conn, { t: 'oops', msg: 'Too many rooms right now. Try again in a minute.' });
      let id;
      do id = newRoomId(); while (rooms.has(id));
      const room = { id, seats: [newSeat(), null], history: [] };
      rooms.set(id, room);
      return attach(conn, room, 0);
    }

    if (msg.t === 'join') {
      if (at) return;
      const room = typeof msg.id === 'string' ? rooms.get(msg.id) : undefined;
      if (!room) return send(conn, { t: 'cut' });
      let i = typeof msg.key === 'string' ? room.seats.findIndex((s) => s?.key === msg.key) : -1;
      if (i < 0 && !room.seats[1]) room.seats[(i = 1)] = newSeat();
      if (i < 0) return send(conn, { t: 'cut' }); // link already used
      // The name comes with the join so "Sam picked up." is right the first time.
      if (typeof msg.name === 'string') room.seats[i].name = msg.name.trim().slice(0, MAX_NAME);
      return attach(conn, room, i);
    }

    if (!at) return;
    const { room, i } = at;
    const seat = room.seats[i];

    if (msg.t === 'name') {
      if (typeof msg.name !== 'string') return;
      seat.name = msg.name.trim().slice(0, MAX_NAME);
      return tellFriend(room, i);
    }

    if (msg.t === 'say') {
      if (typeof msg.text !== 'string' || !msg.text.trim()) return;
      if (msg.text.length > MAX_TEXT) return send(conn, { t: 'oops', msg: 'That one is too long. Keep it under 2,000 characters.' });
      const friend = friendOf(room, i);
      if (!friend) return send(conn, { t: 'oops', msg: "Your friend hasn't picked up yet." });
      seat.sent = seat.sent.filter((ts) => now - ts < 1000);
      if (seat.sent.length >= RATE) return send(conn, { t: 'oops', msg: 'Slow down a little.' });
      seat.sent.push(now);
      room.history.push({ i, text: msg.text, at: now });
      if (room.history.length > MAX_HISTORY) room.history.shift();
      send(conn, { t: 'say', from: 'you', text: msg.text, at: now });
      if (friend.conn) send(friend.conn, { t: 'say', from: 'friend', text: msg.text, at: now });
      return;
    }

    if (msg.t === 'typing') {
      const friend = friendOf(room, i);
      if (friend?.conn) send(friend.conn, { t: 'typing', on: msg.on === true });
      return;
    }

    if (msg.t === 'cut') return cutRoom(room);
  }

  // The connection closed. The seat stays for GRACE_MS so a refresh can retake it.
  function leave(conn, now) {
    const at = where.get(conn);
    if (!at) return;
    where.delete(conn);
    const seat = at.room.seats[at.i];
    seat.conn = null;
    seat.offSince = now;
    tellFriend(at.room, at.i);
  }

  // Delete rooms where nobody has been connected for GRACE_MS. server.js calls this every second.
  function sweep(now) {
    for (const room of rooms.values()) {
      const seats = room.seats.filter(Boolean);
      if (seats.every((s) => !s.conn && now - s.offSince >= GRACE_MS)) rooms.delete(room.id);
    }
  }

  return { handle, leave, sweep, size: () => rooms.size };
}
