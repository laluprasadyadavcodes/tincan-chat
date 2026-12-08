# Tincan — Master Plan (v1)

A one-on-one chat with no accounts and no app. You make a room, it gives you a link,
you send the link to a friend, and when they open it you're talking. When you both
leave, the room and every message in it are gone.

The look, copy and motion follow **Tincan Brand Guidelines.pdf** (v1, December 2026).
This plan only repeats what the build needs; the PDF wins if the two disagree.

---

## 1. Decisions (from the planning Q&A)

| # | Topic | Decision |
|---|-------|----------|
| 1 | Product | Make a room → copy link → friend picks up → talk 1:1 |
| 2 | Leaving | Closing the tab or losing the connection starts a **30s grace period**. Back within 30s = nothing lost |
| 3 | Third person | **The link works once.** Each seat gets a secret seat key saved in that browser; only those two browsers can get in |
| 4 | Unused link | Lives only while the maker's tab is open (plus the 30s grace) |
| 5 | Messages | Text and emoji only |
| 6 | Live touches | Typing indicator ("Sam is talking…") and a **Cut the string** button |
| 7 | Cut button | Asks once: "Cut the string? This closes the room for both of you." → Cut / Keep talking |
| 8 | Privacy | HTTPS, memory only, never written to disk |
| 9 | Stack | Plain HTML/CSS/JS page + Node with the `ws` package. No framework, no build step |
| 10 | Hosting | Render free tier |
| 11 | Brand | Tincan guidelines: colours, type, shape, copy, motion, accessibility |
| 12 | Layout | **One pane**: string stage on top, one chat pane below (yours coral on the right, friend's blue on the left) |
| 13 | Names | **Optional.** Type one or skip. No name = "your friend". Never "Them", "Guest 1" or "Anonymous" |
| 14 | Link | Short but random: `/r/k7m2qx9tpa` (10 characters) |
| 15 | Brand extras in v1 | Link preview card (Open Graph image) and dark mode |

Decisions made during planning (not asked, easy to change):

- **Message cap:** 2,000 characters. **Name cap:** 20 characters.
- **Rate limit:** 5 messages per second per connection; extra messages are dropped with a status line.
- **History in memory:** the server keeps the last 500 messages of a room so a refresh within
  the grace period shows the conversation again. They are deleted with the room.
- **Maker's name:** an optional "Your name" field on the waiting screen, under the link chip.
- **Two tabs, same seat:** the newest tab wins; the old one is told and ignored.
- **Talking before pickup:** not allowed. The composer stays off until the friend picks up, and the
  server refuses it too. While a picked-up friend is briefly away, messages are kept for their return.
- **Fonts:** self-hosted in `public/fonts/` (Fredoka and DM Sans variable woff2, Latin only, SIL Open
  Font License), so visitors never contact Google.
- **No timestamps** on bubbles, as in the guide's example.
- **Pick up:** one optional name box and a "Pick up" button; leaving it blank is the skip.
- **Copy not in the guide** (my wording, easy to change): "This room is open in another tab." /
  "Carry on talking there.", "Can't reach the string." / "Check your connection and try again.",
  "Cut the string? This closes the room for both of you." / "Keep talking" / "Cut", and the server's
  "Slow down a little." and "Too many rooms right now. Try again in a minute."
- **Bubble timing:** your bubble shows the moment you send; your friend's pops in when its ball lands
  on your can (~1s). Bubbles are ordered by server time, so a late landing still sits where it was sent.
- **Spring:** pulling tight uses the guide's formula with damping 0.75 (not 0.9), because 0.9 bows the
  string 19px above straight and swings 3 times, against the guide's "one overshoot". Going slack uses a
  softer spring (pull 0.012, damping 0.82, ~0.9s) for the guide's "slowly sags back".
- **Wiggle:** only "Copy link" while waiting, until it's used.
- **Hidden tabs:** no balls and no animation; the string jumps to its final shape.
- **Link preview:** title "Someone wants to talk. Pick up.", line "No accounts. No app. Just a link.",
  the same card for every link (home page included). The server writes the image's full address from
  each request (WhatsApp and iMessage need one), after checking the address is a plain host.
- **Dark mode:** a round sun/moon button in the header (every screen) flips light and dark. It starts
  on the device setting and remembers the choice in this browser (`tincan:theme`); the theme is set
  before the page paints, so there's no flash. Can labels keep navy text in both modes, because
  near-white on coral is the guide's "never".
- **Separate chat screen** (owner's call after seeing the one-page room): waiting and chat are two
  screens. The chat appears when the friend picks up and stays while they're away; the link isn't
  shown there because it no longer lets anyone new in. A half-typed name is still saved on the switch,
  and the cursor moves to the message box. The chat header uses the friend tint, since it names them.
- **Phone message hint:** "Talk into the can" below 600px wide, where the full line is cut off.
- **Heartbeat:** the server pings every 25s so dead connections are noticed and Render's idle
  timeout doesn't drop a quiet chat.
- **Logo:** no logo files were supplied, so the can mark is redrawn as inline SVG from the guide's
  description (upright can, coral lid, white body, navy outline, string curling off to the right).

---

## 2. Room lifecycle (server)

```
  "Make a room"                    friend opens link
  ───────────▶ WAITING ───────────────────────────▶ TALKING
               (seat 1)          (seat 2 taken,      (both seats)
                  │               link used up)         │
                  │ maker gone 30s                      │ both gone 30s
                  │                                     │ or anyone cuts
                  ▼                                     ▼
                 CUT  ◀─────────────────────────────────┘
          (room deleted from memory)
```

- A room has exactly **2 seats**. Each seat has a `key` (random UUID), an optional `name`
  and `online: true/false`.
- A connection **takes a seat** by sending the room id plus its seat key:
  - known key → that seat comes back online (refresh / reconnect)
  - no key and seat 2 is free → seat 2 is created and its key is sent back
  - anything else → `cut` ("This string's been cut.")
- When a seat's socket closes, the seat goes offline. If **no seat is online for 30s**, the room
  is deleted. A friend who goes offline can come back in the same browser while the other
  person is still there.
- **Cut** deletes the room right away and tells both sides.

## 3. Messages on the wire (JSON over one WebSocket)

| Client → server | Meaning |
|---|---|
| `{t:"make"}` | Make a room. Reply: `room {id, key, seat:1}` |
| `{t:"join", id, key?, name?}` | Take or retake a seat (a name here is set before the friend is told) |
| `{t:"name", name}` | Set or change my name |
| `{t:"say", text}` | Send a message |
| `{t:"typing", on}` | Started / stopped typing (stop 260ms after the last key) |
| `{t:"cut"}` | Cut the string for both |

| Server → client | Meaning |
|---|---|
| `{t:"room", id, key, seat, name, friend, history}` | You're in. `name` = your own saved name, `friend` = `{name, online}` or `null` |
| `{t:"replaced"}` | This room was opened in a newer tab; this tab stops ("This room is open in another tab.") |
| `{t:"friend", name, online}` | Friend picked up, came back, went away or renamed |
| `{t:"say", from:"you"/"friend", text, at}` | A message (yours is echoed back so all tabs agree) |
| `{t:"typing", on}` | Friend typing |
| `{t:"cut"}` | Room is gone (cut, expired, full or never existed) |
| `{t:"oops", msg}` | Rate limit / too long. Shown in the status line |

The server is the only source of truth: it checks length, rate and seat on every message
before passing it on.

---

## 4. Screens

| Screen | What's on it | Copy (from the guide) |
|---|---|---|
| Landing | Mint ground, string stage as hero (slack), `display-xl` headline, one coral button | "Make a room." · "No accounts. No app. Just a link." · button "Make a room" |
| Waiting | Centred: string slack, friend's can at 30%, status, link chip, optional name field | "Waiting on the other can…" · "Share the link. The string pulls tight when your friend picks up." · "Copy link" → "Copied!" |
| Pick up (friend) | Optional name box with Skip | "Someone wants to talk. Pick up." |
| Chat | Only the chat: the cans as a thin band, one pane filling the window (header = friend's name + status line, "is talking…" on the right), messages, composer pinned at the bottom. No link, name field, big status or footer. Stays here while the friend is away | "Connected. The string is tight." · toast "Sam picked up." · "Sam is talking…" · "Sam put the can down." · placeholder "Talk into the can, press Enter" · "Send" |
| Cut | String in two halves on the ground, `display` headline, one button | "This string's been cut." · "Rooms close when everyone leaves, and nothing is kept. Make a new one in a second." · "Make a new room" |

Other status lines: friend away "Sam put the can down." · own connection lost "The string went
slack. Trying to reconnect…" → "Back on the string."
Footer on every screen except the chat: "Rooms close when everyone leaves. We don't keep your messages."

## 5. The string stage

Drawn as inline SVG; the sag is a damped spring stepped each frame
(`velocity = (velocity + (target − sag) × 0.05) × 0.9; sag += velocity`).

| State | String does | Trigger |
|---|---|---|
| Slack | Deep curve (sag ≈ 60), friend can at 30% | Waiting / friend away |
| Taut | Springs to sag ≈ 6 with one overshoot, friend can fades in and wobbles | Friend picks up |
| Talking | Shiver ±2.5px, ~140ms cycle | Either person typing |
| Carrying | Ball in sender's colour travels the string in 1000ms (ease in-out) | Message sent |
| Arrival | String vibrates ~320ms, receiving can wobbles ±8°, bubble pops in | Ball reaches the other can |
| Cut | String breaks in the middle, both halves drop | Room closed |

Every state also has a text status line. With `prefers-reduced-motion: reduce`: no shiver or
vibration, slack/taut is a 200ms fade, no balls, bubbles fade in over 150ms.

## 6. Brand rules the code must follow

- **Coral = you, blue = your friend.** Never swapped, never used for decoration.
- Colours only through CSS variables named like the guide's tokens (`--ground`, `--paper`, `--mist`,
  `--ink`, `--ink-soft`, `--line`, `--shadow-ink`, `--you`, `--you-tint`, `--on-you`, `--friend`,
  `--friend-soft`, `--friend-tint`, `--on-friend`, `--tin-*`, `--focus`, `--snap`), with the dark
  values under `:root[data-theme="dark"]`. `--you` and `--friend` don't change in dark mode.
- Navy text on coral, white text on blue. Never white on coral.
- Fredoka 600/700 for headlines, buttons and the status line; DM Sans 400/500/700 for everything
  read. Messages never under 15px. Sentence case everywhere.
- 2px navy outline on every card, bubble, input and button. Hard shadows only (3px on things you
  press, 5px on panes). Pressed = moves 3px down-right onto its shadow.
- Pills for anything pressed; 22px pane corners; 18px bubbles with a 4px tail corner on the
  sender's side.
- No gradients (except can metal), no blur, no emoji in the interface, no exclamation marks except "Copied!".
- Accessibility: real buttons/inputs with labels, 3px focus ring with 2px offset, 44px touch targets,
  text contrast 4.5:1, status line in an `aria-live="polite"` region.

## 7. Security rules

- Message text is put on the page with `textContent`, never `innerHTML`.
- Room ids from `crypto.randomBytes` (10 characters, lowercase letters + digits); seat keys are
  `crypto.randomUUID()`.
- Every incoming message is size-checked (max 4 KB frame) and parsed in a `try`; bad input is dropped.
- WebSocket upgrades are only accepted from our own origin.
- Caps: 1,000 rooms in memory, 500 messages per room.
- Privacy copy states facts only. No "secure", "encrypted" or "unhackable" claims beyond HTTPS.

---

## 8. Project structure

```
tincan/
├── PLAN.md            ← this file
├── README.md
├── package.json       ← one dependency: ws
├── server.js          ← serves public/, upgrades /ws, heartbeat
├── rooms.js           ← room + seat logic, no I/O (testable)
├── public/
│   ├── index.html     ← all screens; OG meta tags
│   ├── style.css      ← brand tokens, light + dark
│   ├── app.js         ← socket, screens, chat pane, composer
│   ├── stage.js       ← SVG cans + string spring
│   └── og.png         ← 1200×630 link preview card
├── scripts/
│   ├── og.html        ← the preview card's source (not served)
│   └── og.sh          ← rebuilds og.png with headless Chrome
└── tests/
    ├── rooms.test.js  ← node --test, no extra packages
    └── server.test.js ← real sockets and HTTP
```

## 9. Milestones

1. **Plan**: this file ✅
2. **Server** ✅: `rooms.js` + tests (make, join, rejoin with key, third person refused, grace
   timer, cut, caps), then `server.js` → verify: two `wscat` terminals can talk
3. **Page** ✅: screens, tokens, copy, composer → verify: two browser tabs chat end to end
4. **String stage** ✅: SVG cans, spring, all states, reduced motion → verify: every state seen in the browser
5. **Polish** ✅: dark mode, OG image, phone layout, focus and keyboard pass
6. **Ship**: deploy to Render, check the free tier's WebSocket idle behaviour, test with a friend on another network

### v1 is "done" when
- A friend on another network can open the link and talk within a few seconds
- A third browser opening the same link sees "This string's been cut."
- A refresh within 30s brings back the conversation; both leaving for 30s deletes the room
- Cut closes the room on both screens at once
- Every string state shows and has a matching text status line
- `node --test` passes and the page works at phone width and in dark mode

---

## 10. Later (not in v1)

- Sound blips behind a "Sound" toggle (off by default, specs in the guide)
- CAPS easter egg: "WHOA. Easy on the caps."
- Alternate room backgrounds (butter, lilac, peach)
- End-to-end encryption with the key after `#` in the link
- Seen ticks, images
