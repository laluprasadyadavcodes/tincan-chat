import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import WebSocket from 'ws';
import { start } from '../server.js';

let app, base;
before(async () => {
  app = start(0);
  await once(app.server, 'listening');
  base = `127.0.0.1:${app.server.address().port}`;
});
after(() => app.close());

// A client that queues every message so tests can await the next one.
async function client(headers = {}) {
  const ws = new WebSocket(`ws://${base}/ws`, { headers });
  const queue = [], waiting = [];
  ws.on('message', (d) => {
    const m = JSON.parse(d);
    waiting.length ? waiting.shift()(m) : queue.push(m);
  });
  await once(ws, 'open');
  ws.next = () => (queue.length ? Promise.resolve(queue.shift()) : new Promise((r) => waiting.push(r)));
  ws.say = (m) => ws.send(JSON.stringify(m));
  return ws;
}

test('two real clients: make, pick up, talk, type, cut', async () => {
  const a = await client(), b = await client();
  a.say({ t: 'make' });
  const room = await a.next();
  assert.equal(room.t, 'room');

  b.say({ t: 'join', id: room.id });
  assert.equal((await b.next()).seat, 2);
  assert.deepEqual(await a.next(), { t: 'friend', name: '', online: true });

  a.say({ t: 'say', text: 'you there?' });
  assert.equal((await a.next()).from, 'you');
  assert.deepEqual(((m) => [m.from, m.text])(await b.next()), ['friend', 'you there?']);

  b.say({ t: 'typing', on: true });
  assert.deepEqual(await a.next(), { t: 'typing', on: true });

  b.say({ t: 'cut' });
  assert.deepEqual(await a.next(), { t: 'cut' });
  assert.deepEqual(await b.next(), { t: 'cut' });
  a.close(); b.close();
});

test('closing a tab tells the friend, and the seat key brings them back', async () => {
  const a = await client(), b = await client();
  a.say({ t: 'make' });
  const { id } = await a.next();
  b.say({ t: 'join', id });
  const { key } = await b.next();
  await a.next(); // friend online

  b.close();
  assert.deepEqual(await a.next(), { t: 'friend', name: '', online: false });

  const b2 = await client();
  b2.say({ t: 'join', id, key });
  assert.equal((await b2.next()).seat, 2);
  assert.deepEqual(await a.next(), { t: 'friend', name: '', online: true });
  a.close(); b2.close();
});

test('bad JSON is ignored and the connection keeps working', async () => {
  const a = await client();
  a.send('{not json');
  a.send(Buffer.from([0xff, 0x00]));
  a.say({ t: 'make' });
  assert.equal((await a.next()).t, 'room');
  a.close();
});

test('a frame over 4 KB closes that connection', async () => {
  const a = await client();
  a.send('x'.repeat(5000));
  const [code] = await once(a, 'close');
  assert.equal(code, 1009);
});

test('another site cannot open a socket; a "null" origin does not crash the server', async () => {
  for (const origin of ['https://evil.example', 'null', '::::']) {
    const ws = new WebSocket(`ws://${base}/ws`, { headers: { origin } });
    ws.on('error', () => {}); // the refusal is expected
    const [, res] = await once(ws, 'unexpected-response');
    assert.equal(res.statusCode, 401);
    res.destroy();
  }
  const ok = await client({ origin: `http://${base}` });
  ok.say({ t: 'make' });
  assert.equal((await ok.next()).t, 'room');
  ok.close();
});

test('HTTP: the page, room links, styles and fonts are served with the right types', async () => {
  const cases = [
    ['/', 'text/html; charset=utf-8'],
    ['/r/abcde12345', 'text/html; charset=utf-8'],
    ['/style.css', 'text/css'],
    ['/app.js', 'text/javascript'],
    ['/fonts/fredoka.woff2', 'font/woff2'],
    ['/og.png', 'image/png'],
  ];
  for (const [path, type] of cases) {
    const res = await fetch(`http://${base}${path}`);
    assert.equal(res.status, 200, path);
    assert.equal(res.headers.get('content-type'), type, path);
  }
});

test('HTTP: files outside public/ are never served', async () => {
  for (const path of ['/../package.json', '/..%2fpackage.json', '/server.js', '/r/short', '/nope.html']) {
    const res = await fetch(`http://${base}${path}`);
    assert.equal(res.status, 404, path);
  }
});

// fetch() can't set Host, so use node:http.
function getPage(headers) {
  return new Promise((resolve, reject) => {
    http.get(`http://${base}/r/abcde12345`, { headers }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve(body));
    }).on('error', reject);
  });
}

test('HTTP: the preview image gets a full address built from the request', async () => {
  const image = (page) => page.match(/property="og:image" content="([^"]*)"/)[1];
  assert.equal(image(await getPage({ host: 'tincan.example:8080' })), 'http://tincan.example:8080/og.png');
  assert.equal(image(await getPage({ host: 'tincan.example', 'x-forwarded-proto': 'https' })), 'https://tincan.example/og.png');
  assert.equal(image(await getPage({ host: '[::1]:3000' })), 'http://[::1]:3000/og.png');
  // A host that could break out of the attribute leaves the address relative.
  for (const host of ['a"b.example', 'a<b>.example', 'x.example/evil', 'a b.example']) {
    assert.equal(image(await getPage({ host })), '/og.png', host);
  }
});
