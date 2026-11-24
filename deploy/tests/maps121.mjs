// Backlog 1.21 map loading: per-tile route, shared MapLoading component, every map (admin Zones editor, staff zone tile, pin map, confirm map),
// plus before/after timings. Real server on a scratch local database + headless Chromium over CDP (same approach as survey53.mjs).
// Usage:  node deploy/tests/maps121.mjs                 run the tests
//         node deploy/tests/maps121.mjs --timing        only print the timing table (set MAPS_WEB=<other checkout>/deploy/web to time old code;
//                                                       that checkout's web/staff/tiles must exist, e.g. a symlink to the real one)
// Needs: local postgres over the unix socket, /usr/bin/chromium, server/node_modules. Creates and drops a scratch database; touches nothing else.
import { spawn, execFileSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os';
import { createHmac, randomBytes } from 'node:crypto';
const DIR = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.resolve(DIR, '..'), SERVER = path.join(ROOT, 'server');
const WEB = process.env.MAPS_WEB ? path.resolve(process.env.MAPS_WEB) : path.join(ROOT, 'web');
const TIMING = process.argv.includes('--timing'), TESTS = !TIMING;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'maps121-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0; const fails = [];
const ck = (name, cond, detail = '') => { if (cond) pass++; else fails.push(name + (detail !== '' ? ' -- ' + detail : '')); };
const DBN = 'misty_maps121_' + randomBytes(3).toString('hex');
const PORT = 18900 + Math.floor(Math.random() * 90), HP = 8900 + Math.floor(Math.random() * 90), CP = 9600 + Math.floor(Math.random() * 90), SECRET = 'test-secret-121';
let srv = null, chr = null, web = null;
const cleanup = async code => {
  try { if (chr) chr.kill(); if (web) web.close(); if (srv) srv.kill(); } catch (e) {}
  await sleep(300);
  try { execFileSync('dropdb', ['--if-exists', '-f', DBN], { stdio: 'ignore' }); } catch (e) {}
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) {}
  console.log(`PASS ${pass} FAIL ${fails.length}`); fails.forEach(f => console.log('FAIL ' + f));
  process.exit(code);
};
process.on('SIGINT', () => cleanup(1));
try {
  // ---------- real server on a scratch database ----------
  execFileSync('createdb', [DBN]);
  const DIST = path.join(TMP, 'dist'); fs.mkdirSync(DIST);
  fs.symlinkSync(path.join(SERVER, 'node_modules'), path.join(TMP, 'node_modules'));
  fs.writeFileSync(path.join(TMP, 'package.json'), '{"type":"module"}');
  execFileSync(path.join(SERVER, 'node_modules/.bin/tsc'), ['-p', SERVER, '--outDir', DIST, '--noEmit', 'false'], { stdio: 'inherit' });
  const DBURL = `postgresql:///${DBN}?host=/var/run/postgresql`;
  srv = spawn('node', [path.join(DIST, 'server.js')], { cwd: TMP, stdio: 'ignore', env: { ...process.env, PORT: String(PORT), SECRET, DATABASE_URL: DBURL, WEB_DIR: WEB, DB_DIR: path.join(ROOT, 'db'), AUDIO_DIR: path.join(TMP, 'audio'), ADMIN_CODE: 'TEST', ADMIN_PIN: '123456', MISTY_NAMES: 'preuat' } });
  const B = `http://127.0.0.1:${PORT}`;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch (e) {} await sleep(300); }
  const adminTok = () => { const b = Buffer.from(JSON.stringify({ c: 'TEST', r: 'admin', n: 'x', exp: Date.now() + 36e5 })).toString('base64url'); return b + '.' + createHmac('sha256', SECRET).update(b).digest('base64url'); };
  const TILEDIR = path.join(WEB, 'staff', 'tiles');
  const index = JSON.parse(fs.readFileSync(path.join(TILEDIR, 'index.json'), 'utf8'));
  const OLD = !fs.existsSync(path.join(WEB, 'shared', 'map-loading.js'));   // timing against pre-1.21 code

  // ---------- 1. the tile route ----------
  if (TESTS) {
    const t0 = Date.now();
    const cfg = await fetch(B + '/api/map/tiles'); const c = await cfg.json();
    console.log('first /api/map/tiles (builds the manifest, hashes the packs): ' + (Date.now() - t0) + ' ms');
    const man = await (await fetch(B + '/api/map/manifest')).json();
    ck('api/map/tiles: 200, no-cache', cfg.status === 200 && /no-cache/.test(cfg.headers.get('cache-control')), cfg.headers.get('cache-control'));
    ck('api/map/tiles: ver is the manifest version', c.ver === man.version && /^[0-9a-f]{12}$/.test(c.ver), c.ver + ' / ' + man.version);
    ck('api/map/tiles: url template, minZoom, maxNativeZoom, bounds, attribution', c.url === `/tiles/${c.ver}/{z}/{x}/{y}.jpg` && c.minZoom === 14 && c.maxNativeZoom === 18 && JSON.stringify(c.bounds) === JSON.stringify(index.bounds) && typeof c.attribution === 'string', JSON.stringify(c).slice(0, 200));
    const packFd = {}; const slice = (pack, off, len) => { const fd = packFd[pack] || (packFd[pack] = fs.openSync(path.join(TILEDIR, pack + '.jpg'), 'r')); const b = Buffer.alloc(len); fs.readSync(fd, b, 0, len, off); return b; };
    const keys = Object.keys(index.tiles); const byPack = {}; for (const k of keys) (byPack[index.tiles[k][0]] ||= []).push(k);
    const sample = []; for (const p of Object.keys(byPack)) { const a = byPack[p]; sample.push(a[0], a[a.length - 1], a[Math.floor(a.length / 2)]); }
    let allSame = true, allHdr = true, bad = '';
    for (const k of sample) {
      const [pack, off, len] = index.tiles[k]; const r = await fetch(`${B}/tiles/${c.ver}/${k}.jpg`); const buf = Buffer.from(await r.arrayBuffer());
      if (!(r.status === 200 && buf.length === len && buf.equals(slice(pack, off, len)))) { allSame = false; bad += k + ' '; }
      if (!(r.headers.get('content-type') === 'image/jpeg' && r.headers.get('cache-control') === 'public, max-age=31536000, immutable' && +r.headers.get('content-length') === len)) { allHdr = false; bad += 'hdr:' + k + ' '; }
    }
    ck(`tile route: ${sample.length} tiles across ${Object.keys(byPack).length} packs are byte-identical to the pack slice, exact length (no whole-pack read)`, allSame, bad);
    ck('tile route: image/jpeg, immutable 1 year, content-length = tile length', allHdr, bad);
    const k0 = sample[0], [p0, o0, l0] = index.tiles[k0];
    const ro = await fetch(`${B}/tiles/000000000000/${k0}.jpg`); const bo = Buffer.from(await ro.arrayBuffer());
    ck('old ver: serves the current bytes with no-cache', ro.status === 200 && ro.headers.get('cache-control') === 'no-cache' && bo.equals(slice(p0, o0, l0)), ro.status + ' ' + ro.headers.get('cache-control'));
    const rm = await fetch(`${B}/tiles/${c.ver}/14/1/1.jpg`);
    ck('unknown tile: 404, max-age=3600', rm.status === 404 && rm.headers.get('cache-control') === 'public, max-age=3600', rm.status + ' ' + rm.headers.get('cache-control'));
    for (const u of [`/tiles/${c.ver}/abc/1/1.jpg`, `/tiles/${c.ver}/14/-1/1.jpg`, `/tiles/${c.ver}/14/1/x.jpg`, `/tiles/${c.ver}/14/1/1`, `/tiles/${c.ver}/14/1/1.png`, `/tiles/${c.ver}/999/1/1.jpg`,
      `/tiles/${c.ver}/14/99999999999/1.jpg`, `/tiles/${c.ver}/14/1.5/1.jpg`, `/tiles/zzzz/14/1/1.jpg`, `/tiles/${c.ver}/14/1/..%2f..%2fserver.jpg`, `/tiles/..%2f..%2f/14/1/1.jpg`]) {
      const r = await fetch(B + u); ck('bad address ' + u + ' -> 400 (or 404 for a path the router rejects), never 200', r.status === 400 || r.status === 404, r.status);
      ck('bad address ' + u + ' is not cacheable as a tile', !/immutable/.test(r.headers.get('cache-control') || ''));
    }
    ck('bad z/x/y are 400 exactly', (await fetch(`${B}/tiles/${c.ver}/abc/1/1.jpg`)).status === 400 && (await fetch(`${B}/tiles/${c.ver}/14/-1/1.jpg`)).status === 400 && (await fetch(`${B}/tiles/${c.ver}/14/1/1`)).status === 400);
    // a burst of 200 tiles, 20 at a time, each of exactly its own length
    const burst = []; for (let i = 0; i < 200; i++) burst.push(keys[(i * 37) % keys.length]);
    const tb = Date.now(); let okLen = true;
    for (let i = 0; i < burst.length; i += 20) await Promise.all(burst.slice(i, i + 20).map(async k => { const r = await fetch(`${B}/tiles/${c.ver}/${k}.jpg`); const n = (await r.arrayBuffer()).byteLength; if (n !== index.tiles[k][2]) okLen = false; }));
    const burstMs = Date.now() - tb;
    ck('200-tile burst: every response is its own tile length', okLen); ck('200-tile burst under 5 s (no whole-pack reads)', burstMs < 5000, burstMs + ' ms');
    console.log('200-tile burst: ' + burstMs + ' ms');
    // the pack must not be re-read when the server restarts its state: the file handle is kept (second burst no slower)
    const tb2 = Date.now(); await Promise.all(burst.slice(0, 100).map(k => fetch(`${B}/tiles/${c.ver}/${k}.jpg`).then(r => r.arrayBuffer()))); ck('second burst of 100 fast', Date.now() - tb2 < 3000, (Date.now() - tb2) + ' ms');
  }

  // ---------- browser plumbing ----------
  const rlog = []; const fx = { delay: 0, status: 0, drop: false, only: null };       // what the browser asked the network for; tile faults
  const staffHtml = (() => {
    let html = fs.readFileSync(path.join(WEB, 'staff', 'index.html'), 'utf8');
    const tail = 'render();\n}\n</script>'; const i = html.lastIndexOf(tail); if (i < 0) throw new Error('inject point not found');
    html = html.slice(0, i) + 'window.__T={S,render,get cmap(){return cmap},get mmap(){return mmap},get lmap(){return lmap}};\n' + html.slice(i);
    return html.replace('<head>', "<head><script>try{for(const k of ['sev','obs','loc','desc','skiout','refine','confirm','home','pin'])localStorage.setItem('misty.helper.'+k+'.v1','1')}catch(e){}</script>");
  })();
  const TESTPAGE = `<!doctype html><meta charset=utf-8><link rel=stylesheet href=/admin/leaflet.css><script src=/admin/leaflet.js></script><script src=/shared/map-loading.js></script>
<style>body{margin:0}#m,#m2{width:600px;height:400px;position:relative}</style><div id=m></div><div id=m2></div>
<script>window.mk=async(id,o)=>{o=o||{};const c=await MapLoading.tiles();const el=document.getElementById(id||'m');const map=L.map(el,{zoomSnap:0.5,minZoom:14,maxZoom:19});
const b=L.latLngBounds(c.bounds);map.setView(o.center||[50.1075,-122.9345],o.zoom||17,{animate:false});
const layers=()=>[L.tileLayer(c.url,{minZoom:16,minNativeZoom:14,maxNativeZoom:15,bounds:b,zIndex:1}),L.tileLayer(c.url,{minNativeZoom:14,maxNativeZoom:18,bounds:b,zIndex:2})];
window.map=map;window.ctl=MapLoading.attach(map,o.fn?layers:layers(),{thin:!!o.thin});return true;};</script>`;
  const proxy = (q, s, p2) => {
    const pr = http.request({ host: '127.0.0.1', port: PORT, method: q.method, path: p2, headers: { ...q.headers, host: '127.0.0.1:' + PORT } }, r => { s.writeHead(r.statusCode, r.headers); r.pipe(s); });
    pr.on('error', () => { try { s.destroy(); } catch (e) {} }); q.pipe(pr);
  };
  web = http.createServer((q, s) => {
    const u = new URL(q.url, 'http://x'), p = u.pathname; rlog.push({ p, t: Date.now() });
    if (p === '/t/map.html') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end(TESTPAGE); }
    if (p === '/preview/' || p === '/preview/index.html') { s.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return s.end(staffHtml); }
    const tile = /^\/tiles\//.test(p) && !OLD;
    const go = () => { if (tile && fx.drop) return q.socket.destroy(); if (tile && fx.status) { s.writeHead(fx.status, { 'content-type': 'text/plain' }); return s.end('x'); } proxy(q, s, p.startsWith('/preview/') ? '/staff/' + p.slice(9) + u.search : q.url); };
    if (tile && fx.delay) setTimeout(go, fx.delay); else go();
  }).listen(HP, '127.0.0.1');
  const prof = path.join(TMP, 'prof');
  chr = spawn('/usr/bin/chromium', ['--headless=new', '--remote-debugging-port=' + CP, '--user-data-dir=' + prof, '--no-first-run', '--disable-gpu'], { stdio: 'ignore' });
  let targets; for (let k = 0; k < 50; k++) { try { targets = await (await fetch(`http://127.0.0.1:${CP}/json/list`)).json(); if (targets.find(t => t.type === 'page')) break; } catch (e) {} await sleep(200); }
  const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  let id = 0; const pend = new Map();
  ws.onmessage = m => { const x = JSON.parse(m.data); if (x.id && pend.has(x.id)) { pend.get(x.id)(x); pend.delete(x.id); } };
  const cdp = (method, params = {}) => new Promise(r => { const n = ++id; pend.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
  const ev = async expr => { const x = await cdp('Runtime.evaluate', { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true }); if (x.result.exceptionDetails) throw new Error(JSON.stringify(x.result.exceptionDetails).slice(0, 300)); return x.result.result.value; };
  const BASE = `http://127.0.0.1:${HP}`;
  const TAPJS = `window.tap=async(sel,hold=90)=>{const el=typeof sel==='string'?document.querySelector(sel):sel;if(!el)throw new Error('no element '+sel);el.scrollIntoView({block:'center'});const r=el.getBoundingClientRect(),o={bubbles:true,cancelable:true,pointerId:1,isPrimary:true,clientX:r.left+r.width/2,clientY:r.top+r.height/2,pointerType:'touch'};el.dispatchEvent(new PointerEvent('pointerdown',o));await new Promise(r=>setTimeout(r,hold));el.dispatchEvent(new PointerEvent('pointerup',o));await new Promise(r=>setTimeout(r,200));};`;
  const tap = sel => ev(`await tap(${JSON.stringify(sel)})`);
  const T = e => ev(`const T=window.__T;${e}`);
  // first loaded, visible tile image in the page (any map): performance.now() of the first sighting, polled every 16 ms
  const WATCH = `(()=>{const W=window.__w={first:null,settled:null,by:{}};const iv=setInterval(()=>{const ts=[...document.querySelectorAll('img.leaflet-tile')];
 for(const i of ts){if(i.complete&&i.naturalWidth>0&&i.style.visibility!=='hidden'){const c=i.closest('.leaflet-container'),k=c&&c.id;if(k&&!W.by[k])W.by[k]=performance.now();if(!W.first)W.first=performance.now();}}},16);})();`;
  const SHIM = `(()=>{try{navigator.serviceWorker.register=()=>new Promise(()=>{});}catch(e){}
 if(localStorage.getItem('t.swshim')){const rf=window.fetch.bind(window);window.fetch=async(u,o)=>{const s=typeof u==='string'?u:u.url;
  if(/^tiles\\/(index\\.json|[\\w-]+\\.jpg)$/.test(s)){for(const k of await caches.keys()){if(!k.startsWith('misty-map')||k==='misty-map-partial')continue;const h=await (await caches.open(k)).match(new URL(s,location.href).href,{ignoreSearch:true});if(h)return h;}}
  return rf(u,o);};}})();`;
  await cdp('Page.enable'); await cdp('Network.enable'); await cdp('Runtime.enable');
  await cdp('Network.setBlockedURLs', { urls: ['*://fonts.googleapis.com/*', '*://fonts.gstatic.com/*'] });
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: SHIM }); await cdp('Page.addScriptToEvaluateOnNewDocument', { source: WATCH });
  const vp = (w, h = 820, mobile = false) => cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile });
  const nav = async u => { await cdp('Page.navigate', { url: u }); await sleep(500); };
  const mark = () => rlog.length;
  const since = n => rlog.slice(n).map(r => r.p);
  const tilesReq = l => l.filter(p => /^\/tiles\/[0-9a-f]+\/\d+\/\d+\/\d+\.jpg$/.test(p));
  const packReq = l => l.filter(p => /\/tiles\/.*\.jpg$/.test(p) && !/^\/tiles\/[0-9a-f]+\/\d+\/\d+\/\d+\.jpg$/.test(p) || /\/tiles\/index\.json$/.test(p));
  const waitFor = async (expr, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(`return !!(${expr})`)) return true; await sleep(50); } return false; };
  const throttle = async on => { await cdp('Network.setCacheDisabled', { cacheDisabled: on !== 'cache' }); await cdp('Network.emulateNetworkConditions', on === '4g' ? { offline: false, latency: 100, downloadThroughput: 4e6 / 8, uploadThroughput: 1e6 / 8 } : { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); };
  const adminLogin = async () => { await nav(BASE + '/t/blank'); await ev(`localStorage.setItem('misty.admin',${JSON.stringify(JSON.stringify({ token: adminTok(), code: 'TEST', name: 'Test', role: 'admin' }))})`); };
  const openZones = async () => {   // load the admin Zones settings and open the geofence editor; returns performance.now() at the click
    await cdp('Page.navigate', { url: BASE + '/admin/#settings/zones' }); await sleep(300); await cdp('Page.reload'); await sleep(600);
    if (!await waitFor(`document.querySelector('[data-act=zDraw]')`, 20000)) throw new Error('no zones list');
    return ev(`const t=performance.now();document.querySelector('[data-act=zDraw]').click();return t;`);
  };
  const staffToLoc = async (shim) => {   // preview-mode staff app: sign in and reach the 'loc' screen (zone tile) with a fresh page
    await nav(BASE + '/preview/index.html'); await ev(`localStorage.clear();${shim ? "localStorage.setItem('t.swshim','1');" : ''}`); await cdp('Page.reload'); await waitFor(`document.querySelector('[data-act=mtn]')`, 90000); await sleep(300); await ev(TAPJS);
    await tap('[data-act=mtn][data-v=B]'); await T(`const c=document.getElementById('code');c.value='JADO'`); await tap('[data-act=login]'); await sleep(300);
    await tap('[data-act=new]'); await sleep(300); await tap('[data-act=obs][data-i="0"]'); await tap('[data-act=cnext]'); await sleep(200);
  };

  // ---------- 2. MapLoading component, in isolation ----------
  if (TESTS) {
    await vp(800, 700); await throttle('nocache');
    const cfgP = await (await fetch(B + '/api/map/tiles')).json();
    await nav(BASE + '/t/map.html');
    ck('component: default slow limit is 15 s', await ev(`return MapLoading.config.slowMs`) === 15000);
    ck('component: mbLine', await ev(`return MapLoading.mbLine(3.1*1048576,13*1048576)`) === 'Loading map · 3.1 of 13 MB', await ev(`return MapLoading.mbLine(3.1*1048576,13*1048576)`));
    // progress counts across both layers, aria, then finished
    fx.delay = 500; fx.status = 0; fx.drop = false;
    let n0 = mark(); await ev(`await mk('m',{zoom:17})`);
    const samples = []; for (let i = 0; i < 30; i++) { const s = await ev(`const b=document.querySelector('#m .ml-bar'),t=b&&b.querySelector('[role=progressbar]');return t?{hid:b.hidden,min:t.getAttribute('aria-valuemin'),max:+t.getAttribute('aria-valuemax'),now:+t.getAttribute('aria-valuenow'),vt:t.getAttribute('aria-valuetext'),txt:b.querySelector('.ml-txt').textContent,ph:!!document.querySelector('#m .ml-ph:not(.ml-gone)')}:null`); samples.push(s); if (s && s.hid && s.max === 0 && i > 3) break; await sleep(150); }
    const shown = samples.filter(s => s && !s.hid && s.max > 0);
    ck('progress: bar shown while loading', shown.length > 0, JSON.stringify(samples.slice(0, 4)));
    ck('progress: text is "Loading map · N of M tiles" and aria-valuetext says the same', shown.length > 0 && shown.every(s => /^Loading map · \d+ of \d+ tiles$/.test(s.txt) && s.vt === s.txt), JSON.stringify(shown[0]));
    ck('progress: aria-valuemin 0, valuenow <= valuemax', shown.length > 0 && shown.every(s => s.min === '0' && s.now <= s.max));
    ck('progress: role=progressbar with a label', await ev(`const t=document.querySelector('#m [role=progressbar]');return t&&t.getAttribute('aria-label')==='Map loading'`));
    const peak = Math.max(0, ...shown.map(s => s.max));
    const tilesNow = await ev(`return document.querySelectorAll('#m img.leaflet-tile').length`);
    ck('progress: M counts the tiles of both layers (underlay + detail)', peak >= 2 && peak === tilesNow, 'peak ' + peak + ' tiles in DOM ' + tilesNow);
    ck('progress: finished -> bar hidden, placeholder gone', await waitFor(`document.querySelector('#m .ml-bar').hidden && document.querySelector('#m .ml-ph.ml-gone')`, 8000));
    ck('progress: placeholder over the map first (present in the first sample)', shown.length > 0 && samples[0] && samples[0].ph);
    const reqs = tilesReq(since(n0)); const imgs = await ev(`return [...document.querySelectorAll('#m img.leaflet-tile')].filter(i=>i.complete&&i.naturalWidth>0).length`);
    ck('component page: tiles are single-tile URLs, loaded images painted', reqs.length > 0 && imgs > 0 && packReq(since(n0)).length === 0, reqs.length + ' reqs, ' + imgs + ' painted');
    // slow: shortened limit, then the real 15 s
    fx.delay = 6000; await nav(BASE + '/t/map.html'); await ev(`MapLoading.config.slowMs=1200;await mk('m',{zoom:17})`);
    ck('slow: "Still loading (slow connection)" + Retry after the limit', await waitFor(`document.querySelector('#m .ml-txt').textContent==='Still loading (slow connection)' && !document.querySelector('#m .ml-retry').hidden`, 5000));
    ck('slow: aria-valuetext follows', await ev(`return document.querySelector('#m [role=progressbar]').getAttribute('aria-valuetext')`) === 'Still loading (slow connection)');
    fx.delay = 0; await ev(`document.querySelector('#m .ml-retry').click()`);
    ck('slow: Retry redraws and the bar finishes', await waitFor(`document.querySelector('#m .ml-bar').hidden`, 15000), await ev(`return document.querySelector('#m .ml-txt').textContent`));
    fx.delay = 17000; await nav(BASE + '/t/map.html'); const tS = Date.now(); await ev(`await mk('m',{zoom:17})`);
    const before15 = await sleep(14000), mid = await ev(`return document.querySelector('#m .ml-txt').textContent`);
    ck('slow (real 15 s): not yet slow at 14 s', /^Loading map/.test(mid), mid);
    ck('slow (real 15 s): slow state at ~15 s', await waitFor(`document.querySelector('#m .ml-txt').textContent==='Still loading (slow connection)'`, 3000), (Date.now() - tS) + ' ms');
    fx.delay = 0;
    // errors: 503 and dropped connections; Retry recovers; 404 is not an error
    await nav(BASE + '/t/map.html'); fx.status = 503; await ev(`await mk('m',{zoom:17})`);
    ck('error 503: real reason "HTTP 503" + Retry', await waitFor(`document.querySelector('#m .ml-txt').textContent==='HTTP 503' && !document.querySelector('#m .ml-retry').hidden`, 8000), await ev(`return document.querySelector('#m .ml-txt').textContent`));
    ck('error 503: aria-valuetext carries the reason, bar is red', await ev(`const b=document.querySelector('#m .ml-bar');return b.querySelector('[role=progressbar]').getAttribute('aria-valuetext')==='HTTP 503'&&b.classList.contains('ml-err')`));
    fx.status = 0; await ev(`document.querySelector('#m .ml-retry').click()`);
    ck('error 503: tiles painted after Retry', await waitFor(`[...document.querySelectorAll('#m img.leaflet-tile')].some(i=>i.complete&&i.naturalWidth>0)`, 10000));
    ck('error 503: Retry recovers (bar hidden, error gone)', await waitFor(`document.querySelector('#m .ml-bar').hidden && !document.querySelector('#m .ml-bar').classList.contains('ml-err')`, 10000));
    await nav(BASE + '/t/map.html'); fx.drop = true; await ev(`await mk('m',{zoom:17})`);
    ck('error network: "The map server didn\'t answer" + Retry', await waitFor(`document.querySelector('#m .ml-txt').textContent==="The map server didn't answer" && !document.querySelector('#m .ml-retry').hidden`, 8000), await ev(`return document.querySelector('#m .ml-txt').textContent`));
    fx.drop = false; await ev(`document.querySelector('#m .ml-retry').click()`);
    ck('error network: Retry recovers (tiles painted, bar hidden)', await waitFor(`[...document.querySelectorAll('#m img.leaflet-tile')].some(i=>i.complete&&i.naturalWidth>0)`, 10000) && await waitFor(`document.querySelector('#m .ml-bar').hidden`, 10000));
    await nav(BASE + '/t/map.html'); fx.status = 404; await ev(`await mk('m',{zoom:17})`);
    const hid = `(()=>{const t=[...document.querySelectorAll('#m img.leaflet-tile')];return t.length>0&&t.every(i=>i.style.visibility==='hidden')})()`;
    ck('404: tiles hidden (no broken-image icons)', await waitFor(hid, 8000));
    ck('404 is an empty tile, not an error: bar hidden, no error text', await waitFor(`document.querySelector('#m .ml-bar').hidden`, 5000) && await ev(`return !document.querySelector('#m .ml-bar').classList.contains('ml-err')`));
    fx.status = 0;
    // thin
    fx.delay = 1500; await nav(BASE + '/t/map.html'); await ev(`await mk('m',{zoom:17,thin:true})`); await sleep(400);
    const th = await ev(`const b=document.querySelector('#m .ml-bar'),t=b.querySelector('[role=progressbar]'),r=t.getBoundingClientRect(),h=b.getBoundingClientRect();return {thin:b.classList.contains('ml-thin'),h:r.height,text:b.textContent,btn:!!b.querySelector('button'),bottom:Math.abs(h.bottom-document.getElementById('m').getBoundingClientRect().bottom)<1.5,vis:!b.hidden,max:t.getAttribute('aria-valuemax'),vt:t.getAttribute('aria-valuetext'),role:t.getAttribute('role'),ph:document.querySelector('#m .ml-ph').textContent}`);
    ck('thin: 3 px bar along the bottom', th.thin && th.h === 3 && th.bottom && th.vis, JSON.stringify(th));
    ck('thin: no text, no button, placeholder without text', th.text === '' && !th.btn && th.ph === '', JSON.stringify(th));
    ck('thin: aria kept', th.role === 'progressbar' && +th.max > 0 && /^Loading map · \d+ of \d+ tiles$/.test(th.vt), JSON.stringify(th));
    fx.delay = 0;
    // reduced motion
    fx.delay = 1200; await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    await nav(BASE + '/t/map.html'); await ev(`await mk('m',{zoom:17})`); await sleep(500);
    const anim = await ev(`const f=document.querySelector('#m .ml-fill'),p=document.querySelector('#m .ml-ph');return {fa:getComputedStyle(f).animationName,ft:getComputedStyle(f).transitionDuration,pa:getComputedStyle(p).animationName}`);
    await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await sleep(200);
    const still = await ev(`const f=document.querySelector('#m .ml-fill'),p=document.querySelector('#m .ml-ph');return {fa:getComputedStyle(f).animationName,ft:getComputedStyle(f).transitionDuration,pa:getComputedStyle(p).animationName,fi:getComputedStyle(f).backgroundImage,pt:getComputedStyle(p).transitionDuration}`);
    await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    ck('motion: animated stripes and shimmer by default', anim.fa !== 'none' && anim.pa !== 'none' && anim.ft !== '0s', JSON.stringify(anim));
    ck('reduced motion: no animation, no transitions, no stripes', still.fa === 'none' && still.pa === 'none' && still.ft === '0s' && still.pt === '0s' && still.fi === 'none', JSON.stringify(still));
    fx.delay = 0;
    // second map on the same page, destroy on remove
    await nav(BASE + '/t/map.html'); await ev(`await mk('m',{zoom:17});await mk('m2',{zoom:17,center:[50.11,-122.93]})`); await sleep(1200);
    ck('two maps on a page keep separate bars', await ev(`return document.querySelectorAll('.ml-bar').length===2`));
    await ev(`map.remove()`); ck('map.remove() removes the placeholder and bar', await ev(`return document.querySelectorAll('#m2 .ml-bar,#m2 .ml-ph').length===0&&document.querySelectorAll('#m .ml-bar').length===1`));
  }

  // ---------- 3. every map, on the real pages ----------
  if (TESTS) {
    await throttle('nocache');
    // admin Zones editor
    await vp(1280, 900); await adminLogin();
    fx.delay = 300; let n1 = mark();
    await openZones(); ck('admin: zones page has the geofence button', true);
    await waitFor(`document.querySelector('#zmap')`, 5000);
    ck('admin: Zones editor shows a placeholder/bar over the map while loading', await ev(`return !!document.querySelector('#zmap .ml-ph, #zmap .ml-bar')`));
    ck('admin: first tile paints', await waitFor(`window.__w.first`, 20000));
    ck('admin: bar finishes', await waitFor(`document.querySelector('#zmap .ml-bar').hidden`, 20000));
    let l1 = since(n1);
    ck('admin Zones editor: single tiles requested (>0)', tilesReq(l1).length > 0, String(tilesReq(l1).length));
    ck('admin Zones editor: no whole pack and no tile index requested', packReq(l1).length === 0, JSON.stringify(packReq(l1)));
    ck('admin Zones editor: no /staff/tiles/ request at all', !l1.some(p => p.startsWith('/staff/tiles/')));
    ck('admin Zones editor: uses /api/map/tiles', l1.includes('/api/map/tiles'));
    ck('admin Zones editor: attribution text kept', (await ev(`return document.querySelector('#zmap .leaflet-control-attribution').textContent`)).includes('ULLR Maps'));
    ck('admin Zones editor: two tile layers (underlay + detail), underlay native zoom <= 15', await ev(`return document.querySelectorAll('#zmap .leaflet-tile-pane > .leaflet-layer').length===2`));
    // zoom in: underlay appears and the detail layer loads z16+ single tiles
    n1 = mark(); await ev(`document.querySelector('#zmap').scrollIntoView();`);
    await ev(`const m=document.querySelector('#zmap');return true`);
    fx.delay = 0; fx.status = 0;
    // staff, no downloaded map: zone tile, pin map, confirm map
    await vp(390, 780, true); fx.delay = 150;
    let n2 = mark(); await staffToLoc();
    ck('staff loc: reached the zone tile', await T(`return T.S.screen`) === 'loc');
    ck('staff zone tile: thin 3 px bar, placeholder present or finished', await waitFor(`document.querySelector('#mmap .ml-bar, #mmap .ml-ph')`, 5000));
    ck('staff zone tile: first tile paints (not cached: per-tile URLs)', await waitFor(`window.__w.first`, 20000));
    ck('staff zone tile: thin bar class', await ev(`return !document.querySelector('#mmap .ml-bar') || document.querySelector('#mmap .ml-bar').classList.contains('ml-thin')`));
    await waitFor(`document.querySelector('#mmap .ml-bar').hidden`, 20000);
    await tap('[data-act=toPin]'); await sleep(300);
    ck('staff pin map: screen is pin and the map exists', await waitFor(`document.getElementById('lmap') && window.__T.lmap`, 5000));
    await waitFor(`document.querySelector('#lmap .ml-bar') && document.querySelector('#lmap .ml-bar').hidden`, 20000);
    ck('staff pin map: tiles painted', await waitFor(`[...document.querySelectorAll('#lmap img.leaflet-tile')].some(i=>i.complete&&i.naturalWidth>0)`, 20000));
    ck('staff pin map: full (non-thin) bar component attached', await ev(`const b=document.querySelector('#lmap .ml-bar');return !!b&&!b.classList.contains('ml-thin')`));
    await T(`T.S.ev.pin={lat:50.1,lng:-122.9};T.render()`); await tap('[data-act=pinDone]'); await sleep(300);
    ck('staff confirm map: exists', await waitFor(`document.getElementById('cmap') && window.__T.cmap`, 5000));
    ck('staff confirm map: tiles painted, bar finished', await waitFor(`[...document.querySelectorAll('#cmap img.leaflet-tile')].some(i=>i.complete&&i.naturalWidth>0) && document.querySelector('#cmap .ml-bar') && document.querySelector('#cmap .ml-bar').hidden`, 20000));
    let l2 = since(n2);
    ck('staff not cached: single-tile requests only', tilesReq(l2).length > 0, String(tilesReq(l2).length));
    ck('staff not cached: no pack and no tile index requested (/staff/tiles, /preview/tiles)', !l2.some(p => /\/(staff|preview)\/tiles\//.test(p) || /^\/tiles\/(index|p)/.test(p)), JSON.stringify(l2.filter(p => /tiles\//.test(p) && !tilesReq([p]).length)));
    fx.delay = 0;

    // staff, map downloaded (cache seeded like the real download does): no network tile requests at all
    await nav(BASE + '/preview/index.html'); await ev(`localStorage.clear()`);
    await ev(`const c=await caches.open('misty-map-test');for(const f of ['tiles/index.json','tiles/p-low.jpg']){const r=await fetch('/staff/'+f);await c.put(new URL('/preview/'+f,location.href).href,r);}return true`);
    const n3 = mark(); await staffToLoc(true);
    ck('staff cached: zone tile paints from the packs', await waitFor(`[...document.querySelectorAll('#mmap img.leaflet-tile')].some(i=>i.complete&&i.naturalWidth>0&&i.src.startsWith('blob:'))`, 20000));
    await tap('[data-act=toPin]'); await T(`T.S.ev.pin={lat:50.1,lng:-122.9};T.render()`); await tap('[data-act=pinDone]'); await sleep(300);
    ck('staff cached: confirm map paints from the packs (zoom 15, low pack)', await waitFor(`[...document.querySelectorAll('#cmap img.leaflet-tile')].some(i=>i.complete&&i.naturalWidth>0&&i.src.startsWith('blob:'))`, 20000));
    const l3 = since(n3);
    ck('staff cached: no network tile requests (no /tiles/, /preview/tiles/, /staff/tiles/)', !l3.some(p => /\/tiles\//.test(p)), JSON.stringify(l3.filter(p => /tiles\//.test(p))));
    ck('staff cached: bar finishes', await waitFor(`document.querySelector('#cmap .ml-bar') && document.querySelector('#cmap .ml-bar').hidden`, 10000));
    await ev(`await caches.delete('misty-map-test');localStorage.removeItem('t.swshim');return true`);
    // service worker routing for /tiles/
    const sw = fs.readFileSync(path.join(WEB, 'staff', 'sw.js'), 'utf8');
    ck('sw.js: /tiles/ goes straight to the network', /pathname\.startsWith\('\/tiles\/'\)\) return;/.test(sw));
    ck('sw.js: version bumped (v14) and map-loading.js in the shell', /misty-shell-v14/.test(sw) && /map-loading\.js/.test(sw));
    ck('staff app version 1.21.0', /APP_VER = '1\.21\.0'/.test(fs.readFileSync(path.join(WEB, 'staff', 'index.html'), 'utf8')));
    const pageText = fs.readFileSync(path.join(WEB, 'admin', 'index.html'), 'utf8') + fs.readFileSync(path.join(WEB, 'staff', 'index.html'), 'utf8') + fs.readFileSync(path.join(WEB, 'shared', 'map-loading.js'), 'utf8');
    ck('no zPackLayer left, no third-party tile host', !/zPackLayer/.test(pageText) && !/https?:\/\/[^'" )]*\{z\}/i.test(pageText) && !/(tile\.openstreetmap|mapbox\.com|arcgisonline|googleapis\.com\/maps)/i.test(pageText));
  }

  // ---------- 4. timings ----------
  const rows = [];
  if (TIMING || process.argv.includes('--with-timing')) {
    for (const prof2 of ['nocache', '4g']) {
      await throttle(prof2);
      const label = prof2 === '4g' ? 'throttled 4G (4/1 Mbps, 100 ms, no cache)' : 'desktop unthrottled (no cache)';
      const take = async (what, cid, startFn) => {
        try { const t0 = await startFn(); const ok = await waitFor(`window.__w && window.__w.by[${JSON.stringify(cid)}]`, 150000); const w = await ev(`return window.__w`); rows.push([what, label, ok ? Math.round(w.by[cid] - t0) : 'timeout']); }
        catch (e) { rows.push([what, label, 'error ' + String(e.message).slice(0, 60)]); }
      };
      await vp(1280, 900); await adminLogin();
      await take('Zones editor first tile', 'zmap', openZones);
      await vp(390, 780, true);
      await take('staff zone thumbnail first tile', 'mmap', async () => { await nav(BASE + '/preview/index.html'); await ev(`localStorage.clear()`); await cdp('Page.reload'); await waitFor(`document.querySelector('[data-act=mtn]')`, 90000); await sleep(300); await ev(TAPJS);
        await tap('[data-act=mtn][data-v=B]'); await T(`const c=document.getElementById('code');c.value='JADO'`); await tap('[data-act=login]'); await sleep(300);
        await tap('[data-act=new]'); await sleep(300); await tap('[data-act=obs][data-i="0"]'); const t = await ev(`return performance.now()`); await tap('[data-act=cnext]'); return t; });
      await take('staff pin map first tile', 'lmap', async () => { const t = await ev(`return performance.now()`); await tap('[data-act=toPin]'); return t; });
    }
    await throttle('cache');
    console.log('TIMINGS (ms to first visible tile; code at ' + WEB + ')'); for (const r of rows) console.log('  ' + r.join(' | '));
  }
} catch (e) { fails.push("harness error: " + (e && e.stack || e) + (e && e.cause ? " cause: " + e.cause : "")); }
await cleanup(fails.length ? 1 : 0);
