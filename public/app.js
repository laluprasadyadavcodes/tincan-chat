// Tincan page: one WebSocket, five screens (landing, pickup, waiting, chat, ended). All user text goes in with textContent.
import { createStage } from './stage.js';

const $ = (s) => document.querySelector(s);
const stage = createStage($('#stage'));
const SCREENS = ['landing', 'pickup', 'waiting', 'chat', 'ended'];
const TYPING_STOP_MS = 260;

let ws = null;
let intent = null; // what to send when the socket opens: make, or join with our seat key
let ended = false; // true once the room is gone, so we stop reconnecting
let connected = false;
let everConnected = false;
let retries = 0;
let room = { id: null, friend: null };
let typingOn = false;
let typingTimer = null;
let copied = false; // stops the Copy link wiggle once used
let lastPopAt = 0;

// localStorage can throw (private mode, blocked storage); the app still works without it.
const store = {
  get: (id) => { try { return localStorage.getItem(`tincan:${id}`); } catch { return null; } },
  set: (id, key) => { try { localStorage.setItem(`tincan:${id}`, key); } catch {} },
  drop: (id) => { try { localStorage.removeItem(`tincan:${id}`); } catch {} },
};

const friendName = () => room.friend?.name || 'your friend';
const capitalize = (s) => s[0].toUpperCase() + s.slice(1);

let screen = null;
function show(name) {
  if (name === screen) return;
  // Blur first, while it's still visible, so a half-typed name still fires its change event.
  document.activeElement?.blur();
  screen = name;
  for (const s of SCREENS) $(`#${s}`).hidden = s !== name;
  const inRoom = name === 'waiting' || name === 'chat';
  $('#cut-open').hidden = !inRoom;
  // The chat screen keeps the cans as a thin band and fills the window with the chat.
  $('#stage').classList.toggle('thin', name === 'chat');
  document.body.classList.toggle('chatting', name === 'chat');
  if (name === 'chat' && !$('#text').disabled) $('#text').focus();
}

// Restart a CSS animation on an element that may already have it.
function replay(el, cls) {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

function setText(el, text) {
  if (el.textContent === text) return;
  el.textContent = text;
  replay(el, 'fade');
}

let toastTimer;
function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.hidden = false;
  replay(t, 'pop');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 3000);
}

function send(msg) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

function connect() {
  const sock = (ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`));
  sock.onopen = () => send(intent);
  sock.onmessage = (e) => {
    let m;
    try { m = JSON.parse(e.data); } catch { return; }
    if (Object.hasOwn(on, m?.t)) on[m.t](m);
  };
  sock.onclose = () => {
    if (ended || sock !== ws) return; // an old socket closing late must not reconnect
    const wasConnected = connected;
    connected = false;
    if (!everConnected) return endWith("Can't reach the string.", 'Check your connection and try again.');
    if (wasConnected) render();
    // 1s, 2s, 4s, then every 5s until the grace period is long gone.
    setTimeout(connect, Math.min(1000 * 2 ** retries++, 5000));
  };
}

function start(nextIntent) {
  ended = false;
  intent = nextIntent;
  connect();
}

function endWith(title, helper, button = true) {
  ended = true;
  connected = false;
  ws?.close();
  $('#ended-title').textContent = title;
  $('#ended-helper').textContent = helper;
  $('#again').hidden = !button;
  stage.set({ state: 'cut', friendName: room.friend?.name });
  show('ended');
}

// What the server tells us
const on = {
  room(m) {
    const wasBack = everConnected && !connected;
    if (m.id !== room.id) copied = false;
    connected = everConnected = true;
    retries = 0;
    room = { id: m.id, friend: m.friend };
    intent = { t: 'join', id: m.id, key: m.key };
    store.set(m.id, m.key);
    if (location.pathname !== `/r/${m.id}`) history.replaceState(null, '', `/r/${m.id}`);
    $('#link-text').textContent = `${location.host}/r/${m.id}`;
    $('#my-name').value = m.name;
    $('#messages').replaceChildren();
    for (const h of m.history) addBubble(h.from, h.text, h.at, false); // no popping a whole history at once
    setTyping(false);
    if (wasBack) toast('Back on the string.');
    render();
  },
  friend(m) {
    const before = room.friend;
    room.friend = { name: m.name, online: m.online };
    if (m.online && !before?.online) toast(`${capitalize(friendName())} picked up.`);
    if (!m.online) setTyping(false);
    render();
  },
  say(m) {
    // Your bubble shows now; theirs pops in when the ball lands on your can.
    if (m.from === 'you') {
      addBubble('you', m.text, m.at);
      stage.carry('you');
    } else {
      setTyping(false);
      stage.carry('friend', () => addBubble('friend', m.text, m.at));
    }
  },
  typing(m) { setTyping(m.on); },
  oops(m) { toast(m.msg); },
  cut() {
    store.drop(room.id);
    endWith("This string's been cut.", 'Rooms close when everyone leaves, and nothing is kept. Make a new one in a second.');
  },
  replaced() {
    endWith('This room is open in another tab.', 'Carry on talking there.', false);
  },
};

// Waiting until a friend has picked up; from then on the chat, even while they're away
// (their seat is kept and the link no longer works for anyone else).
function render() {
  const friend = room.friend;
  const slack = 'The string went slack. Trying to reconnect…';
  $('#text').disabled = $('#composer button').disabled = !(connected && friend);
  show(friend ? 'chat' : 'waiting');
  if (!friend) {
    setText($('#status'), connected ? 'Waiting on the other can…' : slack);
    setText($('#helper'), connected ? 'Share the link. The string pulls tight when your friend picks up.' : '');
    $('#copy').classList.toggle('wiggle', connected && !copied);
  } else {
    const name = capitalize(friendName());
    $('#friend-title').textContent = name;
    let status = 'Connected. The string is tight.';
    if (!connected) status = slack;
    else if (!friend.online) status = `${name} put the can down.`;
    setText($('#chat-status'), status);
  }
  const here = connected && !!friend?.online;
  stage.set({ state: here ? 'taut' : 'slack', friendName: friend?.name, friendHere: here });
}

// Bubbles are placed by server time, so a message that lands late still sits where it was sent.
function addBubble(from, text, at, animate = true) {
  const li = document.createElement('li');
  li.className = `bubble ${from}`;
  li.dataset.at = at;
  li.textContent = text;
  if (animate) {
    // One thing bounces at a time: stagger pops 60ms apart.
    const now = performance.now();
    const delay = Math.max(0, lastPopAt + 60 - now);
    lastPopAt = now + delay;
    li.style.animationDelay = `${delay}ms`;
    li.classList.add('pop');
  }
  const list = $('#messages');
  const later = [...list.children].find((b) => Number(b.dataset.at) > at);
  list.insertBefore(li, later ?? null);
  list.scrollTop = list.scrollHeight;
}

function setTyping(on) {
  const t = $('#typing');
  t.textContent = `${capitalize(friendName())} is talking…`;
  t.hidden = !on;
  stage.typing('friend', on);
}

// What the person does
$('#make').onclick = () => start({ t: 'make' });
$('#again').onclick = () => {
  room = { id: null, friend: null };
  everConnected = false;
  start({ t: 'make' });
};

$('#pickup-form').onsubmit = (e) => {
  e.preventDefault();
  start({ t: 'join', id: location.pathname.slice(3), name: $('#pickup-name').value });
};

$('#my-name').onchange = (e) => send({ t: 'name', name: e.target.value });

$('#copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(`${location.origin}/r/${room.id}`);
    copied = true;
    $('#copy').classList.remove('wiggle');
    $('#copy').textContent = 'Copied!';
    setTimeout(() => ($('#copy').textContent = 'Copy link'), 1500);
  } catch {
    toast('Copy didn\'t work. Select the link and copy it.');
  }
};

$('#composer').onsubmit = (e) => {
  e.preventDefault();
  const input = $('#text');
  if (!input.value.trim()) return;
  send({ t: 'say', text: input.value });
  input.value = '';
  stopTyping();
};

$('#text').oninput = () => {
  if (!typingOn) send({ t: 'typing', on: (typingOn = true) });
  stage.typing('you', true);
  clearTimeout(typingTimer);
  typingTimer = setTimeout(stopTyping, TYPING_STOP_MS);
};
function stopTyping() {
  clearTimeout(typingTimer);
  stage.typing('you', false);
  if (typingOn) send({ t: 'typing', on: (typingOn = false) });
}

$('#cut-open').onclick = () => {
  $('#cut-dialog').returnValue = ''; // a <dialog> remembers the last choice; Escape must never reuse "cut"
  $('#cut-dialog').showModal();
};
$('#cut-dialog').onclose = () => {
  if ($('#cut-dialog').returnValue === 'cut') send({ t: 'cut' });
};

// The full hint is cut off at phone width, so phones get the short one.
const narrow = matchMedia('(max-width: 600px)');
const setHint = () => ($('#text').placeholder = narrow.matches ? 'Talk into the can' : 'Talk into the can, press Enter');
narrow.onchange = setHint;
setHint();

// Light / dark switch. The choice is saved in this browser; index.html applies it on load.
const root = document.documentElement;
function labelTheme() {
  $('#theme').setAttribute('aria-label', root.dataset.theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
}
$('#theme').onclick = () => {
  root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
  store.set('theme', root.dataset.theme);
  labelTheme();
};
labelTheme();

// First load: landing, a room we hold a seat in, or a link someone sent us.
const id = location.pathname.match(/^\/r\/([a-z0-9]{10})$/)?.[1];
const key = id && store.get(id);
stage.set({ state: 'slack' });
if (!id) show('landing');
else if (key) start({ t: 'join', id, key });
else show('pickup');
