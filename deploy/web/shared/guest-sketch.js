// Misty guest sketch v3, shared by the staff app and the admin panel (1.4, 1.5, 1.9).
// v3 (Canvas, 21 Nov): refinable pattern families (Camo, Stripes, Plaid, Animal, Tie-dye).
// Code (1.9 part 1): every stored value is checked against the lists below before it reaches SVG or text, since
// descriptions are saved as the phone sent them. Unknown wear, styles, colours, sex or age are ignored.
// v2 (Canvas, 21 Nov): longer goggle straps, thicker poles, glove-shaped gloves; what each part is (wear);
// pattern fills (camo etc.); extra colours; sex and an age range in the text. Old descriptions still render.
const COLS = [['Black','#111111'],['White','#f4f4f4'],['Grey','#8a8f98'],['Silver','#c9ccd1'],['Red','#d62d2d'],['Orange','#f07c1b'],['Yellow','#f5c400'],['Fluoro','#c6f000'],['Green','#2e9b4f'],['Teal','#14968f'],['Blue','#2d6fd6'],['Navy','#1d2b55'],['Purple','#7a3fc2'],['Pink','#e66aa8'],['Brown','#7a4e2d'],['Beige','#d6c29c']];
const COLHEX = Object.fromEntries(COLS);
const PARTS = ['Helmet','Goggles','Goggle straps','Upper clothing','Gloves','Lower clothing','Boots','Poles','Skis/board'];
// What each part is. The first option is the default. 'None' hides the part (and its colour).
const WEAR = {
  'Helmet': ['Helmet','Toque','None'],
  'Goggles': ['Goggles','Sunglasses','None'],
  'Upper clothing': ['Jacket','Hoodie','T-shirt'],
  'Gloves': ['Gloves','None'],
  'Lower clothing': ['Pants','Shorts'],
  'Poles': ['Poles','None']
};
const AGE_BANDS = [['Child','under 13'],['Teen','13–17'],['Young adult','18–29'],['Adult','30–59'],['Senior','60+']];
const SEXES = ['Male','Female','Not recordable'];
const wearOf = (d, p) => { const v = d && d.wear && d.wear[p]; return WEAR[p] ? (WEAR[p].includes(v) ? v : WEAR[p][0]) : null; };
// A stored wear value only if it is one of the listed options.
const wearSet = (d, p) => { const v = d && d.wear && d.wear[p]; return WEAR[p] && WEAR[p].includes(v) ? v : null; };
const AGE_NAMES = AGE_BANDS.map(a => a[0]);
// 'Adult' or 'Adult–Senior' (adjacent bands); anything else is dropped.
const ageOf = d => { const a = d && d.age; if (typeof a !== 'string') return ''; if (AGE_NAMES.includes(a)) return a; const m = a.split('–'); return m.length === 2 && AGE_NAMES.includes(m[0]) && AGE_NAMES.indexOf(m[1]) === AGE_NAMES.indexOf(m[0]) + 1 ? a : ''; };
const TYPES = ['Skier', 'Snowboarder'];
// Parts that apply to this guest: snowboarders have no poles; goggle straps only with goggles.
const partsFor = d => PARTS.filter(p => !(p === 'Poles' && d && d.type === 'Snowboarder'));
const shownParts = d => partsFor(d).filter(p => wearOf(d, p) !== 'None' && !(p === 'Goggle straps' && wearOf(d, 'Goggles') !== 'Goggles'));
function partName(p, type, d) {
  if (p === 'Skis/board') return type === 'Snowboarder' ? 'snowboard' : type === 'Skier' ? 'skis' : 'skis/board';
  if (p === 'Boots') return type === 'Snowboarder' ? 'snowboard boots' : type === 'Skier' ? 'ski boots' : 'boots';
  const w = wearSet(d, p);
  if (w && w !== 'None' && w !== WEAR[p][0]) return w.toLowerCase();
  if (p === 'Upper clothing' && w === 'Jacket') return 'jacket';
  if (p === 'Lower clothing' && w === 'Pants') return 'pants';
  return p.toLowerCase();
}
// 'red helmet, woodland camo jacket, no gloves' (colours and what is missing).
const guestColours = d => {
  const out = [];
  partsFor(d).forEach(p => {
    if (wearOf(d, p) === 'None') { if (wearSet(d, p) === 'None') out.push('no ' + (p === 'Goggles' ? 'goggles' : p.toLowerCase())); return; }
    if (p === 'Goggle straps' && wearOf(d, 'Goggles') !== 'Goggles') return;
    if (d[p] && (COLHEX[d[p]] || patOf(d, p))) { const o = patOf(d, p); out.push((o ? patText(o, d.pat && d.pat[p]) : d[p].toLowerCase()) + ' ' + partName(p, d.type, d)); }
    else if (wearSet(d, p) && wearSet(d, p) !== WEAR[p][0]) out.push(partName(p, d.type, d));
  });
  return out.join(', ');
};
// 'Skier, male, Adult–Senior; red helmet, orange poles'.
const guestText = d => [[TYPES.includes(d.type) ? d.type : '', SEXES.includes(d.sex) && d.sex !== 'Not recordable' ? d.sex.toLowerCase() : '', ageOf(d)].filter(Boolean).join(', '), guestColours(d)].filter(Boolean).join('; ');
let sketchN = 0;

// Pattern families (v3). A part's value is a family name; d.pat[part] refines it:
// {style, cols: [colour names], dir: 'Horizontal'|'Vertical'|'Diagonal', width: 'Thin'|'Wide'}. Everything is optional.
const PATTERNS = ['Camo','Stripes','Plaid','Animal','Tie-dye'];
const PAT_STYLES = {
  'Camo': ['Woodland','Snow','Desert','Urban','Digital','DPM','Realtree'],
  'Animal': ['Leopard','Zebra','Tiger','Cow','Snake'],
  'Stripes': [], 'Plaid': [], 'Tie-dye': []
};
// Colour slots each family offers in the refiner, and their default colours (hex) per style.
const PAT_SLOTS = { 'Camo': ['Base','Patches','Patches 2'], 'Stripes': ['Stripe 1','Stripe 2'], 'Plaid': ['Base','Lines'], 'Animal': ['Base','Marks'], 'Tie-dye': ['Outer','Middle','Centre'] };
const PAT_DEFAULTS = {
  'Woodland': ['#5d6b3a','#2f3a1f','#8a7a4a'], 'Snow': ['#f4f4f4','#a9aeb6','#6f747c'], 'Desert': ['#d6c29c','#a8875a','#7a5c3a'],
  'Urban': ['#8a8f98','#3f4349','#c9ccd1'], 'Digital': ['#6b7a4a','#3f4a2a','#a39a6a'], 'DPM': ['#8f8a5a','#4c5a2a','#6b4a2a'], 'Realtree': ['#7a6248','#3f4f2a','#c9b79a'],
  'Leopard': ['#d9a441','#2a1a0a'], 'Zebra': ['#f4f4f4','#111111'], 'Tiger': ['#f07c1b','#111111'], 'Cow': ['#f4f4f4','#111111'], 'Snake': ['#a39a6a','#3f4a2a'],
  'Stripes': ['#1d2b55','#f4f4f4'], 'Plaid': ['#d62d2d','#111111'], 'Tie-dye': ['#e66aa8','#f5c400','#2d6fd6']
};
// v2 names still load.
const PAT_LEGACY = { 'Woodland camo': ['Camo','Woodland'], 'Snow camo': ['Camo','Snow'], 'DPM': ['Camo','DPM'], 'Realtree': ['Camo','Realtree'], 'Leopard': ['Animal','Leopard'] };
// Keep only known values in a pattern refinement: a listed style, colour names, direction and width.
function cleanPat(c, fam) {
  const o = {};
  if (c && PAT_STYLES[fam] && PAT_STYLES[fam].includes(c.style)) o.style = c.style;
  if (c && Array.isArray(c.cols)) o.cols = c.cols.slice(0, 3).map(n => COLHEX[n] ? n : null);
  if (c && ['Horizontal', 'Vertical', 'Diagonal'].includes(c.dir)) o.dir = c.dir;
  if (c && ['Thin', 'Wide'].includes(c.width)) o.width = c.width;
  return o;
}
function patOf(d, p) {
  const v = d && d[p]; if (!v) return null;
  let fam = v, style;
  if (PAT_LEGACY[v]) [fam, style] = PAT_LEGACY[v];
  if (!PATTERNS.includes(fam)) return null;
  const o = cleanPat((d.pat && d.pat[p]) || {}, fam);
  o.fam = fam; o.style = o.style || style || (PAT_STYLES[fam][0] || fam);
  const def = PAT_DEFAULTS[o.style] || PAT_DEFAULTS[fam];
  o.hex = def.map((h, i) => (o.cols && o.cols[i] && COLHEX[o.cols[i]]) || h);
  o.dir = o.dir || 'Horizontal'; o.width = o.width || 'Wide';
  return o;
}
function patternDef(id, o) {
  if (typeof o === 'string') o = patOf({x: o}, 'x');
  if (!o) return '';
  const [a, b, c] = o.hex, T = (w, h, body, tr) => `<pattern id="${id}" width="${w}" height="${h}" patternUnits="userSpaceOnUse"${tr ? ` patternTransform="${tr}"` : ''}>${body}</pattern>`;
  const k = '#1d1f15';
  if (o.fam === 'Camo') switch (o.style) {
    case 'Digital': return T(12, 12, `<rect width="12" height="12" fill="${a}"/><path d="M0 0h4v2h2v2H2v2H0zM6 6h4v2h2v4H8V8H6z" fill="${b}"/><path d="M8 0h4v2h-2v2H8zM2 8h2v4H0v-2h2z" fill="${c}"/><path d="M4 4h2v2H4zM10 4h2v2h-2z" fill="${k}"/>`);
    case 'DPM': return T(14, 14, `<rect width="14" height="14" fill="${a}"/><path d="M1 1h5l1 3-3 2-3-1z" fill="${b}"/><path d="M8 6h5v4l-3 1-2-2z" fill="${c}"/><path d="M2 9h3l1 4H1zM9 0h3v3H9z" fill="${k}"/>`);
    case 'Realtree': return T(16, 16, `<rect width="16" height="16" fill="${a}"/><path d="M3 0v16M11 0v16" stroke="#4a3a2a" stroke-width="2.5"/><path d="M5 4q3-3 6 0-3 3-6 0zM9 11q3-3 6 0-3 3-6 0zM0 8q3-2 4 1-3 2-4-1z" fill="${b}"/><path d="M12 2l2 2-2 1z" fill="${c}"/>`);
    default: return T(16, 16, `<rect width="16" height="16" fill="${a}"/><path d="M0 3q4-3 7 0t6 2v4q-4 2-7 0T0 8z" fill="${b}"/><path d="M9 10q3-2 6 0v5q-3 1-5-1z" fill="${c}"/><path d="M1 11q2-1 4 1t1 4H0z" fill="${o.style === 'Snow' ? '#cfd3d8' : k}"/>`);
  }
  if (o.fam === 'Stripes') {
    const w = o.width === 'Thin' ? 6 : 12, tr = o.dir === 'Vertical' ? 'rotate(90)' : o.dir === 'Diagonal' ? 'rotate(45)' : '';
    return T(w, w, `<rect width="${w}" height="${w}" fill="${b}"/><rect width="${w}" height="${w / 2}" fill="${a}"/>`, tr);
  }
  if (o.fam === 'Plaid') return T(12, 12, `<rect width="12" height="12" fill="${a}"/><rect width="12" height="4" y="4" fill="${b}" fill-opacity=".55"/><rect width="4" height="12" x="4" fill="${b}" fill-opacity=".55"/><path d="M0 10.5h12M10.5 0v12" stroke="#f4f4f4" stroke-opacity=".7" stroke-width="1"/>`);
  if (o.fam === 'Tie-dye') return T(16, 16, `<rect width="16" height="16" fill="${a}"/><circle cx="8" cy="8" r="6" fill="${b}"/><circle cx="8" cy="8" r="3.2" fill="${c}"/><circle cx="8" cy="8" r="1.2" fill="${a}"/>`);
  if (o.fam === 'Animal') switch (o.style) {
    case 'Zebra': return T(14, 14, `<rect width="14" height="14" fill="${a}"/><path d="M0 2q4 2 7 0t7 0v2q-4 2-7 0T0 4zM0 9q4 2 7 0t7 0v2.5q-4 2-7 0T0 11.5z" fill="${b}"/>`);
    case 'Tiger': return T(14, 14, `<rect width="14" height="14" fill="${a}"/><path d="M0 3l6 1-6 2zM14 8l-7 1 7 2zM5 12l4-1 1 3H5z" fill="${b}"/>`);
    case 'Cow': return T(18, 18, `<rect width="18" height="18" fill="${a}"/><path d="M2 2q5-2 7 2t-3 6q-5 0-4-8zM11 10q5-2 6 2t-3 5q-4 0-3-7z" fill="${b}"/>`);
    case 'Snake': return T(8, 8, `<rect width="8" height="8" fill="${a}"/><path d="M0 4q2-4 4 0t4 0M-4 8q2-4 4 0t4 0q2-4 4 0" fill="none" stroke="${b}" stroke-width="1.2"/>`);
    default: return T(14, 14, `<rect width="14" height="14" fill="${a}"/><path d="M2 2q3-1 3 2t-3 2q-2-1 0-4zM9 7q3-1 3 2t-3 2q-2-1 0-4z" fill="none" stroke="${b}" stroke-width="1.6"/><circle cx="3.5" cy="4" r="1" fill="#7a4e2d"/><circle cx="10.5" cy="9" r="1" fill="#7a4e2d"/>`);
  }
  return '';
}
// 'navy and white thin vertical stripes', 'snow camo', 'pink and black leopard'.
function patText(o, custom) {
  custom = custom ? cleanPat(custom, o.fam) : null;
  const cn = custom && custom.cols ? custom.cols.filter(Boolean).map(s => s.toLowerCase()) : [];
  const cols = cn.length ? (cn.length > 2 ? cn.slice(0, -1).join(', ') + ' and ' + cn[cn.length - 1] : cn.join(' and ')) + ' ' : '';
  if (o.fam === 'Stripes') return cols + [custom && custom.width, custom && custom.dir].filter(Boolean).join(' ').toLowerCase() + (custom && (custom.width || custom.dir) ? ' ' : '') + 'stripes';
  if (o.fam === 'Camo') return cols + o.style.toLowerCase() + ' camo';
  if (o.fam === 'Animal') return cols + o.style.toLowerCase() + ' print';
  return cols + o.fam.toLowerCase();
}
function sketch(d) {
  d = d || {};
  const n = ++sketchN, id = 'unset' + n, st = 'stroke="#1d2025" stroke-width="2" stroke-linejoin="round"';
  let defs = `<pattern id="${id}" width="5" height="5" patternUnits="userSpaceOnUse"><rect width="5" height="5" fill="#fff"/><circle cx="2.5" cy="2.5" r=".75" fill="#111"/></pattern>`;
  const pats = {};
  const f = p => { const c = d[p]; if (!c) return `url(#${id})`; if (COLHEX[c]) return COLHEX[c];
    const o = patOf(d, p); if (o) { const key = p; if (!pats[key]) { pats[key] = 'pt' + n + '-' + Object.keys(pats).length; defs += patternDef(pats[key], o); } return `url(#${pats[key]})`; }
    return `url(#${id})`; };
  const w = p => wearOf(d, p), SKIN = '#efe3d8';
  const board = d.type === 'Snowboarder';
  const boot = (x, y, flip, ski) => `<g transform="translate(${x} ${y}) scale(${flip ? -1 : 1} 1)">` + (ski
    ? `<path d="M2 -38H20L22 -22L32 -15Q35 -13.5 35 -10V-4H0V-10Z"/><rect x="21" y="-35" width="6" height="3.5" rx="1"/><rect x="22" y="-28" width="6" height="3.5" rx="1"/><rect x="27" y="-20" width="5" height="3.5" rx="1"/>`
    : `<path d="M2 -28H18L20 -15Q30 -13 32 -7V-4H0V-9Z"/><path d="M19 -24l-5 3M20 -19l-5 3" fill="none"/>`)
    + `<rect x="-1" y="-4.5" width="${ski ? 37 : 34}" height="5" rx="1.5" fill="#1d2025"/></g>`;
  // A glove: cuff, palm, thumb and a finger line, about 20 x 22 at scale 1. Centred on the hand.
  const glove = (x, y, flip, rot) => `<g transform="translate(${x} ${y}) rotate(${rot || 0}) scale(${flip ? -1 : 1} 1)"><path d="M-7 -12h13l1 6q6-3 7 1 1 3-6 7l-1 9q-1 4-5 4h-5q-5 0-5-5z"/><path d="M-8 -16h15v5H-8z"/><path d="M-6 3h9" fill="none"/></g>`;
  // Head: oversized so headwear and goggles read at a glance.
  const strapsShown = w('Goggles') === 'Goggles';
  let head = `<ellipse cx="60" cy="35" rx="18" ry="21" fill="${SKIN}" ${st}/>`;
  if (strapsShown) head += `<g fill="${f('Goggle straps')}" ${st}><title>Goggle straps</title><path d="M18 36h21v11H18z"/><path d="M81 36h21v11H81z"/><path d="M18 36q-4 5.5 0 11z"/><path d="M102 36q4 5.5 0 11z"/></g>`;
  if (w('Helmet') === 'Helmet') head += `<path d="M41 29a19 19 0 0 1 38 0v1H41z" fill="${f('Helmet')}" ${st}><title>Helmet</title></path>`;
  else if (w('Helmet') === 'Toque') head += `<g fill="${f('Helmet')}" ${st}><title>Toque</title><path d="M42 27q0-20 18-20t18 20z"/><path d="M40 25h40v8H40z"/><circle cx="60" cy="6" r="5.5"/></g>`;
  else head += `<path d="M43 24q2-12 17-13t17 13q-6-6-17-6t-17 6z" fill="#6b4a2a" ${st}><title>No helmet</title></path>`;
  if (w('Goggles') === 'Goggles') head += `<g><title>Goggles</title>
      <path d="M45 34h30a8 8 0 0 1 8 8v4a8 8 0 0 1-8 8h-9l-3-5h-6l-3 5h-9a8 8 0 0 1-8-8v-4a8 8 0 0 1 8-8z" fill="${f('Goggles')}" ${st}/>
      <path d="M48 38h24a4 4 0 0 1 4 4v3a4 4 0 0 1-4 4h-6l-3-4h-6l-3 4h-6a4 4 0 0 1-4-4v-3a4 4 0 0 1 4-4z" fill="#1d2025" fill-opacity=".28"/>
      <path d="M50 40l8 0-5 6h-4z" fill="#fff" fill-opacity=".75"/></g>`;
  else if (w('Goggles') === 'Sunglasses') head += `<g fill="${f('Goggles')}" ${st}><title>Sunglasses</title><rect x="45" y="37" width="13" height="9" rx="4"/><rect x="62" y="37" width="13" height="9" rx="4"/><path d="M58 40h4M45 40l-3-1M75 40l3-1" fill="none"/></g>`;
  else head += `<g fill="#1d2025"><title>No goggles</title><circle cx="53" cy="41" r="2"/><circle cx="67" cy="41" r="2"/></g>`;
  const upW = w('Upper clothing'), loW = w('Lower clothing');
  const hood = upW === 'Hoodie' ? `<path d="M36 64q4-14 24-14t24 14l-6 2q-4-8-18-8t-18 8z" fill="${f('Upper clothing')}" ${st}><title>Hood</title></path>` : '';
  const pocket = upW === 'Hoodie' ? `<path d="M47 92h26l3 12H44z" fill="none" ${st}/>` : '';
  const gl = w('Gloves') !== 'None';
  if (!board) {
    // Arms: skin first, then sleeves (short for a T-shirt).
    const armL = 'M42 59l-8 3-10 40 9 3 9-28z', armR = 'M78 59l8 3 10 40-9 3-9-28z';
    const sleeves = upW === 'T-shirt' ? `<path d="M42 59l-8 3-4 16 9 3 3-9z"/><path d="M78 59l8 3 4 16-9 3-3-9z"/>` : `<path d="${armL}"/><path d="${armR}"/>`;
    const legs = loW === 'Shorts'
      ? `<g fill="${SKIN}" ${st}><path d="M40 130h17l1 44H45z"/><path d="M63 130h17l-5 44H62z"/></g><g fill="${f('Lower clothing')}" ${st}><title>Shorts</title><path d="M37 110h23l-1 26H38z"/><path d="M60 110h23l-1 26H61z"/></g>`
      : `<g fill="${f('Lower clothing')}" ${st}><title>Pants</title><path d="M37 110h23l-2 64H45z"/><path d="M60 110h23l-8 64H62z"/></g>`;
    const poles = w('Poles') === 'None' ? '' : `<g fill="${f('Poles')}" ${st}><title>Poles</title>
      <path d="M24.5 104l7 .8-10.4 108-7-.8z"/><path d="M88.5 104.8l7-.8 10.4 108-7 .8z"/>
      <circle cx="17.5" cy="202" r="6.5"/><circle cx="102.5" cy="202" r="6.5"/></g>`;
    const body = `${poles}
    <g fill="${f('Skis/board')}" ${st}><title>Skis</title>
      <rect x="44" y="176" width="10" height="84" rx="5" transform="rotate(-18 49 194)"/>
      <rect x="66" y="176" width="10" height="84" rx="5" transform="rotate(-18 71 194)"/></g>
    ${hood}
    <g fill="${SKIN}" ${st}><path d="${armL}"/><path d="${armR}"/></g>
    <g fill="${f('Upper clothing')}" ${st}><title>${upW}</title><path d="M42 58h36l6 54H36z"/>${sleeves}</g>${pocket}
    ${legs}
    <g fill="${f('Boots')}" ${st}><title>Ski boots</title>${boot(59, 197, true, true)}${boot(61, 197, false, true)}</g>
    ${gl ? `<g fill="${f('Gloves')}" ${st}><title>Gloves</title>${glove(28, 106, false, 8)}${glove(92, 106, true, -8)}</g>` : `<g fill="${SKIN}" ${st}><circle cx="28" cy="105" r="5"/><circle cx="92" cy="105" r="5"/></g>`}
    ${head}`;
    return `<svg viewBox="0 0 120 262" role="img" aria-label="Sketch of a skier"><defs>${defs}</defs>${body}</svg>`;
  }
  const armL = 'M42 59l-6 2-24 22 6 7 24-16z', armR = 'M78 59l6 2 24 22-6 7-24-16z';
  const sleeves = upW === 'T-shirt' ? `<path d="M42 59l-6 2-10 9 6 7 10-7z"/><path d="M78 59l6 2 10 9-6 7-10-7z"/>` : `<path d="${armL}"/><path d="${armR}"/>`;
  const legs = loW === 'Shorts'
    ? `<g fill="${SKIN}" ${st}><path d="M46 136l-8 42H26l6-36z"/><path d="M75 136l7 42h12l-6-36z"/></g><g fill="${f('Lower clothing')}" ${st}><title>Shorts</title><path d="M37 110h23l-10 30H34z"/><path d="M60 110h23l4 30H72z"/></g>`
    : `<g fill="${f('Lower clothing')}" ${st}><title>Pants</title><path d="M37 110h23l-14 34 -8 34H26l6-36z"/><path d="M60 110h23l5 32 6 36H82l-8-34z"/></g>`;
  const body = `${hood}
    <g fill="${SKIN}" ${st}><path d="${armL}"/><path d="${armR}"/></g>
    <g fill="${f('Upper clothing')}" ${st}><title>${upW}</title><path d="M42 58h36l6 54H36z"/>${sleeves}</g>${pocket}
    ${legs}
    <g fill="${f('Boots')}" ${st}><title>Snowboard boots</title>${boot(44, 189, true, false)}${boot(76, 189, false, false)}</g>
    ${gl ? `<g fill="${f('Gloves')}" ${st}><title>Gloves</title>${glove(13, 88, false, 50)}${glove(107, 88, true, -50)}</g>` : `<g fill="${SKIN}" ${st}><circle cx="14" cy="88" r="5"/><circle cx="106" cy="88" r="5"/></g>`}
    <rect x="6" y="188" width="108" height="14" rx="7" fill="${f('Skis/board')}" ${st}><title>Snowboard</title></rect>
    ${head}`;
  return `<svg viewBox="0 0 120 224" role="img" aria-label="Sketch of a snowboarder"><defs>${defs}</defs>${body}</svg>`;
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

// A part pictogram filled with the chosen colour or pattern, or the dot pattern when none is chosen.
function partIconFor(part, d) {
  const n = ++sketchN, c = d && d[part];
  let fill, defs = '';
  if (c && COLHEX[c]) fill = COLHEX[c];
  else if (c && patOf(d, part)) { fill = `url(#pi${n})`; defs = `<defs>${patternDef('pi' + n, patOf(d, part))}</defs>`; }
  else { fill = `url(#pdot${n})`; defs = `<defs><pattern id="pdot${n}" width="5" height="5" patternUnits="userSpaceOnUse"><rect width="5" height="5" fill="#fff"/><circle cx="2.5" cy="2.5" r=".75" fill="#111"/></pattern></defs>`; }
  return partIcon(part, fill, d && d.type, defs);
}
// A swatch for a colour or pattern name, as an inline SVG (for the Quick describe grid).
// name: a colour or a pattern family; opt: a d.pat entry (style, cols, dir, width) to preview a refined pattern.
function swatch(name, size, opt) {
  const s = size || 44, id = 'sw' + (++sketchN);
  const o = COLHEX[name] ? null : patOf({x: name, pat: {x: opt || {}}}, 'x');
  const fill = COLHEX[name] || `url(#${id})`;
  return `<svg viewBox="0 0 44 44" width="${s}" height="${s}" aria-hidden="true">${o ? `<defs>${patternDef(id, o)}</defs>` : ''}<circle cx="22" cy="22" r="20" fill="${fill}" stroke="#d9dbde" stroke-width="2"/></svg>`;
}
// A fixed-size thumbnail box; the viewBox keeps its aspect ratio inside it, so ski tips are never cropped.
function guestThumb(d, w, h) {
  const label = (TYPES.includes(d.type) ? d.type : 'Guest') + ': ' + (guestColours(d) || 'no colours chosen');
  const attr = label.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  return sketch(d).replace(/^<svg viewBox="([^"]+)" role="img" aria-label="[^"]*">/, (m, vb) => `<svg viewBox="${vb}" width="${w}" height="${h}" role="img" aria-label="${attr}">`);
}
