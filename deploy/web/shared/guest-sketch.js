// Misty guest sketch, shared by the staff app and the admin panel (1.4, 1.5).
// sketch() and partIcon() come from Canvas's misty-sketch2.js (sha256 0ff85fd5…) and misty-part-icons.js (sha256 fad1157b…).
const COLS = [['Black','#111111'],['White','#f4f4f4'],['Grey','#8a8f98'],['Red','#d62d2d'],['Orange','#f07c1b'],['Yellow','#f5c400'],['Green','#2e9b4f'],['Blue','#2d6fd6'],['Navy','#1d2b55'],['Purple','#7a3fc2'],['Pink','#e66aa8'],['Brown','#7a4e2d']];
const COLHEX = Object.fromEntries(COLS);
const PARTS = ['Helmet','Goggles','Goggle straps','Upper clothing','Gloves','Lower clothing','Boots','Poles','Skis/board'];
// Parts that apply to this guest (snowboarders have no poles).
const partsFor = d => PARTS.filter(p => !(p === 'Poles' && d && d.type === 'Snowboarder'));
// The name of a part in running text and labels.
function partName(p, type) {
  if (p === 'Skis/board') return type === 'Snowboarder' ? 'snowboard' : type === 'Skier' ? 'skis' : 'skis/board';
  if (p === 'Boots') return type === 'Snowboarder' ? 'snowboard boots' : type === 'Skier' ? 'ski boots' : 'boots';
  return p.toLowerCase();
}
// 'red helmet, blue goggle straps, orange poles' (colours only).
const guestColours = d => partsFor(d).filter(p => d[p]).map(p => d[p].toLowerCase() + ' ' + partName(p, d.type)).join(', ');
// 'Skier, 13-17; red helmet, orange poles' (type, age, colours).
const guestText = d => [[d.type, d.age].filter(Boolean).join(', '), guestColours(d)].filter(Boolean).join('; ');
let sketchN = 0;

function sketch(d) {
  const id = 'unset' + (++sketchN);
  const f = p => d[p] ? COLHEX[d[p]] : `url(#${id})`, st = 'stroke="#1d2025" stroke-width="2" stroke-linejoin="round"';
  const defs = `<defs><pattern id="${id}" width="5" height="5" patternUnits="userSpaceOnUse"><rect width="5" height="5" fill="#fff"/><circle cx="2.5" cy="2.5" r=".75" fill="#111"/></pattern></defs>`;
  const board = d.type === 'Snowboarder';
  // Boots in side profile (toe pointing outwards) so they read as boots at a glance.
  const boot = (x, y, flip, ski) => `<g transform="translate(${x} ${y}) scale(${flip ? -1 : 1} 1)">` + (ski
    ? `<path d="M2 -38H20L22 -22L32 -15Q35 -13.5 35 -10V-4H0V-10Z"/><rect x="21" y="-35" width="6" height="3.5" rx="1"/><rect x="22" y="-28" width="6" height="3.5" rx="1"/><rect x="27" y="-20" width="5" height="3.5" rx="1"/>`
    : `<path d="M2 -28H18L20 -15Q30 -13 32 -7V-4H0V-9Z"/><path d="M19 -24l-5 3M20 -19l-5 3" fill="none"/>`)
    + `<rect x="-1" y="-4.5" width="${ski ? 37 : 34}" height="5" rx="1.5" fill="#1d2025"/></g>`;
  // Oversized head so the helmet and goggles read clearly at a glance.
  const head = `<ellipse cx="60" cy="35" rx="18" ry="21" fill="#efe3d8" ${st}/>
    <g fill="${f('Goggle straps')}" ${st}><title>Goggle straps</title><rect x="28" y="38" width="10" height="9" rx="1.5"/><rect x="82" y="38" width="10" height="9" rx="1.5"/></g>
    <path d="M41 29a19 19 0 0 1 38 0v1H41z" fill="${f('Helmet')}" ${st}><title>Helmet</title></path>
    <g><title>Goggles</title>
      <path d="M45 34h30a8 8 0 0 1 8 8v4a8 8 0 0 1-8 8h-9l-3-5h-6l-3 5h-9a8 8 0 0 1-8-8v-4a8 8 0 0 1 8-8z" fill="${f('Goggles')}" ${st}/>
      <path d="M48 38h24a4 4 0 0 1 4 4v3a4 4 0 0 1-4 4h-6l-3-4h-6l-3 4h-6a4 4 0 0 1-4-4v-3a4 4 0 0 1 4-4z" fill="#1d2025" fill-opacity=".28"/>
      <path d="M50 40l8 0-5 6h-4z" fill="#fff" fill-opacity=".75"/></g>`;
  if (!board) return `<svg viewBox="0 0 120 262" role="img" aria-label="Sketch of a skier">${defs}
    <g fill="${f('Poles')}" ${st}><title>Poles</title>
      <path d="M26.2 104l3.6.4-10.2 108-3.6-.4z"/><path d="M90.2 104.4l3.6-.4 10.2 108-3.6.4z"/>
      <circle cx="17.5" cy="202" r="4" fill="none"/><circle cx="102.5" cy="202" r="4" fill="none"/></g>
    <g fill="${f('Skis/board')}" ${st}><title>Skis</title>
      <rect x="44" y="176" width="10" height="84" rx="5" transform="rotate(-18 49 194)"/>
      <rect x="66" y="176" width="10" height="84" rx="5" transform="rotate(-18 71 194)"/></g>
    <g fill="${f('Upper clothing')}" ${st}><title>Upper clothing</title>
      <path d="M42 58h36l6 54H36z"/><path d="M42 59l-8 3-10 40 9 3 9-28z"/><path d="M78 59l8 3 10 40-9 3-9-28z"/></g>
    <g fill="${f('Lower clothing')}" ${st}><title>Lower clothing</title>
      <path d="M37 110h23l-2 64H45z"/><path d="M60 110h23l-8 64H62z"/></g>
    <g fill="${f('Boots')}" ${st}><title>Ski boots</title>${boot(59, 197, true, true)}${boot(61, 197, false, true)}</g>
    <g fill="${f('Gloves')}" ${st}><title>Gloves</title><circle cx="28" cy="105" r="6.5"/><circle cx="92" cy="105" r="6.5"/></g>
    ${head}</svg>`;
  return `<svg viewBox="0 0 120 224" role="img" aria-label="Sketch of a snowboarder">${defs}
    <g fill="${f('Upper clothing')}" ${st}><title>Upper clothing</title>
      <path d="M42 58h36l6 54H36z"/><path d="M42 59l-6 2-24 22 6 7 24-16z"/><path d="M78 59l6 2 24 22-6 7-24-16z"/></g>
    <g fill="${f('Lower clothing')}" ${st}><title>Lower clothing</title>
      <path d="M37 110h23l-14 34 -8 34H26l6-36z"/><path d="M60 110h23l5 32 6 36H82l-8-34z"/></g>
    <g fill="${f('Boots')}" ${st}><title>Snowboard boots</title>${boot(44, 189, true, false)}${boot(76, 189, false, false)}</g>
    <g fill="${f('Gloves')}" ${st}><title>Gloves</title><circle cx="14" cy="88" r="6.5"/><circle cx="106" cy="88" r="6.5"/></g>
    <rect x="6" y="188" width="108" height="14" rx="7" fill="${f('Skis/board')}" ${st}><title>Snowboard</title></rect>
    ${head}</svg>`;
}

function partIcon(part, fill, type, defs) {
  const st = 'stroke="#1d2025" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"';
  const F = `fill="${fill}" ${st}`;
  const P = {
    'Helmet': `<path d="M6 26a14 14 0 0 1 28 0v3H6z" ${F}/><path d="M10 29h20" ${st} fill="none"/><path d="M20 12v6" ${st} fill="none"/>`,
    'Goggles': `<path d="M9 13h22a6 6 0 0 1 6 6v3a6 6 0 0 1-6 6h-7l-2-4h-4l-2 4H9a6 6 0 0 1-6-6v-3a6 6 0 0 1 6-6z" ${F}/><path d="M12 17h6l-4 6h-3z" fill="#fff" fill-opacity=".75"/>`,
    'Goggle straps': `<path d="M14 13h12a6 6 0 0 1 6 6v3a6 6 0 0 1-6 6h-12a6 6 0 0 1-6-6v-3a6 6 0 0 1 6-6z" fill="#e6e6e3" stroke="#a3a8b0" stroke-width="2"/><rect x="1" y="16" width="8" height="9" rx="1" ${F}/><rect x="31" y="16" width="8" height="9" rx="1" ${F}/>`,
    'Upper clothing': `<path d="M14 6h12l9 6-4 9-4-2v15H13V19l-4 2-4-9z" ${F}/><path d="M20 7v27" ${st} fill="none"/>`,
    'Gloves': `<path d="M12 36V20l-4-6 3-2 4 4V8a2.5 2.5 0 0 1 5 0V6a2.5 2.5 0 0 1 5 0v3a2.5 2.5 0 0 1 5 0v15l-3 12z" ${F}/><path d="M11 30h18" ${st} fill="none"/>`,
    'Lower clothing': `<path d="M10 5h20l3 31h-9l-4-20-4 20H7z" ${F}/><path d="M10 10h20" ${st} fill="none"/>`,
    'Boots': `<path d="M10 4h16l1 15 4 8v7H6v-7l3-8z" ${F}/><rect x="27" y="9" width="6" height="4" rx="1" ${F}/><rect x="28" y="17" width="6" height="4" rx="1" ${F}/><path d="M5 36h28" ${st} stroke-width="4" fill="none"/>`,
    'Poles': `<rect x="10" y="4" width="4" height="30" rx="2" ${F} transform="rotate(-10 12 20)"/><rect x="26" y="4" width="4" height="30" rx="2" ${F} transform="rotate(10 28 20)"/><circle cx="15" cy="34" r="3" fill="none" ${st}/><circle cx="25" cy="34" r="3" fill="none" ${st}/>`,
    'Skis': `<g transform="rotate(-18 20 20)"><rect x="10" y="0" width="7" height="40" rx="3.5" ${F}/><rect x="23" y="0" width="7" height="40" rx="3.5" ${F}/></g>`,
    'Snowboard boots': `<path d="M9 10h15l1 11q9 2 11 8v3H6v-6z" ${F}/><path d="M24 14l-5 3M25 19l-5 3" ${st} fill="none"/><path d="M5 35h32" ${st} stroke-width="4" fill="none"/>`,
    'Snowboard': `<rect x="12" y="2" width="16" height="36" rx="8" ${F}/><path d="M14 12h12M14 28h12" ${st} fill="none"/>`
  };
  const key = part === 'Skis/board' ? (type === 'Snowboarder' ? 'Snowboard' : 'Skis') : part === 'Boots' && type === 'Snowboarder' ? 'Snowboard boots' : part;
  return `<svg class="picon" viewBox="0 0 40 40" width="40" height="40" aria-hidden="true">${defs || ''}${P[key] || ''}</svg>`;
}

// A part pictogram filled with the chosen colour, or the dot pattern when none is chosen.
function partIconFor(part, d) {
  const id = 'pdot' + (++sketchN), c = d && d[part];
  const defs = c ? '' : `<defs><pattern id="${id}" width="5" height="5" patternUnits="userSpaceOnUse"><rect width="5" height="5" fill="#fff"/><circle cx="2.5" cy="2.5" r=".75" fill="#111"/></pattern></defs>`;
  return partIcon(part, c ? COLHEX[c] : `url(#${id})`, d && d.type, defs);
}
// A fixed-size thumbnail box; the viewBox keeps its aspect ratio inside it, so ski tips are never cropped.
function guestThumb(d, w, h) {
  const label = (d.type || 'Guest') + ': ' + (guestColours(d) || 'no colours chosen');
  return sketch(d).replace(/^<svg viewBox="([^"]+)" role="img" aria-label="[^"]*">/, (m, vb) => `<svg viewBox="${vb}" width="${w}" height="${h}" role="img" aria-label="${label.replace(/"/g, '&quot;')}">`);
}
