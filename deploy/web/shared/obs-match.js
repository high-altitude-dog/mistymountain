// 1.9 part 3: is a newly described guest one already seen today? Score by rarity, never by common outfits.
// mistyMatch.best(newDesc, candidates, opts) -> {ref, score, second, parts} or null. candidates: [{ref, desc}],
// today's observations at the same mountain. The phone offers 'Seen before?' only for a clear, rare match;
// nothing is merged without the staff member's tap. Pure and dependency-free so it can be unit-tested.
(function (root) {
  const PARTS = ['Helmet', 'Goggles', 'Goggle straps', 'Upper clothing', 'Gloves', 'Lower clothing', 'Boots', 'Poles', 'Skis/board'];
  // Colours most guests wear: they count for little, and a match made only of them is never offered.
  const COMMON = new Set(['Black', 'Grey', 'Navy', 'White']);
  const BRIGHT = new Set(['Red', 'Orange', 'Yellow', 'Fluoro', 'Pink', 'Purple', 'Teal', 'Green']);
  const PATTERN = new Set(['Camo', 'Stripes', 'Plaid', 'Animal', 'Tie-dye', 'Woodland camo', 'Snow camo', 'DPM', 'Realtree', 'Leopard']);
  // Parts that are big and visible from a distance weigh more than small ones.
  const SIZE = {'Upper clothing': 1.3, 'Lower clothing': 1.1, 'Helmet': 1, 'Skis/board': 0.9, 'Goggles': 0.7, 'Boots': 0.5, 'Gloves': 0.5, 'Goggle straps': 0.4, 'Poles': 0.4};
  const DEFAULTS = {threshold: 5, lead: 1.5, margin: 1};

  const val = (d, p) => (d && typeof d[p] === 'string' && d[p]) || null;
  const style = (d, p) => (d && d.pat && d.pat[p] && d.pat[p].style) || null;
  const wear = (d, p) => (d && d.wear && d.wear[p]) || null;

  // How often each part's value occurs today: rarer values say more.
  function frequencies(list) {
    const f = {}, n = list.length;
    for (const c of list) for (const p of PARTS) { const v = val(c.desc, p); if (v) { f[p] = f[p] || {}; f[p][v] = (f[p][v] || 0) + 1; } }
    return {f, n};
  }
  function partWeight(p, v, fr) {
    const count = (fr.f[p] && fr.f[p][v]) || 0;
    const rarity = Math.log2((fr.n + 4) / (count + 1));          // ~0 when everyone has it, grows as it gets rarer
    const kind = PATTERN.has(v) ? 1.6 : BRIGHT.has(v) ? 1.2 : COMMON.has(v) ? 0.25 : 1;
    return Math.max(0, rarity) * kind * (SIZE[p] || 0.5);
  }
  function score(a, b, fr) {
    if (!a || !b) return null;
    if (a.type && b.type && a.type !== b.type) return null;          // skier vs snowboarder: never the same guest
    let s = 0, contradictions = 0, distinctive = 0; const parts = [];
    const BIG = p => p === 'Upper clothing' || p === 'Lower clothing';   // a different jacket or pants: not the same guest
    for (const p of PARTS) {
      const va = val(a, p), vb = val(b, p);
      const wa = wear(a, p), wb = wear(b, p);
      if (wa && wb && wa !== wb) { if (BIG(p)) return null; contradictions++; continue; } // helmet vs toque, jacket vs hoodie
      if (!va || !vb) continue;                                         // unknown on either side says nothing
      if (va !== vb) { if (BIG(p)) return null; contradictions++; continue; }
      const sa = style(a, p), sb = style(b, p);
      if (sa && sb && sa !== sb) { if (BIG(p)) return null; contradictions++; continue; } // woodland camo vs snow camo
      const w = partWeight(p, va, fr);
      s += w; parts.push(p);
      if (!COMMON.has(va)) distinctive++;
    }
    if (contradictions >= 2) return null;
    s -= contradictions * 3;
    if (!distinctive) return null;                                      // all-black (or all common colours): never offered
    if (parts.length < 2) return null;                                  // one matching part is not enough
    return {score: s, parts};
  }
  function best(desc, candidates, opts) {
    const o = Object.assign({}, DEFAULTS, opts || {});
    const list = (candidates || []).filter(c => c && c.desc);
    if (!list.length) return null;
    const fr = frequencies(list.concat([{desc}]));
    const scored = list.map(c => { const r = score(desc, c.desc, fr); return r && {ref: c.ref, score: r.score, parts: r.parts}; }).filter(Boolean).sort((x, y) => y.score - x.score);
    if (!scored.length) return null;
    const top = scored[0], second = scored[1] ? scored[1].score : 0;
    if (top.score < o.threshold) return null;
    if (second && top.score < second * o.lead + o.margin) return null;   // two plausible guests: don't guess
    return Object.assign({second}, top);
  }
  root.mistyMatch = {best, score, frequencies, DEFAULTS, COMMON};
})(typeof window !== 'undefined' ? window : globalThis);
