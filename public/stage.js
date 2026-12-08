// The string stage: two cans facing each other and the string between them.
// Milestone 3 draws it still; milestone 4 animates the same drawing.
const CY = 110;
const SAG = { slack: 60, taut: 6 };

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
      <path class="string" id="string-left" d="M234 ${CY} Q300 ${CY + 40} 330 ${CY + 96}"/>
      <path class="string" id="string-right" d="M566 ${CY} Q500 ${CY + 40} 470 ${CY + 96}"/>
      <g class="you-can">${can(70, 220, 'can-label-you')}</g>
      <g class="friend-can">${can(730, 580, 'can-label-friend')}</g>
    </svg>`;
  const $ = (s) => el.querySelector(s);
  const whole = $('#string-whole'), left = $('#string-left'), right = $('#string-right');
  const friendCan = $('.friend-can');
  $('.you-can text').textContent = 'YOU';
  const friendText = $('.friend-can text');

  // state: 'slack' | 'taut' | 'cut'. friendHere: is the other can picked up right now.
  return function set({ state, friendName = '', friendHere = false }) {
    const cut = state === 'cut';
    // SVG elements have no .hidden property, so use display.
    whole.style.display = cut ? 'none' : '';
    left.style.display = right.style.display = cut ? '' : 'none';
    if (!cut) whole.setAttribute('d', `M234 ${CY} Q400 ${CY + 2 * SAG[state]} 566 ${CY}`);
    friendCan.classList.toggle('away', !friendHere);
    friendText.textContent = (friendName || 'friend').toUpperCase();
    // Long names squeeze to fit the 80px label instead of spilling off it.
    friendText.removeAttribute('textLength');
    if (friendText.getComputedTextLength() > 70) {
      friendText.setAttribute('textLength', '70');
      friendText.setAttribute('lengthAdjust', 'spacingAndGlyphs');
    }
  };
}
