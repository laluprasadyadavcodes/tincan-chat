// Tincan page: one WebSocket, five screens. All user text goes in with textContent.
import { createStage } from './stage.js';

const $ = (s) => document.querySelector(s);
const setStage = createStage($('#stage'));
const SCREENS = ['landing', 'pickup', 'room', 'ended'];
const TYPING_STOP_MS = 260;

let ws = null;
let intent = null; // what to send when the socket opens: make, or join with our seat key
let ended = false; // true once the room is gone, so we stop reconnecting
let connected = false;
let everConnected = false;
let retries = 0;
let pendingName = null;
let room = { id: null, friend: null };
let typingOn = false;
let typingTimer = null;

// localStorage can throw (private mode, blocked storage); the app still works without it.
const store = {
  get: (id) => { try { return localStorage.getItem(`tincan:${id}`); } catch { return null; } },
  set: (id, key) => { try { localStorage.setItem(`tincan:${id}`, key); } catch {} },
  drop: (id) => { try { localStorage.removeItem(`tincan:${id}`); } catch {} },
};

const friendName = () => room.friend?.name || 'your friend';
const capitalize = (s) => s[0].toUpperCase() + s.slice(1);

function show(name) {
  for (const s of SCREENS) $(`#${s}`).hidden = s !== name;
  $('#cut-open').hidden = name !== 'room';
}

let toastTimer;
function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.hidden = false;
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
  setStage({ state: 'cut', friendName: room.friend?.name });
  show('ended');
}

// What the server tells us
const on = {
  room(m) {
    const wasBack = everConnected && !connected;
    connected = everConnected = true;
    retries = 0;
    room = { id: m.id, friend: m.friend };
    intent = { t: 'join', id: m.id, key: m.key };
    store.set(m.id, m.key);
    if (location.pathname !== `/r/${m.id}`) history.replaceState(null, '', `/r/${m.id}`);
    $('#link-text').textContent = `${location.host}/r/${m.id}`;
    $('#my-name').value = m.name;
    if (pendingName) {
      send({ t: 'name', name: pendingName });
      pendingName = null;
    }
    $('#messages').replaceChildren();
    for (const h of m.history) addBubble(h.from, h.text);
    setTyping(false);
    if (wasBack) toast('Back on the string.');
    show('room');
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
    addBubble(m.from, m.text);
    if (m.from === 'friend') setTyping(false);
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

function render() {
  const friend = room.friend;
  const status = $('#status'), helper = $('#helper');
  helper.textContent = '';
  if (!connected) status.textContent = 'The string went slack. Trying to reconnect…';
  else if (!friend) {
    status.textContent = 'Waiting on the other can…';
    helper.textContent = 'Share the link. The string pulls tight when your friend picks up.';
  } else if (friend.online) status.textContent = 'Connected. The string is tight.';
  else status.textContent = `${capitalize(friendName())} put the can down.`;

  $('#invite').hidden = !!friend; // the name box is for while you wait; the link chip always shows
  $('#empty').textContent = friend ? '' : `${capitalize(friendName())} hasn't picked up yet.`;
  $('#empty').hidden = !!friend;
  const canTalk = connected && !!friend;
  $('#text').disabled = $('#composer button').disabled = !canTalk;
  const here = connected && !!friend?.online;
  setStage({ state: here ? 'taut' : 'slack', friendName: friend?.name, friendHere: here });
}

function addBubble(from, text) {
  const li = document.createElement('li');
  li.className = `bubble ${from}`;
  li.textContent = text;
  const list = $('#messages');
  list.append(li);
  list.scrollTop = list.scrollHeight;
}

function setTyping(on) {
  const t = $('#typing');
  t.textContent = `${capitalize(friendName())} is talking…`;
  t.hidden = !on;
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
  pendingName = $('#pickup-name').value.trim() || null;
  start({ t: 'join', id: location.pathname.slice(3) });
};

$('#my-name').onchange = (e) => send({ t: 'name', name: e.target.value });

$('#copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(`${location.origin}/r/${room.id}`);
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
  clearTimeout(typingTimer);
  typingTimer = setTimeout(stopTyping, TYPING_STOP_MS);
};
function stopTyping() {
  clearTimeout(typingTimer);
  if (typingOn) send({ t: 'typing', on: (typingOn = false) });
}

$('#cut-open').onclick = () => {
  $('#cut-dialog').returnValue = ''; // a <dialog> remembers the last choice; Escape must never reuse "cut"
  $('#cut-dialog').showModal();
};
$('#cut-dialog').onclose = () => {
  if ($('#cut-dialog').returnValue === 'cut') send({ t: 'cut' });
};

// First load: landing, a room we hold a seat in, or a link someone sent us.
const id = location.pathname.match(/^\/r\/([a-z0-9]{10})$/)?.[1];
const key = id && store.get(id);
setStage({ state: 'slack' });
if (!id) show('landing');
else if (key) start({ t: 'join', id, key });
else show('pickup');
