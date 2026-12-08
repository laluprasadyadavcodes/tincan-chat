// The string stage: two cans facing each other and the string between them.
// Timings and the spring come from the Tincan guide (Motion and sound). The frame loop
// only runs while something moves; an idle stage is still.
const CY = 110;
const LEFT = 234, MID = 400, RIGHT = 566; // where the string is tied to each can
const SAG = { slack: 60, taut: 6 };
const CAN_X = { you: 145, friend: 655 }; // can centres, for wobbling
const PULSE_MS = 1000, VIBRATE_MS = 320, WOBBLE_MS = 250, CUT_MS = 450, SHIVER_MS = 140;

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const easeOutBack = (t) => 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2; // overshoots once, settles
const lerp = (a, b, t) => a + (b - a) * t;
// A decaying wiggle: amplitude fades to 0 over `ms`.
const decay = (elapsed, ms, amp, periodMs) =>
  elapsed < ms ? amp * (1 - elapsed / ms) * Math.sin((elapsed / periodMs) * 2 * Math.PI) : 0;

// One sideways can. `outward` is the x of the open end (towards the person),
// `inward` the closed end where the string is tied. No user text goes in here.
function can(outward, inward, labelClass) {
  const [l, r] = outward < inward ? [outward, inward] : [inward, outward];
  const mid = (l + r) / 2;
  return `
    <rect class="can-tin" x="${l}" y="${CY - 44}" width="${r - l}" height="88"/>
    <line class="can-ridge" x1="${l + 15}" y1="${CY - 44}" x2="${l + 15}" y2="${CY + 44}"/>
    <line class="can-ridge" x1="${r - 15}" y1="${CY - 44}" x2="${r - 15}" y2="${CY + 44}"/>
    <rect class="${labelClass}" x="${mid - 40}" y="${CY - 44}" width="80" height="88"/>
    <path class="can-edge" d="M${l} ${CY - 44} H${r} M${l} ${CY + 44} H${r}"/>
    <ellipse class="can-hi" cx="${outward}" cy="${CY}" rx="14" ry="44"/>
    <ellipse class="can-hole" cx="${outward}" cy="${CY}" rx="8" ry="34"/>
    <ellipse class="can-hi" cx="${inward}" cy="${CY}" rx="14" ry="44"/>
    <text class="can-text" x="${mid}" y="${CY}"></text>`;
}

export function createStage(el) {
  el.innerHTML = `
    <svg viewBox="0 0 800 220" role="img" aria-label="Two tin cans joined by a string">
      <path class="string" id="string-whole"/>
      <path class="string" id="string-left"/>
      <path class="string" id="string-right"/>
      <g id="balls"></g>
      <g class="you-can">${can(70, 220, 'can-label-you')}</g>
      <g class="friend-can">${can(730, 580, 'can-label-friend')}</g>
    </svg>`;
  const $ = (s) => el.querySelector(s);
  const whole = $('#string-whole'), cutLeft = $('#string-left'), cutRight = $('#string-right');
  const ballLayer = $('#balls');
  const cans = { you: $('.you-can'), friend: $('.friend-can') };
  $('.you-can text').textContent = 'YOU';
  const friendText = $('.friend-can text');

  let state = 'slack';
  let sag = SAG.slack, velocity = 0, sagAtCut = 0;
  let balls = []; // { from, start, el, onArrive }
  const typing = new Set(); // 'you' and/or 'friend'
  let vibrateStart = -Infinity, cutStart = -Infinity;
  const wobbleStart = { you: -Infinity, friend: -Infinity };
  let frameId = 0;

  const kick = () => { if (!frameId) frameId = requestAnimationFrame(frame); };

  function frame(now) {
    frameId = 0;
    const target = SAG[state] ?? SAG.slack;
    if (document.hidden) {
      // Hidden tabs get no frames, so jump to where the spring would settle.
      sag = target;
      velocity = 0;
    } else if (state !== 'cut') {
      // The guide's spring, stepped once per frame. Pulling tight uses damping 0.75, not the
      // guide's 0.9: 0.9 bows the string 19px above straight and swings 3 times, against the
      // guide's own "one overshoot" (decided with the owner, see PLAN.md). Going slack uses a
      // softer spring because the guide says the string "slowly sags back" (~0.9s, no bounce).
      const [pull, damping] = state === 'taut' ? [0.05, 0.75] : [0.012, 0.82];
      velocity = (velocity + (target - sag) * pull) * damping;
      sag += velocity;
    }
    const springing = Math.abs(target - sag) > 0.1 || Math.abs(velocity) > 0.05;
    const shivering = typing.size > 0 && state !== 'cut' && !reducedMotion();

    // Offsets move the curve's control point; the midpoint moves half as far.
    const shiver = shivering ? 5 * Math.sin((now / SHIVER_MS) * 2 * Math.PI) : 0;
    const vibe = decay(now - vibrateStart, VIBRATE_MS, 8, 40);
    const controlY = CY + 2 * sag + shiver + vibe;
    whole.setAttribute('d', `M${LEFT} ${CY} Q${MID} ${controlY} ${RIGHT} ${CY}`);

    balls = balls.filter((ball) => moveBall(ball, now, controlY));

    for (const who of ['you', 'friend']) {
      const angle = decay(now - wobbleStart[who], WOBBLE_MS, 8, 80);
      cans[who].setAttribute('transform', angle ? `rotate(${angle} ${CAN_X[who]} ${CY})` : '');
    }

    const cutProgress = Math.min(1, (now - cutStart) / CUT_MS);
    if (state === 'cut') drawCut(cutProgress);

    const busy = springing || shivering || balls.length > 0 || state === 'cut' && cutProgress < 1
      || now - vibrateStart < VIBRATE_MS || now - wobbleStart.you < WOBBLE_MS || now - wobbleStart.friend < WOBBLE_MS;
    if (busy) kick();
  }

  // Returns false once the ball has landed (and is removed).
  function moveBall(ball, now, controlY) {
    const t = (now - ball.start) / PULSE_MS;
    if (t >= 1) {
      ball.el.remove();
      vibrateStart = now;
      wobbleStart[ball.from === 'you' ? 'friend' : 'you'] = now;
      ball.onArrive?.();
      return false;
    }
    const eased = easeInOut(t);
    const u = ball.from === 'you' ? eased : 1 - eased; // 0 = your can, 1 = friend's can
    const x = (1 - u) ** 2 * LEFT + 2 * (1 - u) * u * MID + u ** 2 * RIGHT;
    const y = (1 - u) ** 2 * CY + 2 * (1 - u) * u * controlY + u ** 2 * CY;
    ball.el.setAttribute('transform', `translate(${x} ${y})`);
    return true;
  }

  // Both halves fall from the middle of the string and bounce once.
  function drawCut(progress) {
    const p = easeOutBack(progress);
    const endY = lerp(CY + sagAtCut, CY + 96, p);
    for (const [path, tied, endX] of [[cutLeft, LEFT, lerp(MID, 330, progress)], [cutRight, RIGHT, lerp(MID, 470, progress)]]) {
      path.setAttribute('d', `M${tied} ${CY} Q${lerp(tied, endX, 0.4)} ${lerp(CY, endY, 0.4)} ${endX} ${endY}`);
    }
  }

  function clearBalls() {
    for (const ball of balls) ball.el.remove();
    balls = [];
  }

  return {
    // state: 'slack' | 'taut' | 'cut'. friendHere: the other can is picked up right now.
    set({ state: next, friendName = '', friendHere = false }) {
      const now = performance.now();
      const reduced = reducedMotion();
      if (next === 'cut' && state !== 'cut') {
        sagAtCut = sag;
        cutStart = reduced ? -Infinity : now;
        clearBalls();
      }
      if (state === 'cut' && next !== 'cut') {
        sag = SAG.slack; // a fresh room starts slack, not from the broken string
        velocity = 0;
      }
      if (next === 'taut' && state !== 'taut' && !reduced) wobbleStart.friend = now;
      if (reduced && next !== 'cut') {
        sag = SAG[next];
        velocity = 0;
      }
      state = next;

      const isCut = state === 'cut';
      // SVG elements have no .hidden property, so use display.
      whole.style.display = isCut ? 'none' : '';
      cutLeft.style.display = cutRight.style.display = isCut ? '' : 'none';
      cans.friend.classList.toggle('away', !friendHere);
      friendText.textContent = (friendName || 'friend').toUpperCase();
      // Long names squeeze to fit the 80px label instead of spilling off it.
      friendText.removeAttribute('textLength');
      if (friendText.getComputedTextLength() > 70) {
        friendText.setAttribute('textLength', '70');
        friendText.setAttribute('lengthAdjust', 'spacingAndGlyphs');
      }
      // Draw now rather than on the next frame, which never comes in a hidden tab.
      cancelAnimationFrame(frameId);
      frame(now);
    },

    // who: 'you' | 'friend'. The string shivers while either person is typing.
    typing(who, on) {
      if (on) typing.add(who);
      else typing.delete(who);
      kick();
    },

    // Send a pulse along the string; onArrive runs when it reaches the other can.
    carry(from, onArrive) {
      // No ball when motion is reduced, the tab is hidden (no frames run) or the string is cut.
      if (reducedMotion() || document.hidden || state === 'cut') return onArrive?.();
      const ball = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      ball.innerHTML = `<circle class="halo-${from}" r="17"/><circle class="ball-${from}" r="10"/>`;
      ballLayer.append(ball);
      balls.push({ from, start: performance.now(), el: ball, onArrive });
      velocity += 2; // the string dips as the ball leaves
      kick();
    },
  };
}
