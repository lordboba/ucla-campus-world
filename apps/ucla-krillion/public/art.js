// Nine-row arcade lettering, with a shared extrusion behind both words.
const glyphs = {
  U: ['110011','110011','110011','110011','110011','110011','110011','111111','011110'],
  C: ['0111110','1111111','1100011','1100000','1100000','1100000','1100011','1111111','0111110'],
  L: ['110000','110000','110000','110000','110000','110000','110000','111111','111111'],
  A: ['0011100','0111110','1110111','1100011','1100011','1111111','1111111','1100011','1100011'],
  K: ['1100011','1100111','1101110','1111100','1111000','1111100','1101110','1100111','1100011'],
  R: ['1111110','1111111','1100011','1100011','1111110','1111100','1101110','1100111','1100011'],
  I: ['1111','1111','0110','0110','0110','0110','0110','1111','1111'],
  O: ['0111110','1111111','1100011','1100011','1100011','1100011','1100011','1111111','0111110'],
  N: ['1100011','1110011','1110011','1111011','1111111','1101111','1100111','1100111','1100011']
}

function word(text, y, width) {
  let x = (64 - width) / 2
  let path = ''
  for (const char of text) {
    glyphs[char].forEach((row, i) => {
      for (const run of row.matchAll(/1+/g)) {
        path += 'M' + (x + run.index) + ' ' + (y + i) + 'h' + run[0].length + 'v1h-' + run[0].length + 'Z'
      }
    })
    x += glyphs[char][0].length + 1
  }
  return path
}

export const logo = `<h1 aria-label="UCLA Krillion">
  <svg viewBox="0 0 64 24" aria-hidden="true">
    <defs>
      <linearGradient id="gold" x2="0" y2="1">
        <stop stop-color="#fff4a7"/><stop offset=".14" stop-color="#ffde47"/>
        <stop offset=".56" stop-color="#ffcf24"/><stop offset=".56" stop-color="#ffb21a"/><stop offset="1" stop-color="#ff9c0b"/>
      </linearGradient>
      <linearGradient id="pearl" x2="0" y2="1">
        <stop stop-color="#fffdeb"/><stop offset=".65" stop-color="#fffdf5"/>
        <stop offset=".66" stop-color="#d5eeff"/><stop offset="1" stop-color="#a0d5ff"/>
      </linearGradient>
      <path id="top" d="${word('UCLA',1.5,29)}"/>
      <path id="bottom" d="${word('KRILLION',12,55)}"/>
      <g id="letters"><use href="#top"/><use href="#bottom"/></g>
      <path id="glint" d="M0 -2v1.5h-1v1h1V2h1V.5h1v-1H1V-2Z"/>
    </defs>
    <path fill="#10254d" d="M26 3h4v6h-4ZM42 3h4v5h-4ZM45 14h5v6h-5Z"/>
    <g stroke="#10254d" stroke-width="2.4" fill="#10254d">
      <use href="#letters" y="1.6"/><use href="#letters"/>
    </g>
    <use href="#letters" fill="#1b62b3" y=".9"/>
    <use href="#top" fill="url(#gold)" stroke="url(#gold)" stroke-width=".08"/>
    <use href="#bottom" fill="url(#pearl)" stroke="url(#pearl)" stroke-width=".08"/>
    <g class="twinkle" fill="#ffe356"><use href="#glint" x="11" y="6"/><use href="#glint" x="52" y="6"/></g>
    <g fill="#fff"><use href="#glint" transform="translate(6 3) scale(.55)"/><use href="#glint" transform="translate(57 3) scale(.55)"/></g>
  </svg>
</h1>`

const paths = {
  help: 'M6 8V6h2V4h8v2h2v4h-2v2h-4v2M12 18v2',
  stats: 'M4 20v-7h3v7zm7 0V4h3v16zm7 0V9h3v11z',
  mute: 'M2 9h4l5-5v16l-5-5H2zM16 9l6 6m0-6-6 6',
  sound: 'M2 9h4l5-5v16l-5-5H2zM15 9q3 3 0 6M18 5q7 7 0 14',
  time: 'M9 2h6m-3 0v3m7 2 2-2M12 9v5l3 1M4 13a8 8 0 1 0 16 0a8 8 0 1 0-16 0',
  cards: 'M8 5h13v16H8zM4 16H2V2h13M11 10h7m-7 5h5',
  shuffle: 'M2 6h4c5 0 7 12 12 12h3m-4-4 4 4-4 4M2 18h4q2 0 4-3m4-6q2-3 4-3h3m-4-4 4 4-4 4',
  play: 'M5 3v18l15-9z',
  close: 'M5 5l14 14M19 5 5 19',
  next: 'M2 12h18m-8-8 8 8-8 8',
  share: 'M12 16V2m-6 6 6-6 6 6M4 13v8h16v-8',
  home: 'M2 12 12 3l10 9M5 10v11h5v-6h4v6h5V10'
}
export function icon(name) {
  if (name === 'fire') return `<svg aria-hidden="true" viewBox="0 0 16 16">
    <path fill="#f85c21" stroke="#592f36" d="M7 1h2v2h2v4h1V5h1v2h1v5h-1v2h-2v1H5v-1H3v-2H2V8h1V6h2v3h1V5h1Z"/>
    <path fill="#ffd83b" d="M8 7h1v3h2v4H6v-1H5v-2h2v-1h1Z"/></svg>`
  return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="${['play','stats'].includes(name) ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`
}
