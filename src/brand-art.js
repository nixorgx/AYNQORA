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

export const cover = `<div class="cover" aria-hidden="true">
  <svg class="orbit" viewBox="0 0 600 480" fill="none">
    <g transform="rotate(-22 300 240)" stroke="#a5ccc8">
      ${repeat(7, i => `<ellipse cx="300" cy="240" rx="${30+i*31}" ry="216"/>`)}
      ${repeat(5, i => `<ellipse cx="300" cy="240" rx="216" ry="${35+i*41}"/>`)}
      <ellipse cx="300" cy="240" rx="305" ry="135" stroke="#087e76" stroke-width="1.6"/>
      <circle cx="492" cy="135" r="8" fill="#028279" stroke="white" stroke-width="3"/>
      <circle cx="95" cy="340" r="8" fill="#d6ad5e" stroke="white" stroke-width="3"/>
    </g>
  </svg>
  <div class="identity-art">
    ${weave}
    <span><img src="./assets/aynqora-original-mark.png" alt="" width="50" height="45">AYNQORA</span>
    <small>AYNQORA ID</small>
    <b>Stellar Testnet</b>
  </div>
</div>`;
