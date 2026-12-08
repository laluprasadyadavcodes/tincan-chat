// The only file that knows about the network: serves public/ and runs the WebSocket.
// shortcut: rooms live in this one process's memory. To run several servers, route each
// room id to one server (rooms share nothing) and change only this file.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { createRooms } from './rooms.js';

const PUBLIC = fileURLToPath(new URL('./public/', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const HEARTBEAT_MS = 25_000;
const MAX_FRAME = 4096;

async function serveFile(req, res) {
  const path = new URL(req.url, 'http://x').pathname;
  // "/" and "/r/<id>" are the same page; the page reads the room id from the address.
  const file = path === '/' || /^\/r\/[a-z0-9]{10}$/.test(path) ? 'index.html' : normalize(path).slice(1);
  const full = join(PUBLIC, file);
  if (!full.startsWith(PUBLIC) || !TYPES[extname(full)]) return notFound(res);
  try {
    let body = await readFile(full);
    if (file === 'index.html') body = body.toString().replace('content="/og.png"', `content="${siteOrigin(req)}/og.png"`);
    res.writeHead(200, { 'content-type': TYPES[extname(full)] });
    res.end(body);
  } catch {
    notFound(res);
  }
}

// Link previews need the image's full address. Only a plain host gets through, so nothing
// odd is ever written into the page; anything else leaves the address relative.
// shortcut: trusts the Host and X-Forwarded-Proto headers, fine while no shared cache sits in
// front; if a CDN is added, use a fixed PUBLIC_URL setting instead.
function siteOrigin(req) {
  const host = req.headers.host ?? '';
  if (!/^([a-z0-9.-]+|\[[0-9a-f:.]+\])(:\d{1,5})?$/i.test(host)) return '';
  const https = req.headers['x-forwarded-proto']?.split(',')[0].trim() === 'https';
  return `${https ? 'https' : 'http'}://${host}`;
}

function notFound(res) {
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('Not found');
}

// Origin can be "null" or junk; new URL() would throw inside the handshake and crash the process.
function sameHost(origin, host) {
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export function start(port = 3000) {
  const server = http.createServer(serveFile);
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: MAX_FRAME,
    // Browsers always send Origin, so a mismatch means another site. Tools without a
    // browser send none; they could fake it anyway, so the rooms logic validates everything.
    verifyClient: ({ origin, req }) => !origin || sameHost(origin, req.headers.host),
  });

  const rooms = createRooms((ws, msg) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  });

  wss.on('connection', (ws) => {
    ws.alive = true;
    ws.on('pong', () => (ws.alive = true));
    ws.on('message', (data) => {
      let msg;
      try {
        msg = JSON.parse(data);
      } catch {
        return;
      }
      rooms.handle(ws, msg, Date.now());
    });
    // Oversized or broken frames emit 'error'; without a listener Node would crash the process.
    // The socket closes itself afterwards, and 'close' frees the seat.
    ws.on('error', () => {});
    ws.on('close', () => rooms.leave(ws, Date.now()));
  });

  // Pings keep quiet chats alive through proxies and catch connections that died silently.
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive) ws.terminate();
      else {
        ws.alive = false;
        ws.ping();
      }
    }
  }, HEARTBEAT_MS);
  const sweeper = setInterval(() => rooms.sweep(Date.now()), 1000);

  server.listen(port);
  return {
    server,
    close() {
      clearInterval(heartbeat);
      clearInterval(sweeper);
      for (const ws of wss.clients) ws.terminate();
      wss.close();
      server.close();
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3000;
  start(port);
  console.log(`Tincan on http://localhost:${port}`);
}
