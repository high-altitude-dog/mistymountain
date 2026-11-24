// 1.21 Map loading, shared by the admin panel and the staff app.
// MapLoading.attach(map, layers, {thin}): a placeholder over the map until the first tiles paint, plus a determinate bar
// 'Loading map · N of M tiles' driven by the Leaflet tileloadstart / tileload / tileerror events of the given layers.
//   layers: an array of Leaflet grid layers NOT yet added to the map (attach adds them, in order, after listening), or a function returning a promise of that array (Retry calls it again if the first try failed).
//   After 15 s without finishing: 'Still loading (slow connection)' and Retry. A real failure (network error, 5xx) shows its reason and Retry.
//   A 404 is an empty tile (outside the pictured area), never an error. Retry calls redraw() on the layers.
//   {thin: true}: a 3 px bar along the bottom, no text (the aria attributes stay).
// MapLoading.tiles(): promise of {ver, bounds, minZoom, maxNativeZoom, attribution, url} from /api/map/tiles (cached; cleared on failure).
// MapLoading.mbLine(done, total): 'Loading map · 3.1 of 13 MB' for anything that still downloads a whole file of known size.
(function (root) {
  const cfg = {slowMs: 15000, barDelayMs: 200};
  const MB = n => n < 10 * 1048576 ? (n / 1048576).toFixed(1) : String(Math.round(n / 1048576));
  const mbLine = (done, total) => 'Loading map · ' + MB(done) + ' of ' + MB(total) + ' MB';
  let tilesP = null;
  const tiles = () => tilesP || (tilesP = fetch('/api/map/tiles', {cache: 'no-cache'}).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).catch(e => { tilesP = null; throw e; }));
  const fillUrl = (tpl, z, x, y) => tpl.replace('{z}', z).replace('{x}', x).replace('{y}', y);

  const CSS = `
.ml-ph{position:absolute;inset:0;z-index:999;pointer-events:none;display:flex;align-items:center;justify-content:center;background:#e8e6e1;font:600 15px Barlow,sans-serif;color:#0d0f12;transition:opacity .25s}
.ml-ph.ml-gone{opacity:0}
.ml-ph:not(.ml-thin){background-image:linear-gradient(100deg,transparent 30%,rgba(255,255,255,.55) 50%,transparent 70%);background-size:200% 100%;animation:ml-shim 1.4s linear infinite}
.ml-ph.ml-thin{background:rgba(232,230,225,.6)}
@keyframes ml-shim{from{background-position:200% 0}to{background-position:-200% 0}}
.ml-bar{position:absolute;left:0;right:0;bottom:0;z-index:1000;pointer-events:none;font:600 14px Barlow,sans-serif;color:#0d0f12}
.ml-box{display:flex;align-items:center;gap:10px;padding:6px 10px;background:rgba(255,255,255,.94);border-top:1.5px solid #0d0f12}
.ml-txt{flex:1;min-width:0}
.ml-retry{pointer-events:auto;font:600 14px Barlow,sans-serif;min-height:32px;padding:2px 14px;border:1.5px solid #0d0f12;border-radius:8px;background:#fff;color:#0d0f12;cursor:pointer}
.ml-track{position:relative;height:6px;background:#dcddd9;overflow:hidden}
.ml-fill{height:100%;width:0;background:#ff5f00;background-image:repeating-linear-gradient(45deg,rgba(255,255,255,.28) 0 8px,transparent 8px 16px);background-size:22.6px 22.6px;animation:ml-str 1s linear infinite;transition:width .2s}
.ml-err .ml-fill{background:#c62828;animation:none}
.ml-bar.ml-thin .ml-track{height:3px;background:rgba(13,15,18,.12)}
@keyframes ml-str{from{background-position:0 0}to{background-position:22.6px 0}}
@media (prefers-reduced-motion:reduce){.ml-ph,.ml-ph:not(.ml-thin){animation:none;transition:none;background-image:none}.ml-fill{animation:none;transition:none;background-image:none}}
`;
  function css() {
    if (document.getElementById('ml-style')) return;
    const s = document.createElement('style'); s.id = 'ml-style'; s.textContent = CSS; document.head.appendChild(s);
  }
  const el = (cls, tag) => { const e = document.createElement(tag || 'div'); e.className = cls; return e; };

  // What went wrong with a tile image, in words. null = not an error (404: no picture there).
  async function classify(e) {
    const t = e && e.tile, src = t && (t.currentSrc || t.src) || '';
    if (/^https?:/.test(src) && /\/tiles\//.test(src)) {
      try {
        const r = await fetch(src, {cache: 'force-cache'});
        if (r.status === 404) return null;
        if (r.ok) return 'The map picture could not be read';
        return 'HTTP ' + r.status;
      } catch (x) { return "The map server didn't answer"; }
    }
    const m = e && e.error && e.error.message;
    return m ? String(m).slice(0, 80) : "The map server didn't answer";
  }

  function attach(map, layers, opts) {
    opts = opts || {};
    const thin = !!opts.thin;
    css();
    const host = map.getContainer();
    const ph = el('ml-ph' + (thin ? ' ml-thin' : '')); if (!thin) { ph.textContent = 'Loading map…'; } ph.setAttribute('aria-hidden', 'true');
    const bar = el('ml-bar' + (thin ? ' ml-thin' : '')); bar.hidden = true;
    const box = el('ml-box'), txt = el('ml-txt', 'span'), btn = el('ml-retry', 'button'), track = el('ml-track'), fill = el('ml-fill');
    btn.type = 'button'; btn.textContent = 'Retry'; btn.hidden = true;
    txt.setAttribute('role', 'status'); txt.setAttribute('aria-live', 'polite');
    track.setAttribute('role', 'progressbar'); track.setAttribute('aria-label', 'Map loading');
    track.setAttribute('aria-valuemin', '0'); track.setAttribute('aria-valuemax', '0'); track.setAttribute('aria-valuenow', '0');
    track.appendChild(fill);
    if (!thin) { box.appendChild(txt); box.appendChild(btn); bar.appendChild(box); }
    bar.appendChild(track);
    host.appendChild(ph); host.appendChild(bar);

    let ls = [], total = 0, done = 0, errs = [], painted = false, slow = false, loading = false, slowT = null, barT = null, dead = false, gen = 0;
    const msg = () => errs.length ? errs[0] : slow ? 'Still loading (slow connection)' : 'Loading map · ' + done + ' of ' + total + ' tiles';
    function paint() {
      const text = msg(), problem = errs.length || slow;
      const showBar = loading || errs.length;
      bar.hidden = !showBar;
      bar.classList.toggle('ml-err', errs.length > 0);
      txt.textContent = text; btn.hidden = thin || !problem;
      track.setAttribute('aria-valuemax', String(total)); track.setAttribute('aria-valuenow', String(done)); track.setAttribute('aria-valuetext', text);
      fill.style.width = total ? Math.min(100, Math.round(done / total * 100)) + '%' : '0%';
    }
    function showPh(on) { ph.classList.toggle('ml-gone', !on); if (!on) setTimeout(() => { if (ph.classList.contains('ml-gone')) ph.style.display = 'none'; }, 300); else ph.style.display = ''; }
    function begin() {
      if (loading) return;
      loading = true; slow = false;
      clearTimeout(slowT); slowT = setTimeout(() => { slow = true; paint(); }, cfg.slowMs);
      bar.hidden = true; clearTimeout(barT); barT = setTimeout(paint, cfg.barDelayMs);   // a bar only appears if loading takes a moment
    }
    function finish() {
      loading = false; slow = false; clearTimeout(slowT); clearTimeout(barT);
      total = done = 0; paint();
    }
    const onStart = () => { total++; begin(); if (!bar.hidden) paint(); };
    const onEnd = () => { done++; if (done >= total) finish(); else if (!bar.hidden) paint(); };
    const onLoad = e => { if (!painted) { painted = true; showPh(false); } onEnd(e); };
    const onErr = e => {
      const my = gen;
      classify(e).then(reason => {
        if (my !== gen || dead) return;
        if (reason === null) { if (e.tile) e.tile.style.visibility = 'hidden'; }
        else if (!errs.includes(reason)) errs.push(reason);
        if (!painted) { painted = true; showPh(false); }
        onEnd(e);
      });
    };
    function hook(arr) {
      ls = arr.filter(Boolean);
      ls.forEach(l => { l.on('tileloadstart', onStart); l.on('tileload', onLoad); l.on('tileerror', onErr); if (!map.hasLayer(l)) l.addTo(map); });   // hooked first, then added: no start event is missed
    }
    function retry() {
      gen++; errs = []; slow = false; total = done = 0; loading = false; clearTimeout(slowT);
      paint();
      if (!ls.length && typeof layers === 'function') init(); else ls.forEach(l => l.redraw());
    }
    function init() {
      const p = typeof layers === 'function' ? Promise.resolve().then(layers) : Promise.resolve(layers);
      p.then(a => { if (!dead) hook(a); }).catch(e => { if (dead) return; errs = ["The map server didn't answer"]; paint(); });
    }
    btn.addEventListener('click', retry);
    init();
    function destroy() {
      if (dead) return; dead = true; clearTimeout(slowT); clearTimeout(barT);
      ls.forEach(l => { l.off('tileloadstart', onStart); l.off('tileload', onLoad); l.off('tileerror', onErr); });
      ph.remove(); bar.remove();
    }
    map.on('unload', destroy);
    return {retry, destroy, hook, get state() { return {total, done, errors: errs.slice(), slow, loading, painted}; }};
  }
  root.MapLoading = {attach, tiles, mbLine, fillUrl, config: cfg};
})(window);
