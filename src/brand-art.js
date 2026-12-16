// Contours follow the two crossing bands of the original mark.
const repeat = (count, draw) => Array.from({length: count}, (_, i) => draw(i)).join('');

export const weave = `<svg class="weave" viewBox="0 0 540 300" preserveAspectRatio="none" fill="none" aria-hidden="true">
  <g stroke="currentColor" stroke-width="1.15">
    ${repeat(36, i => `<path d="M-20 ${238+i*3} C220 ${420-i*5} 290 ${-115+i*8} 565 ${46+i*4}"/>`)}
  </g>
  <g stroke="#ebca88" stroke-width=".95">
    ${repeat(17, i => `<path d="M104 320 C320 ${178-i*6} 348 ${36+i*8} 555 ${235-i*5}"/>`)}
  </g>
</svg>`;


// The same illustration is used for the public gallery and the account shortcut.
// It never renders account data or persists a card preference.
export function cardArtwork(theme) {
  return `<div class="ayn-card-visual identity-art theme-${theme}" aria-hidden="true">
    <span class="art-mark"><img src="./assets/aynqora-original-mark.png" alt="" width="50" height="45">AYNQORA</span>
    ${weave}
    <span class="art-footer"><small>AYNQORA ID</small><b>Stellar Testnet</b></span>
  </div>`;
}
