# tincan

A one-on-one chat with no accounts and no app. Make a room, send the link to a friend,
and when they open it you're talking. When you both leave, the room and every message
in it are gone.

Link: https://tincan-chat.onrender.com 

## Run it

Needs Node 20 or newer.

```bash
npm install
npm start        # http://localhost:3000
npm test         # node --test, no extra packages
```

To try it alone, open the room link on a second address (e.g. `127.0.0.1:3000` if you made
the room on `localhost:3000`). Two tabs on the same address share a seat, so the newest tab
takes over.

## How it works

- `rooms.js` holds the room logic (seats, the 30-second grace period, cut, limits). It never
  touches the network or timers, so it's tested on its own.
- `server.js` serves `public/` and runs one WebSocket at `/ws`. Rooms live only in memory.
- `public/` is a plain HTML/CSS/JS page with no build step.

Messages are never written to disk. A room is deleted 30 seconds after nobody is connected,
or straight away when someone cuts the string.

## Status

Milestones 1–5 of [PLAN.md](PLAN.md) are done: the chat, the animated string, dark mode,
the link preview and the phone layout. Next is putting it online.

The link preview image `public/og.png` is made from `scripts/og.html`; rebuild it with
`sh scripts/og.sh` (needs Google Chrome).

## Fonts

Fredoka and DM Sans are included in `public/fonts/` under the SIL Open Font License 1.1
(see the `OFL-*.txt` files there).
