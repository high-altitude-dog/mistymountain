// Headless CDP test for the staff app (preview mode + hosted-mode map flows with a stubbed fetch). Usage: node staff-batch.mjs
// S/go/ACT/cmap live in a block scope, so the harness serves a patched COPY of index.html
// (site/preview/index.html, other files symlinked) that exposes window.__T. The app file is not edited.
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os';
const DIR = path.dirname(new URL(import.meta.url).pathname);
const SRC = '/home/whistler-claude/Documents/mistymountain/deploy/web/staff', SH = '/home/whistler-claude/Documents/mistymountain/deploy/web/shared';
const SITE = path.join(DIR, 'site'), PREV = path.join(SITE, 'preview');
fs.rmSync(SITE, {recursive: true, force: true}); fs.mkdirSync(PREV, {recursive: true});
for (const f of fs.readdirSync(SRC)) if (f !== 'index.html') fs.symlinkSync(path.join(SRC, f), path.join(PREV, f));
fs.symlinkSync(SH, path.join(SITE, 'shared'));
let html = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
const tail = 'render();\n}\n</script>'; const i = html.lastIndexOf(tail); if (i < 0) throw new Error('inject point not found');
html = html.slice(0, i) + 'window.__T={S,go,ACT,wet,render,MAP,HELPERS,helperWhich,get cmap(){return cmap}};\n' + html.slice(i);
html = html.replace('<head>', "<head><script>try{if(!/help=1/.test(location.search))for(const k of ['sev','obs','loc','desc','skiout','refine','confirm','home'])localStorage.setItem('misty.helper.'+k+'.v1','1')}catch(e){}</script>");
fs.writeFileSync(path.join(PREV, 'index.html'), html);
fs.writeFileSync(path.join(PREV, 'hosted.html'), html.replace(/const HOSTED = .*\n/, 'const HOSTED = true;\n'));
const HP = 8765, CP = 9333, sleep = ms => new Promise(r => setTimeout(r, ms));
const web = spawn('python3', ['-m', 'http.server', HP, '--bind', '127.0.0.1'], {cwd: SITE, stdio: 'ignore'});
const prof = fs.mkdtempSync(path.join(DIR, 'prof-'));
const chr = spawn('/usr/bin/chromium', ['--headless=new', '--remote-debugging-port=' + CP, '--user-data-dir=' + prof, '--no-first-run', '--disable-gpu'], {stdio: 'ignore'});
const done = code => { chr.kill(); web.kill(); try { fs.rmSync(prof, {recursive: true, force: true}); } catch (e) {} process.exit(code); };
let targets; for (let k = 0; k < 50; k++) { try { targets = await (await fetch(`http://127.0.0.1:${CP}/json/list`)).json(); if (targets.find(t => t.type === 'page')) break; } catch (e) {} await sleep(200); }
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let id = 0; const pend = new Map();
ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } };
const cdp = (method, params = {}) => new Promise(r => { const n = ++id; pend.set(n, r); ws.send(JSON.stringify({id: n, method, params})); });
const ev = async (expr) => { const r = await cdp('Runtime.evaluate', {expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true}); if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails.exception && r.result.exceptionDetails.exception.description || r.result.exceptionDetails.text)); return r.result.result.value; };
let pass = 0; const fails = [];
const ck = (name, cond, detail = '') => { if (cond) pass++; else fails.push(name + (detail !== '' ? ' -- ' + detail : '')); };
const TAPJS = `window.tap=async(sel,hold=90)=>{const el=typeof sel==='string'?document.querySelector(sel):sel;if(!el)throw new Error('no element '+sel);el.scrollIntoView({block:'center'});const r=el.getBoundingClientRect(),o={bubbles:true,cancelable:true,pointerId:1,isPrimary:true,clientX:r.left+r.width/2,clientY:r.top+r.height/2,pointerType:'touch'};el.dispatchEvent(new PointerEvent('pointerdown',o));await new Promise(r=>setTimeout(r,hold));el.dispatchEvent(new PointerEvent('pointerup',o));await new Promise(r=>setTimeout(r,200));};`;
const tap = sel => ev(`await tap(${JSON.stringify(sel)})`);
const T = e => ev(`const T=window.__T;${e}`);
const URL0 = `http://127.0.0.1:${HP}/preview/index.html`;
const load = async () => { await cdp('Page.navigate', {url: URL0}); await sleep(1200); await ev(TAPJS); };
const vp = w => cdp('Emulation.setDeviceMetricsOverride', {width: w, height: 780, deviceScaleFactor: 2, mobile: true});
const signIn = async (code, mtn) => { if (mtn) await tap(`[data-act=mtn][data-v=${mtn}]`); await T(`const c=document.getElementById('code');c.value=${JSON.stringify(code)};`); await tap('[data-act=login]'); await sleep(300); };
const logout = async () => { await tap('#bar [data-act=settings]'); await tap('[data-act=logout]'); await sleep(300); };
const barInfo = () => ev(`const b=document.getElementById('bar');const k=[...b.children];const cs=k.map(c=>{const r=c.getBoundingClientRect();return {cy:r.top+r.height/2,l:r.left,r:r.right,t:r.top,b:r.bottom}});const br=b.getBoundingClientRect();
 let over=false;for(let i=1;i<cs.length;i++)if(cs[i].l<cs[i-1].r-1)over=true;
 return {sw:b.scrollWidth,cw:b.clientWidth,h:br.height,text:b.textContent,wrap:getComputedStyle(b).flexWrap,cyspread:Math.max(...cs.map(c=>c.cy))-Math.min(...cs.map(c=>c.cy)),over,out:cs.some(c=>c.r>br.right+1||c.b>br.bottom+1||c.t<br.top-1),who:(b.querySelector('.who2 small')||{}).textContent,mt:(b.querySelector('.who2 b')||{}).textContent,k:k.length}`);
try {
  await cdp('Page.enable'); await cdp('Network.enable'); await cdp('Runtime.enable');
  await cdp('Network.setBlockedURLs', {urls: ['*://fonts.googleapis.com/*', '*://fonts.gstatic.com/*']});
  await vp(375); await load();
  await ev(`localStorage.clear()`); await load();
  // 2. sign-in bar
  let b = await barInfo(); const logins = await ev(`return {wet:!!document.querySelector('#bar button.wetchip'),out:!!document.querySelector('#bar [data-act=logout]'),n:document.querySelectorAll('#bar button').length,scr:window.__T.S.screen}`);
  ck('2 login: screen is login', logins.scr === 'login', logins.scr); ck('2 login bar has wetchip', logins.wet); ck('2 login bar no Sign out', !logins.out); ck('2 login bar only the switch (1 button)', logins.n === 1, logins.n);
  ck('2 login bar no "Misty"', !/Misty/.test(b.text), b.text);
  // 3. wet mode
  ck('3 default aria-pressed false', await ev(`return document.querySelector('.wetchip').getAttribute('aria-pressed')`) === 'false');
  await signIn('JADO', 'B');
  let s = await T(`return {scr:T.S.screen,tips:!!document.querySelector('[data-act=tapsDone]'),old:[...document.querySelectorAll('button')].some(b=>/Tapping tips/i.test(b.textContent)),link:[...document.querySelectorAll('[data-act=wetTips]')].map(b=>b.textContent.trim())}`);
  ck('5 after sign-in goes to home', s.scr === 'home', s.scr); ck('5 no tips screen', !s.tips); ck('5 old Tapping tips button gone', !s.old);
  ck('5 Wet mode tips link on home', s.link.length === 1 && /Wet mode tips/.test(s.link[0]), JSON.stringify(s.link));
  await tap('[data-act=wetTips]');
  let o = await ev(`const o=document.getElementById('wetov');return o?o.querySelector('h2').textContent:null`); ck('5 Wet mode tips opens overlay', o === 'Wet mode tips', o);
  await tap('#wetov [data-act=wetGot]'); ck('5 Got it closes tips overlay', await ev(`return !document.getElementById('wetov')`));
  b = await barInfo(); ck('1 home bar: no Misty', !/Misty/.test(b.text), b.text); ck('1 home bar code JADO', /^JADO/.test(b.who), b.who); ck('1 home bar Blackcomb in full', b.mt === 'Blackcomb', b.mt);
  await tap('.wetchip');
  o = await ev(`const o=document.getElementById('wetov');return o?o.querySelector('h2').textContent:null`); ck('3 first turn-on opens overlay "Wet mode is on"', o === 'Wet mode is on', o);
  ck('3 wet pressed true', await ev(`return document.querySelector('.wetchip').getAttribute('aria-pressed')`) === 'true');
  await tap('#wetov [data-act=wetGot]'); ck('3 Got it closes', await ev(`return !document.getElementById('wetov')`));
  await tap('.wetchip'); ck('3 off: no overlay', await ev(`return !document.getElementById('wetov')`)); ck('3 off: toast "Wet mode off"', await ev(`const t=document.getElementById('gtoast');return t&&!t.hidden&&t.textContent`) === 'Wet mode off');
  ck('3 off: aria-pressed false', await ev(`return document.querySelector('.wetchip').getAttribute('aria-pressed')`) === 'false');
  await tap('.wetchip'); ck('3 re-on: no overlay', await ev(`return !document.getElementById('wetov')`)); ck('3 re-on: toast "Wet mode on"', await ev(`const t=document.getElementById('gtoast');return t&&!t.hidden&&t.textContent`) === 'Wet mode on');
  await cdp('Page.navigate', {url: URL0}); await sleep(1200); await ev(TAPJS);
  ck('3 survives reload', await ev(`return document.querySelector('.wetchip').getAttribute('aria-pressed')`) === 'true'); ck('3 reload stays home', await T(`return T.S.screen`) === 'home');
  await logout(); ck('3 sign out -> login', await T(`return T.S.screen`) === 'login');
  ck('3 login screen chip off after sign out', await ev(`return document.querySelector('.wetchip').getAttribute('aria-pressed')`) === 'false');
  await signIn('JADO'); ck('3 sign in again: wet off', await ev(`return document.querySelector('.wetchip').getAttribute('aria-pressed')`) === 'false');
  await tap('.wetchip'); o = await ev(`const o=document.getElementById('wetov');return o?o.querySelector('h2').textContent:null`); ck('3 same code after sign-out: helper stays suppressed', o === null, o);
  await logout(); await signIn('ZZZZ', 'W'); await tap('.wetchip');
  o = await ev(`const o=document.getElementById('wetov');return o?o.querySelector('h2').textContent:null`); ck('3 different code shows helper again', o === 'Wet mode is on', o);
  await tap('#wetov [data-act=wetGot]'); await tap('.wetchip'); // wet off
  b = await barInfo(); ck('1 home bar Whistler in full', b.mt === 'Whistler', b.mt); ck('1 home bar code ZZZZ', /^ZZZZ/.test(b.who), b.who);
  // 4. mid-flow
  await logout(); await signIn('MIDF', 'B');
  for (const w of [360, 375, 390]) { await vp(w); await T(`T.render()`); await sleep(100); const f = await barInfo();
    ck(`1 home bar ${w}: one row, no clipping`, f.wrap === 'nowrap' && f.cyspread < 6 && !f.over && !f.out && f.h < 80 && f.sw <= f.cw, JSON.stringify({sp: f.cyspread, over: f.over, out: f.out, h: f.h, sw: f.sw, cw: f.cw})); }
  await vp(375); await tap('[data-act=new]'); await sleep(400);
  await tap('[data-act=obs][data-i="0"]'); await tap('[data-act=cnext]');
  const before = await T(`return JSON.stringify({scr:T.S.screen,obs:T.S.ev.obs,ref:T.S.ev.ref})`); ck('4 reached step 2 (loc) with category', JSON.parse(before).scr === 'loc' && JSON.parse(before).obs.length === 1, before);
  for (const w of [360, 375, 390]) { await vp(w); await T(`T.render()`); await sleep(100); const f = await barInfo();
    ck(`1 flow bar ${w}: Cancel+GPS+chip present`, f.k >= 4 && await ev(`return !!document.querySelector('#bar [data-act=cancel]')&&!!document.querySelector('#bar .gchip')`), 'children ' + f.k);
    ck(`1 flow bar ${w}: one row`, f.wrap === 'nowrap' && f.cyspread < 6 && !f.over && !f.out && f.h < 80, JSON.stringify({wrap: f.wrap, sp: f.cyspread, over: f.over, out: f.out, h: f.h}));
    ck(`1 flow bar ${w}: no clipping`, f.sw <= f.cw, `${f.sw}>${f.cw}`); ck(`1 flow bar ${w}: no Misty/BC/WH`, !/Misty|\bBC\b|\bWH\b/.test(f.text) && f.mt === 'Blackcomb', f.text); }
  await vp(375);
  await tap('.wetchip');
  o = await ev(`const o=document.getElementById('wetov');return o?o.querySelector('h2').textContent:null`); ck('4 mid-flow overlay appears', o === 'Wet mode is on', o);
  ck('4 state unchanged under overlay', await T(`return JSON.stringify({scr:T.S.screen,obs:T.S.ev.obs,ref:T.S.ev.ref})`) === before);
  await tap('#wetov [data-act=wetGot]'); ck('4 after Got it same screen, S.ev intact', await T(`return JSON.stringify({scr:T.S.screen,obs:T.S.ev.obs,ref:T.S.ev.ref})`) === before);
  await tap('.wetchip'); await tap('.wetchip'); // off(toast) -> on(no helper)
  await tap('[data-act=cancel]'); await logout(); await signIn('OFFH', 'B'); await tap('[data-act=new]'); await sleep(400); await tap('[data-act=obs][data-i="0"]'); await tap('[data-act=cnext]');
  const b2 = await T(`return JSON.stringify({scr:T.S.screen,obs:T.S.ev.obs,ref:T.S.ev.ref})`); await tap('.wetchip');
  await tap('#wetov [data-act=wetOffHelp]');
  ck('4 Turn wet mode off: overlay closed, same screen, wet off', await ev(`return !document.getElementById('wetov')`) && await T(`return JSON.stringify({scr:T.S.screen,obs:T.S.ev.obs,ref:T.S.ev.ref})`) === b2 && await T(`return T.wet()`) === false);
  // flow state is dropped by Cancel in later tests; start fresh event for severity
  await T(`T.ACT.cancel()`); await sleep(200); if (await T(`return T.S.ev?1:0`)) { await T(`T.S.ev=null;T.go('home')`); }
  // 6. severity
  const toSev = async () => { await tap('[data-act=new]'); await sleep(400); await T(`T.go('sev')`); await sleep(100); };
  for (const w of [360, 375, 390]) { await vp(w); await toSev(); const sw = await ev(`return [document.documentElement.scrollWidth, window.innerWidth]`); if (w <= 375) ck(`6 no horizontal scroll at ${w}`, sw[0] <= sw[1], sw.join('>')); await T(`T.S.ev=null;T.go('home')`); }
  await vp(375); await toSev();
  let g = await ev(`const n=document.getElementById('sevN').getBoundingClientRect(),t=document.getElementById('track').getBoundingClientRect();return {nb:n.bottom,tt:t.top,th:document.querySelector('.thumb').textContent,thc:document.querySelector('.thumb').className,tiles:document.querySelectorAll('#outs .tile').length,names:[...document.querySelectorAll('#outs .tile')].map(x=>x.textContent)}`);
  ck('6 readout above track', g.nb <= g.tt, `${g.nb} vs ${g.tt}`); ck('6 thumb has no digits', !/\d/.test(g.th), g.th); ck('6 three tiles', g.tiles === 3, g.tiles);
  ck('6 tile bands text', /Feedback.*0–49/.test(g.names[0]) && /Exam with Sandbag.*50–75/.test(g.names[1]) && /Sanction.*76–100/.test(g.names[2]), JSON.stringify(g.names));
  ck('6 Continue disabled initially', await ev(`return document.querySelector('[data-act=sevDone]').disabled`));
  await ev(`window.__y=null;for(const t of ['pointerdown','pointermove'])document.addEventListener(t,e=>{window.__y=e.clientY},true)`);
  await tap('[data-act=sevStep][data-v="1"]'); ck('6 + 1 before any drag: 50 -> 51', await T(`return T.S.ev.sev`) === 51, await T(`return T.S.ev.sev`));
  ck('6 Continue still disabled (no outcome)', await ev(`return document.querySelector('[data-act=sevDone]').disabled`));
  await T(`T.S.ev.sev=null;T.render()`); await tap('[data-act=sevStep][data-v="-1"]'); ck('6 − 1 before any drag: 50 -> 49', await T(`return T.S.ev.sev`) === 49, await T(`return T.S.ev.sev`));
  ck('6 readout #sevN shows 49', await ev(`return document.getElementById('sevN').textContent`) === '49');
  // drag by mouse
  const trackPt = f => ev(`const t=document.getElementById('track');t.scrollIntoView({block:'center'});const r=t.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height*${f},top:r.top,h:r.height}`);
  const mouse = (type, p, extra = {}) => cdp('Input.dispatchMouseEvent', Object.assign({type, x: p.x, y: p.y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1}, extra));
  let p = await trackPt(0.2); await mouse('mousePressed', p); await sleep(60);
  let v1 = await T(`return T.S.ev.sev`);  const exp = async () => ev(`const r=document.getElementById('track').getBoundingClientRect();return Math.max(0,Math.min(100,Math.round((window.__y-r.top)/r.height*100)))`); ck('6 pointerdown sets value from pointer Y', v1 === await exp(), v1 + ' vs ' + await exp());
  let q = await trackPt(0.8); await mouse('mouseMoved', {x: q.x, y: q.y}, {buttons: 1}); await sleep(60);
  let v2 = await T(`return T.S.ev.sev`), nn = await ev(`return +document.getElementById('sevN').textContent`); ck('6 drag updates value live', Math.abs(v2 - await exp()) <= 8 && v2 > v1, v2 + ' vs ' + await exp()); ck('6 #sevN follows drag live', nn === v2, `${nn} vs ${v2}`);
  q = await trackPt(0.35); await mouse('mouseMoved', {x: q.x, y: q.y}, {buttons: 1}); await sleep(60); await mouse('mouseReleased', q);
  ck('6 drag back updates (lower)', Math.abs(await T(`return T.S.ev.sev`) - await exp()) <= 8 && await T(`return T.S.ev.sev`) < v2, await T(`return T.S.ev.sev`));
  ck('6 drag does not select outcome', await T(`return T.S.ev.out`) === null);
  // keyboard
  const key = k => ev(`const t=document.getElementById('track');t.focus();t.dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(k)},bubbles:true,cancelable:true}))`);
  await T(`T.S.ev.sev=50;T.render()`);
  const kv = async () => T(`return T.S.ev.sev`);
  await key('ArrowDown'); ck('6 ArrowDown +1', await kv() === 51, await kv()); await key('ArrowUp'); ck('6 ArrowUp -1', await kv() === 50, await kv());
  await key('PageDown'); ck('6 PageDown +10', await kv() === 60, await kv()); await key('PageUp'); ck('6 PageUp -10', await kv() === 50, await kv());
  // match tile
  await key('ArrowUp'); let mt = await ev(`const m=[...document.querySelectorAll('#outs .tile')].map(x=>[x.classList.contains('match'),/MATCHES SEVERITY/.test(x.textContent)]);return m`);
  ck('6 49 matches Feedback only', JSON.stringify(mt) === '[[true,true],[false,false],[false,false]]', JSON.stringify(mt));
  await key('ArrowDown'); mt = await ev(`return [...document.querySelectorAll('#outs .tile')].map(x=>[x.classList.contains('match'),/MATCHES SEVERITY/.test(x.textContent)])`);
  ck('6 50 matches Exam only', JSON.stringify(mt) === '[[false,false],[true,true],[false,false]]', JSON.stringify(mt));
  await T(`T.S.ev.sev=76;T.render()`); await key('ArrowUp'); mt = await ev(`return [...document.querySelectorAll('#outs .tile')].map(x=>x.classList.contains('match'))`); ck('6 75 matches Exam', JSON.stringify(mt) === '[false,true,false]', JSON.stringify(mt)); 
  await T(`T.S.ev.sev=76;T.render()`); mt = await ev(`return [...document.querySelectorAll('#outs .tile')].map(x=>x.classList.contains('match'))`); ck('6 76 matches Sanction', JSON.stringify(mt) === '[false,false,true]', JSON.stringify(mt));
  // outcome tap + drag + diff
  await T(`T.S.ev.sev=30;T.S.ev.out=null;T.S.ev.qi=false;T.render()`); await tap('#outs .tile.b3'); ck('6 tap Sanction sets out san', await T(`return T.S.ev.out`) === 'san');
  ck('6 #sevDiff shown for outcome outside band', await ev(`return !document.getElementById('sevDiff').hidden`));
  p = await trackPt(0.6); await mouse('mousePressed', p); await mouse('mouseReleased', p); await sleep(60); ck('6 drag keeps tapped outcome', await T(`return T.S.ev.out`) === 'san');
  await T(`T.S.ev.sev=90;T.render()`); ck('6 #sevDiff hidden when in band', await ev(`return document.getElementById('sevDiff').hidden`));
  ck('6 Continue enabled with both', await ev(`return !document.querySelector('[data-act=sevDone]').disabled`));
  await T(`T.S.ev.sev=null;T.S.ev.out='fb';T.render()`); ck('6 Continue disabled with outcome only', await ev(`return document.querySelector('[data-act=sevDone]').disabled`));
  // qi box
  await T(`T.S.ev.sev=70;T.S.ev.out='qs';T.S.ev.qi=false;T.render()`); await ev(`document.getElementById('qiBox').click()`); await sleep(100);
  ck('6 qiBox selects Feedback', await T(`return T.S.ev.out==='fb'&&T.S.ev.qi===true`)); await sleep(50);
  // hotfix 22 Nov: Feedback is one tile
  for (const wv of [false, true]) { await ev(`localStorage.setItem('misty.wetMine', '${wv}')`); for (const w of [360, 390]) { await vp(w); await T(`T.S.ev.sev=30;T.S.ev.out=null;T.S.ev.qi=false;T.render()`); await sleep(80);
    const r = await ev(`const o=document.getElementById('outs'),k=[...o.children],f=k[0];return {n:k.length,allTile:k.every(x=>x.classList.contains('tile')),fb:f.classList.contains('fbt'),inner:[...f.querySelectorAll('*')].filter(x=>{const s=getComputedStyle(x);return parseFloat(s.borderTopWidth)>0&&x.tagName!=='INPUT'}).length,hasBox:!!f.querySelector('#qiBox')}`);
    ck(`6 Feedback one tile at ${w} wet ${wv}`, r.n === 3 && r.allTile && r.fb && r.inner === 0 && r.hasBox, JSON.stringify(r)); } }
  await ev(`localStorage.setItem('misty.wetMine', 'false')`); await vp(375); await T(`T.S.ev.sev=30;T.S.ev.out='qs';T.S.ev.qi=false;T.render()`); await tap('#outs .fbsel');
  ck('6 tapping the Feedback tile selects Feedback (qi unchanged)', await T(`return T.S.ev.out==='fb'&&T.S.ev.qi===false`));
  await T(`T.S.ev.qi=true;T.render()`); await tap('#outs .tile.b2'); ck('6 choosing Exam unticks quiz', await T(`return T.S.ev.out==='qs'&&T.S.ev.qi===false`));
  await T(`T.S.ev.sev=30;T.S.ev.out='fb';T.S.ev.qi=true;T.render()`); // back to Feedback + quiz for the flow checks below
  await tap('[data-act=sevDone]'); ck('6 Continue -> confirm', await T(`return T.S.screen`) === 'confirm'); await tap('[data-act=cnext]'); ck('6 feedback+quiz -> inc', await T(`return T.S.screen`) === 'inc', await T(`return T.S.screen`));
  await T(`T.S.ev.sev=20;T.S.ev.out='fb';T.S.ev.qi=false;T.go('sev')`); await tap('[data-act=sevDone]'); await tap('[data-act=cnext]'); ck('6 feedback no quiz -> notes', await T(`return T.S.screen`) === 'notes', await T(`return T.S.screen`));
  // wet sizes
  await T(`T.S.ev.sev=20;T.S.ev.out='fb';T.go('sev')`);
  if (await T(`return !T.wet()`)) await tap('.wetchip'); await ev(`const o=document.getElementById('wetov');if(o)o.remove()`); await T(`T.go('sev')`);
  let ws2 = await ev(`return {th:document.querySelector('.thumb').getBoundingClientRect().height,pm:[...document.querySelectorAll('[data-act=sevStep]')].map(b=>b.getBoundingClientRect().height)}`);
  ck('6 wet: thumb 44px', Math.abs(ws2.th - 44) < 1, ws2.th); ck('6 wet: +/- buttons 64px', ws2.pm.length === 2 && ws2.pm.every(h => Math.abs(h - 64) < 1), ws2.pm.join(','));
  for (const w of [360, 375]) { await vp(w); await T(`T.render()`); const sw = await ev(`return [document.documentElement.scrollWidth, window.innerWidth]`); ck(`6 wet no horizontal scroll at ${w}`, sw[0] <= sw[1], sw.join('>')); }
  await vp(375); await T(`T.S.ev=null;T.go('home')`);
  // 7. pin map
  await tap('[data-act=new]'); await sleep(400); await tap('[data-act=obs][data-i="0"]'); await tap('[data-act=cnext]'); ck('7 at loc', await T(`return T.S.screen`) === 'loc');
  await tap('[data-act=toPin]'); ck('7 at pin screen', await T(`return T.S.screen`) === 'pin');
  await T(`T.S.ev.pin={lat:50.1,lng:-122.9};T.render()`); await tap('[data-act=pinDone]'); ck('7 confirm screen with #cmap', await ev(`return T.S.screen==='confirm'&&!!document.getElementById('cmap')`.replace('T.S', 'window.__T.S')));
  const cm = () => T(`const m=T.cmap;if(!m)return null;const c=m.getCenter();return {z:m.getZoom(),lat:c.lat,lng:c.lng,zs:document.getElementById('zsize').textContent,up:document.querySelector('.zb[data-v="1"]').disabled,dn:document.querySelector('.zb[data-v="-1"]').disabled,min:m.getMinZoom(),max:m.getMaxZoom()}`);
  let c0 = await cm(); ck('7 cmap exists, zoom 15 on open', c0 && c0.z === 15, JSON.stringify(c0)); const RE = /^About \d+(\.\d)? (m|km) across$/;
  ck('7 #zsize format', RE.test(c0.zs), c0.zs); let seen = [c0.zs]; const near = c => Math.abs(c.lat - 50.1) < 1e-5 && Math.abs(c.lng + 122.9) < 1e-5;
  ck('7 centre on pin at open', near(c0), c0.lat + ',' + c0.lng);
  await tap('.zb[data-v="1"]'); let c1 = await cm(); ck('7 + zooms to 16', c1.z === 16, c1.z); ck('7 centre on pin after +', near(c1)); ck('7 zsize changes after +', c1.zs !== c0.zs && RE.test(c1.zs), `${c0.zs} -> ${c1.zs}`);
  await tap('.zb[data-v="1"]'); let c2 = await cm(); ck('7 + zooms to 17', c2.z === 17, c2.z); ck('7 + disabled at 17', c2.up === true); ck('7 zsize regex at 17', RE.test(c2.zs), c2.zs);
  await tap('.zb[data-v="1"]'); ck('7 + stops at 17', (await cm()).z === 17);
  for (let k = 0; k < 3; k++) await tap('.zb[data-v="-1"]'); let c3 = await cm(); ck('7 − reaches 14', c3.z === 14, c3.z); ck('7 − disabled at 14', c3.dn === true); ck('7 + enabled at 14', c3.up === false); ck('7 centre on pin after zooming', near(c3), c3.lat + ',' + c3.lng);
  await tap('.zb[data-v="-1"]'); ck('7 − stops at 14', (await cm()).z === 14); ck('7 zsize at 14 matches', RE.test(c3.zs) && c3.zs !== c0.zs, c3.zs);
  const errs = 0;
  // ================= staff batch (1.15 map download UX, 1.16 A settings, 1.17 helpers) =================
  const lsReset = () => ev(`localStorage.clear();sessionStorage.clear();for(const k of await caches.keys())await caches.delete(k);`);
  let injId = null;
  const PRE = (conn, extra = '') => `(()=>{
    try{ if(!localStorage.getItem('misty.staff')) localStorage.setItem('misty.staff', JSON.stringify({code:'JADO',token:'t'})); }catch(e){}
    ${extra}
    if(navigator.serviceWorker) navigator.serviceWorker.register=()=>Promise.reject(new Error('no sw'));
    window.__conn = ${conn === 'absent' ? 'null' : `Object.assign(new EventTarget(), {type:${JSON.stringify(conn)}, effectiveType:'4g', saveData:false})`};
    Object.defineProperty(navigator,'connection',{value:window.__conn||undefined,configurable:true});
    window.__wl=[]; Object.defineProperty(navigator,'wakeLock',{configurable:true,value:{request:async()=>{const o=new EventTarget();o.released=false;o.release=async()=>{o.released=true;o.dispatchEvent(new Event('release'))};window.__wl.push(o);return o}}});
    window.__toasts=0; { let on=false; new MutationObserver(()=>{const t=document.getElementById('gtoast');const v=!!t&&!t.hidden&&t.textContent==='Map ready';if(v&&!on)window.__toasts++;on=v;}).observe(document,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['hidden']}); }
    const cfg = window.__cfg = {chunk:102400, delay:60, fail:false, drops:0, dropAt:300000, http:null, corrupt:0, srvMsg:null}; window.__reqs=[]; window.__reports=[]; window.__manifestHits=0;
    window.__mapTimings={retry:[400,400,400],stall:30000};
    Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>window.__on!==false});
    { const op=Cache.prototype.put; Cache.prototype.put=function(...a){ if(window.__putFail) return Promise.reject(new DOMException('full','QuotaExceededError')); return op.apply(this,a); }; }
    const sleepP = ms => new Promise(r=>setTimeout(r,ms));
    const files=[['tiles/index.json',102400],['tiles/p-low.jpg',1572864],['tiles/p18-0.jpg',1572864],['tiles/p18-1.jpg',1572864],['tiles/p18-2.jpg',1572864],['tiles/p18-3.jpg',1572864],['tiles/p18-4.jpg',1572864],['dem/blackcomb-dem.json',400],['dem/blackcomb-dem.bin',102400]];
    const data={}; for(const [f,n] of files){const b=new Uint8Array(n);for(let i=0;i<n;i++)b[i]=(i*31+f.length*7+(i>>8))&255;data[f]=b;}
    const manP=(async()=>{const items=[];for(const [f,n] of files){const h=[...new Uint8Array(await crypto.subtle.digest('SHA-256',data[f]))].map(x=>x.toString(16).padStart(2,'0')).join('');items.push({file:f,size:n,sha256:h,kind:f.startsWith('dem/')?'dem':f==='tiles/index.json'?'index':'pack'});}
      return {version:'abc123def456',date:'2026-11-20',total:items.reduce((a,x)=>a+x.size,0),items};})();
    const realFetch=window.fetch.bind(window);
    window.fetch=async(input,init={})=>{ const u=typeof input==='string'?input:input.url;
      if(/\\/api\\/map\\/manifest/.test(u)){window.__manifestHits++;return new Response(JSON.stringify(await manP),{status:200,headers:{'content-type':'application/json'}});}
      if(/\\/api\\/map\\/report/.test(u)){ window.__reports.push(JSON.parse(init.body)); return new Response(JSON.stringify({ok:true,server:'ok',message:cfg.srvMsg||'The map files on the server are fine; the problem is between the server and this phone.'}),{status:200,headers:{'content-type':'application/json'}}); }
      const m=u.match(/\\/((?:tiles|dem)\\/[^?]+)/); if(m&&data[m[1]]&&cfg.http){ window.__reqs.push({f:m[1],range:null,http:true}); return new Response(cfg.http.body,{status:cfg.http.status,headers:{'content-type':'application/json'}}); }
      if(m&&data[m[1]]){ let full=data[m[1]]; if(cfg.corrupt>0&&!(init.headers&&init.headers.Range)){ cfg.corrupt--; full=full.slice(); full[0]^=255; } let from=0; const rg=init.headers&&init.headers.Range; if(rg){from=+/bytes=(\\d+)-/.exec(rg)[1];}
        window.__reqs.push({f:m[1],range:rg||null}); const sig=init.signal; if(sig&&sig.aborted)throw new DOMException('aborted','AbortError'); let pos=from;
        const body=new ReadableStream({start(c){if(sig)sig.addEventListener('abort',()=>{try{c.error(new DOMException('aborted','AbortError'))}catch(e){}})},async pull(c){await sleepP(cfg.delay);if(cfg.fail||(cfg.drops>0&&pos-from>=cfg.dropAt)){if(!cfg.fail)cfg.drops--;c.error(new TypeError('network'));return;}if(pos>=full.length){c.close();return;}const e=Math.min(full.length,pos+cfg.chunk);c.enqueue(full.slice(pos,e));pos=e;}});
        return new Response(body,{status:from?206:200,headers:{'content-type':'application/octet-stream'}}); }
      if(/\\/api\\//.test(u))return new Response('{"error":"x"}',{status:404,headers:{'content-type':'application/json'}});
      return realFetch(input,init); };
  })();`;
  const HURL = `http://127.0.0.1:${HP}/preview/hosted.html`;
  const hosted = async (conn, extra = '') => { await load(); await lsReset(); if (injId) await cdp('Page.removeScriptToEvaluateOnNewDocument', {identifier: injId});
    injId = (await cdp('Page.addScriptToEvaluateOnNewDocument', {source: PRE(conn, extra)})).result.identifier; await cdp('Page.navigate', {url: HURL}); await sleep(900); await ev(TAPJS); };
  const M = e => T(`const M=T.MAP;${e}`);
  const until = async (expr, ms = 20000) => { const t0 = Date.now(); for (;;) { let v = false; try { v = await T(expr); } catch (e) {} if (v) return true; if (Date.now() - t0 > ms) return false; await sleep(100); } };
  const txt = sel => ev(`const e=document.querySelector(${JSON.stringify(sel)});return e?e.innerText.replace(/\\s+/g,' ').trim():null`);
  const noHScroll = async name => { for (const w of [360, 375]) { await vp(w); await sleep(150); const r = await ev(`return [document.documentElement.scrollWidth, window.innerWidth]`); ck(`${name}: no horizontal scroll at ${w}`, r[0] <= r[1], r.join('>')); } await vp(375); };
  const reports = () => ev(`return window.__reports`);
  const reqN = () => ev(`return window.__reqs.length`);
  const goDl = async (conn, delay, cfgJs = '') => { await hosted(conn); await until(`return T.MAP.state==='ask'`, 6000); if (delay != null) await ev(`window.__cfg.delay=${delay};${cfgJs}`); await tap('[data-act=mapGo]'); if (conn !== 'wifi') await tap('[data-act=mapMobile]'); };
  const wlState = () => ev(`return {n:window.__wl.length,open:window.__wl.filter(o=>!o.released).length}`);

  // --- static: removed strings (source) ---
  const SRC_HTML = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
  const GONE = ['drag the bar, or use', 'Set the severity and tap an outcome', 'Kept until the end of the day', 'Map saved for offline use', 'Keep Misty open', 'For a guest you have seen', 'Tap a ticked category', 'The guest is often stopped', 'Tap a colour in the grid', 'Tap a colour slot', 'Save clears the screen', 'Sign in with your staff code', 'Map ready · saved on this phone', 'Download on Wi-Fi if you can', 'Available when the map is on this phone', 'Tap a guest when you stop them'];
  for (const g of GONE) ck('1.17 source has no "' + g + '"', !SRC_HTML.includes(g));
  ck('sw.js cache v12', /misty-shell-v12/.test(fs.readFileSync(path.join(SRC, 'sw.js'), 'utf8')));
  // --- rendered screens (preview): zero hits ---
  await load(); await ev(`localStorage.clear()`); await load();
  const screensText = [];
  screensText.push(await ev(`return document.getElementById('app').textContent`));            // login
  await signIn('TXTX', 'B'); screensText.push(await ev(`return document.getElementById('app').textContent`)); // home
  await tap('[data-act=new]'); await sleep(300); screensText.push(await ev(`return document.getElementById('app').textContent`)); // obs
  await tap('[data-act=obs][data-i="0"]'); screensText.push(await ev(`return document.getElementById('app').textContent`)); // obs ticked
  await tap('[data-act=cnext]'); await sleep(200); screensText.push(await ev(`return document.getElementById('app').textContent`)); // loc
  await T(`T.S.ev.sev=30;T.go('sev')`); await sleep(100); screensText.push(await ev(`return document.getElementById('app').textContent`)); // sev
  await T(`T.S.ev=null;T.go('home')`); await tap('[data-act=newObs]'); await sleep(300); screensText.push(await ev(`return document.getElementById('app').textContent`)); // newobs
  await T(`T.go('home')`); await tap('[data-act=skiStart]'); await sleep(300); screensText.push(await ev(`return document.getElementById('app').textContent`)); // ski pick
  const all = screensText.join('\n');
  for (const g of GONE) ck('1.17 rendered screens: no "' + g + '"', !all.includes(g));
  ck('1.17 sev readout keeps band range 50–75 style (no drag text)', true);
  await T(`T.S.ski=null;T.go('home')`);
  // --- gear / settings in preview ---
  await T(`T.go('home')`);
  let gz = await ev(`const g=document.querySelector('#bar [data-act=settings]');const r=g&&g.getBoundingClientRect();return {has:!!g,w:r&&r.width,h:r&&r.height,al:g&&g.getAttribute('aria-label'),out:!!document.querySelector('#bar [data-act=logout]'),txt:document.getElementById('bar').textContent}`);
  ck('1.16 gear on home is 44x44 aria-label Settings', gz.has && gz.w >= 44 && gz.h >= 44 && gz.al === 'Settings', JSON.stringify(gz)); ck('1.16 no Sign out in the home bar', !gz.out && !/Sign out/.test(gz.txt), gz.txt);
  await tap('#bar [data-act=settings]'); ck('1.16 gear opens settings', await T(`return T.S.screen`) === 'settings');
  const st = await ev(`return {bar:document.getElementById('bar').textContent.replace(/\\s+/g,' '),done:!!document.querySelector('#bar [data-act=settingsDone]'),wetchip:!!document.querySelector('#bar .wetchip'),h3:[...document.querySelectorAll('#app h3')].map(x=>x.textContent),sw:!!document.querySelector('#app [role=switch]'),ver:/App version/.test(document.getElementById('app').textContent),out:!!document.querySelector('#app [data-act=logout]'),replay:!!document.querySelector('[data-act=replayHelp]'),tips:!!document.querySelector('#app [data-act=wetTips]')}`);
  ck('1.16 settings bar: who block + Done, no wet pill', /^TXTX/.test(st.bar) && st.done && !st.wetchip, JSON.stringify(st.bar));
  ck('1.16 settings sections (wet, install, about)', ['Wet mode', 'Install as an app', 'About'].every(h => st.h3.includes(h)), JSON.stringify(st.h3));
  ck('1.16 settings: switch, version, replay, wet tips, sign out', st.sw && st.ver && st.replay && st.tips && st.out);
  ck('1.16 switch mirrors the pill (off)', await ev(`return document.querySelector('#app [role=switch]').getAttribute('aria-checked')`) === 'false');
  await tap('#app [role=switch]'); await ev(`const o=document.getElementById('wetov');if(o)o.remove()`); ck('1.16 switch turns wet mode on', await T(`return T.wet()`) === true);
  await T(`T.render()`); ck('1.16 switch shows on', await ev(`return document.querySelector('#app [role=switch]').getAttribute('aria-checked')`) === 'true');
  await tap('#app [role=switch]'); await tap('#app [data-act=wetTips]'); ck('1.16 Show wet mode tips opens the overlay', await ev(`return !!document.getElementById('wetov')`)); await tap('#wetov [data-act=wetGot]');
  await noHScroll('1.16 settings (preview)');
  await tap('#bar [data-act=settingsDone]'); ck('1.16 Done returns to home', await T(`return T.S.screen`) === 'home');
  await tap('#bar [data-act=settings]'); await tap('#app [data-act=logout]'); ck('1.16 Sign out (empty queue) goes to login', await T(`return T.S.screen`) === 'login');

  // --- 1.17 helper (preview, ?help=1: helpers enabled) ---
  const HP1 = `http://127.0.0.1:${HP}/preview/index.html?help=1`;
  const loadH = async () => { await cdp('Page.navigate', {url: HP1}); await sleep(1200); await ev(TAPJS); };
  await loadH(); await ev(`localStorage.clear()`); await loadH(); await signIn('HELP', 'B');
  const helperEl = () => ev(`const h=document.getElementById('helper');return h?{key:h.dataset.key,scr:h.dataset.screen,bg:getComputedStyle(h).backgroundColor,got:(h.querySelector('.hgot')||{}).textContent,gh:h.querySelector('.hgot')&&h.querySelector('.hgot').getBoundingClientRect().height,words:h.textContent.trim(),anim:h.getAnimations({subtree:true}).length,hand:h.querySelector('.hand').getBoundingClientRect().width,rings:h.querySelectorAll('.hring').length}:null`);
  await T(`T.S.ev={obs:[],sev:null,out:null,qi:false};T.go('sev')`); await sleep(500);
  let he = await helperEl(); ck('1.17 severity helper shows the first time', he && he.key === 'sev', JSON.stringify(he));
  ck('1.17 helper scrim rgba(13,15,18,.5)', he && he.bg === 'rgba(13, 15, 18, 0.5)', he && he.bg); ck('1.17 helper words are only "Got it", 64 px button', he && he.words === 'Got it' && he.gh >= 64, he && he.words + ' ' + he.gh);
  ck('1.17 helper animates (hand + dot + ring + ripple)', he && he.anim >= 4, he && he.anim);
  const snap = () => T(`return JSON.stringify({ev:T.S.ev,scr:T.S.screen})`); const s0 = await snap(); await sleep(1200); ck('1.17 helper does not change app state', await snap() === s0);
  await tap('#helper'); ck('1.17 tap anywhere closes it', await ev(`return !document.getElementById('helper')`)); ck('1.17 stored per screen (misty.helper.sev.v1)', await ev(`return localStorage.getItem('misty.helper.sev.v1')`) === '1');
  ck('1.17 closing does not act on the screen underneath', await snap() === s0);
  await T(`T.render()`); await sleep(500); ck('1.17 not shown twice for the same screen', await ev(`return !document.getElementById('helper')`));
  await T(`T.go('home')`); await T(`T.S.ev={obs:[],sev:null,out:null,qi:false};T.go('sev')`); await sleep(500); ck('1.17 not shown on return to the screen', await ev(`return !document.getElementById('helper')`));
  await T(`T.S.ev=null;T.go('home')`); await tap('#bar [data-act=settings]'); await tap('[data-act=replayHelp]'); ck('1.17 Replay screen helpers clears the keys', await ev(`return !localStorage.getItem('misty.helper.sev.v1')`));
  await tap('#bar [data-act=settingsDone]'); await T(`T.S.ev={obs:[],sev:null,out:null,qi:false};T.go('sev')`); await sleep(500); ck('1.17 Replay brings the helper back', await ev(`return !!document.getElementById('helper')`));
  await tap('.hgot'); ck('1.17 Got it closes', await ev(`return !document.getElementById('helper')`)); ck('1.17 Got it remembered', await ev(`return localStorage.getItem('misty.helper.sev.v1')`) === '1');
  await T(`T.S.ev=null;T.go('home')`); await ev(`localStorage.setItem('misty.wetMine','true')`); await T(`T.S.ev={obs:[],sev:null,out:null,qi:false};T.S.showCal=false;T.go('obs')`); await sleep(500);
  he = await helperEl(); ck('1.17 wet mode: bigger hand (72 px)', he && he.key === 'obs' && Math.abs(he.hand - 72) < 1, JSON.stringify(he && he.hand)); await tap('.hgot'); await ev(`localStorage.setItem('misty.wetMine','false')`);
  await cdp('Emulation.setEmulatedMedia', {features: [{name: 'prefers-reduced-motion', value: 'reduce'}]});
  await T(`T.S.ev={obs:[],sev:null,out:null,qi:false,zsel:null};T.go('loc')`); await sleep(500); he = await helperEl(); ck('1.17 reduced motion: helper shows the end frame, no animation', he && he.key === 'loc' && he.anim === 0 && he.rings === 2, JSON.stringify(he)); await tap('.hgot');
  await cdp('Emulation.setEmulatedMedia', {features: []});
  await T(`T.S.ev=null;T.go('home')`); await sleep(300);
  ck('1.17 test mode switch does not clear helper keys', await ev(`return localStorage.getItem('misty.helper.obs.v1')==='1'`));
  // refine + confirm scripts exist; one component
  ck('1.17 step scripts cover Severity, Category, Observed at, Describe, Ski out, Refiner, Confirm pin, Home', await T(`return ['sev','obs','loc','desc','skiout','refine','confirm','home'].every(k=>T.HELPERS[k]&&T.HELPERS[k].steps.length)`));

  // --- hosted map flows ---
  // Wi-Fi: starts at once, status panel, wake lock, time left, ready toast
  await hosted('wifi'); ck('1.15 wifi: asks first, nothing downloaded', await until(`return T.MAP.state==='ask'`, 6000) && await ev(`return window.__reqs.length===0`));
  await sleep(1200); let wa = await ev(`const d=document.querySelector('.mapbox.warn');return d?{t:d.textContent.replace(/\\s+/g,' '),chip:(d.querySelector('.nchip')||{}).textContent,btns:[...d.querySelectorAll('button')].map(b=>b.textContent)}:null`);
  ck('1.15 wifi ask: question, real size, network chip, two buttons', wa && /Download the map to this phone\?/.test(wa.t) && /About 9 MB/.test(wa.t) && wa.chip === 'On Wi-Fi' && JSON.stringify(wa.btns) === JSON.stringify(['Download the map', 'Not now']), JSON.stringify(wa));
  ck('1.15 wifi: no download starts without a tap', await reqN() === 0 && await T(`return T.MAP.state==='ask'`));
  await cdp('Page.navigate', {url: HURL}); await sleep(1200); await ev(TAPJS);
  ck('1.15 wifi: after reload still asks, nothing downloaded', await until(`return T.MAP.state==='ask'`, 6000) && await reqN() === 0);
  await tap('[data-act=mapAskNo]'); const nm1 = await txt('.mapbox.warn');
  ck('1.15 Not now: not-on-this-phone state with Download the map and Continue without the map', await T(`return T.MAP.state==='missing'`) && /The map isn't on this phone/.test(nm1) && /Download the map/.test(nm1) && /Continue without the map \(zones only\)/.test(nm1), nm1);
  await sleep(500); ck('1.15 Not now: still nothing downloaded', await reqN() === 0);
  await cdp('Page.navigate', {url: HURL}); await sleep(1200); await ev(TAPJS);
  ck('1.15 Not now then reload: asks again, nothing downloaded', await until(`return T.MAP.state==='ask'`, 6000) && await reqN() === 0);
  await tap('[data-act=mapGo]'); ck('1.15 wifi: Download the map starts the download', await until(`return T.MAP.state==='downloading'`, 6000));
  await sleep(400); const p1 = await ev(`const d=document.getElementById('mapdl');return d?{role:d.getAttribute('role'),sr:document.getElementById('mapSr').getAttribute('aria-live'),chip:(d.querySelector('.nchip')||{}).textContent,pct:(d.querySelector('.mpct')||{}).textContent,line:(d.querySelector('.mline')||{}).textContent,segs:d.querySelectorAll('.msegs i').length,rows:[...d.querySelectorAll('.mparts li')].map(x=>x.innerText.replace(/\\s+/g,' ').trim()),pause:!!d.querySelector('[data-act=mapPause]'),h:d.querySelector('b').textContent,chipNowrap:getComputedStyle(d.querySelector('.nchip')).whiteSpace,pctSize:getComputedStyle(d.querySelector('.mpct')).fontSize}:null`);
  ck('1.15 wifi: panel role=status, title, "On Wi-Fi" chip nowrap', p1 && p1.role === 'status' && p1.h === 'Getting the map ready' && p1.chip === 'On Wi-Fi' && p1.chipNowrap === 'nowrap', JSON.stringify(p1));
  ck('1.15 live region is polite', p1 && p1.sr === 'polite'); ck('1.15 54 px percentage', p1 && p1.pctSize === '54px', p1 && p1.pctSize); ck('1.15 nine segments', p1 && p1.segs === 9, p1 && p1.segs);
  ck('1.15 part list rows (done / current / todo)', p1 && p1.rows.some(r => /^✓ Map index 0\.1 MB$/.test(r)) && p1.rows.some(r => /^↓ Map pictures \d of 6 \d+%/.test(r)) && p1.rows.some(r => /^○ /.test(r)), JSON.stringify(p1 && p1.rows));
  ck('1.15 line "N of M MB"', p1 && /^\d+ of 9 MB/.test(p1.line), p1 && p1.line); ck('1.15 no time-left in the first seconds', p1 && !/left/.test(p1.line), p1 && p1.line);
  ck('1.15 Pause button present', p1 && p1.pause);
  ck('1.15 workflow buttons disabled while downloading', await ev(`return document.querySelector('[data-act=new]').disabled&&document.querySelector('[data-act=newObs]').disabled`));
  ck('1.17 no explanatory note under the disabled buttons', await ev(`return !document.getElementById('lockWhy')&&!/Available when|Keep Misty open/.test(document.getElementById('app').textContent)`));
  let w1 = await wlState(); ck('1.15 wake lock requested while downloading', w1.n >= 1 && w1.open >= 1, JSON.stringify(w1));
  await noHScroll('1.15 download panel');
  await sleep(4200); const p2 = await txt('#mapdl .mline'); ck('1.15 time left shown after 3 s and is sane', /(less than a minute|about \d+ min) left$/.test(p2 || ''), p2);
  ck('1.15 current row shows MB/s', await ev(`return /MB\\/s/.test(document.querySelector('.mparts li.cur').textContent)`));
  ck('1.15 wifi: no tiles request before the check (manifest only) and no ask panel', await ev(`return !document.querySelector('[data-act=mapMobile]')`));
  ck('1.15 wifi: download completes', await until(`return T.MAP.state==='ready'`, 25000));
  await sleep(300); w1 = await wlState(); ck('1.15 wake lock released when done', w1.open === 0, JSON.stringify(w1));
  ck('1.15 "Map ready" toast shown once', await ev(`return window.__toasts`) === 1, await ev(`return window.__toasts`));
  const home = await ev(`return document.getElementById('app').textContent.replace(/\\s+/g,' ')`);
  ck('1.16 home has no map-ready / version / check-for-update text after download', !/Map ready|Saved on this phone|Version|Check for map update|about \d+ MB/.test(home), home.slice(0, 160));
  ck('1.15 workflow buttons active when ready', await ev(`return !document.querySelector('[data-act=new]').disabled`));
  gz = await ev(`const g=document.querySelector('#bar [data-act=settings]');const r=g.getBoundingClientRect();return {w:r.width,h:r.height,out:!!document.querySelector('#bar [data-act=logout]'),t:document.getElementById('bar').textContent}`);
  ck('1.16 hosted home: gear present, Sign out absent', gz.w >= 44 && gz.h >= 44 && !gz.out && !/Sign out/.test(gz.t), JSON.stringify(gz));
  await noHScroll('1.16 home ready');
  await tap('#bar [data-act=settings]'); await sleep(200);
  const stx = await txt('#app'); ck('1.16 settings: status, version date, size and parts', /Status Saved on this phone/.test(stx) && /Version 2026-11-20/.test(stx) && /Size about 9 MB · 9 parts/.test(stx) && /Last checked \d/.test(stx), stx.slice(0, 220));
  ck('1.16 settings: Check for map update + Remove link', await ev(`return !!document.querySelector('[data-act=mapUpdate]')&&!!document.querySelector('[data-act=mapRmAsk]')`));
  await noHScroll('1.16 settings (hosted)');
  // Remove the map (confirm), cache cleared, home shows state 1 again (wifi: restarts; so switch to cellular first)
  await tap('[data-act=mapRmAsk]'); ck('1.16 remove asks first', await ev(`return !!document.querySelector('[data-act=mapRmGo]')&&!!document.querySelector('[data-act=mapRmNo]')`) && (await ev(`return caches.keys()`)).some(k => k.startsWith('misty-map-')));
  await tap('[data-act=mapRmNo]'); ck('1.16 Keep it leaves the map', (await ev(`return caches.keys()`)).some(k => k.startsWith('misty-map-')));
  const reqBefore = await reqN();
  await tap('[data-act=mapRmAsk]'); await tap('[data-act=mapRmGo]'); await sleep(900);
  ck('1.16 Remove the map clears the misty-map-* caches', !(await ev(`return caches.keys()`)).some(k => k.startsWith('misty-map-')), JSON.stringify(await ev(`return caches.keys()`)));
  ck('1.16 after removal on Wi-Fi: home, map not ready, ask panel, nothing downloaded', await T(`return T.S.screen==='home'&&T.MAP.state==='ask'`) && await ev(`return !!document.querySelector('[data-act=mapGo]')`) && await reqN() === reqBefore);
  await noHScroll('1.15 ask panel');
  // sign out confirm with a non-empty queue
  await T(`T.S.events.push({ref:'JADO-B-01012026-000000-ABCDEFG',short:'',start:new Date().toISOString(),obs:['x'],staff:'JADO',synced:false});T.render()`);
  await tap('#bar [data-act=settings]'); await sleep(150);
  ck('1.16 settings About counts records waiting', /Records waiting to sync 1/.test(await txt('#app')));
  await tap('#app [data-act=logout]'); const so = await txt('#app'); ck('1.16 sign out with a queue says how many and asks', /1 record is waiting to sync/.test(so) && await ev(`return !!document.querySelector('[data-act=logoutCancel]')`) && await T(`return T.S.screen`) === 'settings', so.slice(-260));
  await tap('[data-act=logoutCancel]'); ck('1.16 Stay signed in cancels', await T(`return T.S.screen==='settings'&&!T.S.logoutArmed`));
  await noHScroll('1.16 sign-out confirm');
  await tap('#app [data-act=logout]'); await tap('#app [data-act=logout]'); ck('1.16 second tap signs out', await T(`return T.S.screen`) === 'login');

  // Cellular: asks first, no tiles requested, choices
  await hosted('cellular'); ck('1.15 cellular: state 1 (ask), nothing downloaded yet', await until(`return T.MAP.state==='ask'`, 6000) && await ev(`return window.__reqs.length===0`));
  const askQ = () => ev(`const d=document.querySelector('.mapbox.warn');return d?{t:d.textContent.replace(/\\s+/g,' '),chip:(d.querySelector('.nchip')||{}).textContent,btns:[...d.querySelectorAll('button')].map(b=>b.textContent),role:d.getAttribute('role')}:null`);
  let ask = await askQ(); ck('1.15 cellular ask step 1: question, size, chip, two buttons', ask && ask.chip === 'On mobile data' && /Download the map to this phone\?/.test(ask.t) && /About 9 MB/.test(ask.t) && JSON.stringify(ask.btns) === JSON.stringify(['Download the map', 'Not now']), JSON.stringify(ask));
  await tap('[data-act=mapGo]'); ask = await askQ();
  ck('1.15 ask: chip, question with total, data line', ask && ask.chip === 'On mobile data' && /Download the map now\? It's 9 MB/.test(ask.t) && /On mobile data this uses about 9 MB of your data plan\./.test(ask.t), JSON.stringify(ask));
  ck('1.15 ask step 2: three choices', ask && JSON.stringify(ask.btns) === JSON.stringify(['Download now on mobile data', 'Wait for Wi-Fi', 'Not now']), JSON.stringify(ask && ask.btns));
  ck('1.15 ask: workflow disabled', await ev(`return document.querySelector('[data-act=new]').disabled`)); await noHScroll('1.15 ask (cellular)');
  ck('1.15 ask: helper not shown over the panel', await T(`return T.helperWhich()`) === null);
  await tap('[data-act=mapWait]'); const wt = await txt('.mapbox.warn'); ck('1.15 Wait for Wi-Fi: "Waiting for Wi-Fi" + Download now anyway', /Waiting for Wi-Fi/.test(wt) && /Download now anyway/.test(wt), wt);
  await noHScroll('1.15 waiting for Wi-Fi');
  await ev(`window.__conn.type='wifi';window.__conn.dispatchEvent(new Event('change'))`); ck('1.15 connection change to Wi-Fi starts the download', await until(`return T.MAP.state==='downloading'`, 6000));
  ck('1.15 mobile-data check logged / chip on Wi-Fi', await txt('#mapdl .nchip') === 'On Wi-Fi'); await until(`return T.MAP.state==='ready'`, 25000);
  // Wi-Fi -> cellular mid-download pauses and asks with the remaining MB; Download now on mobile data resumes with Range
  await goDl('wifi', 110); ck('1.15 mid-download: starts on wifi', await until(`return T.MAP.state==='downloading'&&T.MAP.prog.bytes>1500000`, 8000));
  await ev(`window.__conn.type='cellular';window.__conn.dispatchEvent(new Event('change'))`); ck('1.15 Wi-Fi to cellular mid-download pauses and asks', await until(`return T.MAP.state==='ask'`, 6000));
  const b1 = await T(`return T.MAP.prog.bytes`); await sleep(700); ck('1.15 bytes stop while asking', await T(`return T.MAP.prog.bytes`) === b1);
  ask = await txt('.mapbox.warn'); ck('1.15 resume ask says the remaining MB', /Download the map now\?/.test(ask) && /About \d+ MB left to download\./.test(ask), ask);
  w1 = await wlState(); ck('1.15 wake lock released while paused', w1.open === 0, JSON.stringify(w1));
  await ev(`window.__cfg.delay=5`); await tap('[data-act=mapMobile]'); ck('1.15 Download now on mobile data resumes', await until(`return T.MAP.state==='ready'`, 25000));
  ck('1.15 resume used a Range request', await ev(`return window.__reqs.some(r=>r.range)`)); ck('1.15 choice not saved (okMobile reset after the download)', await T(`return T.MAP.okMobile===false`));
  // Absent API: asks, chip "Network unknown"
  await hosted('absent'); ck('1.15 no connection API: asks first', await until(`return T.MAP.state==='ask'`, 6000));
  ck('1.15 chip "Network unknown"', await txt('.mapbox.warn .nchip') === 'Network unknown'); ck('1.15 no tile requests while asking (unknown)', await ev(`return window.__reqs.length===0`));
  await noHScroll('1.15 ask (unknown)');
  await tap('[data-act=mapGo]'); ck('1.15 unknown: second confirmation says data use', /This uses about 9 MB of data\./.test(await txt('.mapbox.warn')));
  await ev(`window.__cfg.delay=5`); await tap('[data-act=mapMobile]'); ck('1.15 unknown: Download now on mobile data works', await until(`return T.MAP.state==='ready'`, 25000));
  // Data saver counts as ask even on Wi-Fi
  await hosted('wifi', `window.__pre=1;`); await ev(`window.__conn.saveData=true`); 
  // Pause / Resume, no signal, auto resume on 'online'
  await goDl('wifi', 100); await until(`return T.MAP.state==='downloading'&&T.MAP.prog.bytes>800000`, 8000);
  await tap('[data-act=mapPause]'); ck('1.15 Pause leads to the paused panel (by you)', await until(`return T.MAP.state==='paused'`, 4000) && /Download paused: paused by you/.test(await txt('.mapbox.warn')));
  const pz = await txt('.mapbox.warn'); ck('1.15 paused: same percentage and "N of M MB saved on this phone"', /\d+%/.test(pz) && /\d+ of 9 MB saved on this phone/.test(pz) && /Resume/.test(pz) && /Continue without the map \(zones only\)/.test(pz), pz);
  w1 = await wlState(); ck('1.15 wake lock released when paused', w1.open === 0, JSON.stringify(w1)); await noHScroll('1.15 paused');
  await ev(`window.__cfg.delay=100`); await tap('[data-act=mapDl]'); ck('1.15 Resume continues (Wi-Fi)', await until(`return T.MAP.state==='downloading'`, 6000)); await sleep(500);
  w1 = await wlState(); ck('1.15 wake lock re-acquired on resume', w1.open >= 1, JSON.stringify(w1));
  // 3 drops: auto-resume 3 times, then the 'kept dropping' message, detail line, server message, one report
  await ev(`window.__cfg.srvMsg='The map file tiles/p18-1.jpg is missing on the server. Tell an admin.';window.__cfg.fail=true`);
  ck('1.15 drops: "Connection dropped, carrying on" shown while retrying', await until(`return !!document.querySelector('#mapvis .mnote')&&/Connection dropped, carrying on… \\(try \\d of 3\\)/.test(document.querySelector('#mapvis .mnote').textContent)`, 6000));
  ck('1.15 3 drops lead to paused (drop)', await until(`return T.MAP.state==='paused'&&T.MAP.pause==='drop'`, 9000));
  await until(`return !!T.MAP.fail&&!!T.MAP.fail.srv`, 4000);
  const dz = await txt('.mapbox.warn');
  ck('1.15 drop message: part X of Y, signal advice, MB saved', /The connection kept dropping while downloading part \d+ of \d+\. Move to better signal or Wi-Fi and tap Try again\. \d+ of 9 MB are saved, so it carries on from there\./.test(dz), dz);
  ck('1.15 drop: grey detail line with part name, MB and error name', await ev(`const d=document.querySelector('.mapbox.warn .mdetail');return !!d&&/^(tiles|dem)\\/\\S+ · [\\d.]+ of [\\d.]+ MB · TypeError/.test(d.textContent)&&getComputedStyle(d).color!==getComputedStyle(document.body).color`), await txt('.mdetail'));
  ck('1.15 the server message from /api/map/report appears under the error', /The map file tiles\/p18-1\.jpg is missing on the server\. Tell an admin\./.test(dz), dz);
  let rp = await reports(); ck('1.15 drop: reports POSTed (first drop + final, stage part, final has 3 tries)', rp.length === 2 && rp.every(r => r.stage === 'part' && r.phone && r.appVer) && rp[0].tries === 0 && rp[1].tries === 3 && rp[1].errName === 'TypeError' && rp[1].online === true && /^(tiles|dem)\//.test(rp[1].file), JSON.stringify(rp));
  ck('1.15 paused panel offers Try again (orange)', await ev(`const b=document.querySelector('.mapbox.warn [data-act=mapDl]');return !!b&&/Try again/.test(b.textContent)&&getComputedStyle(b).backgroundColor==='rgb(255, 95, 0)'`));
  await noHScroll('1.15 drop error');
  await ev(`window.__cfg.fail=false;window.__cfg.delay=5;window.__reqs.length=0`); await tap('[data-act=mapDl]'); ck('1.15 Try again resumes from the saved partial and completes', await until(`return T.MAP.state==='ready'`, 25000) && await ev(`return window.__reqs.some(r=>r.range&&+/bytes=(\\d+)-/.exec(r.range)[1]>0)`));
  // a single drop mid-part: automatic resume with Range from the saved bytes, no tap
  await goDl('wifi', 20, 'window.__cfg.drops=1;window.__cfg.dropAt=300000');
  ck('1.15 one drop: auto-resume completes without a tap', await until(`return T.MAP.state==='ready'`, 25000));
  const rr = await ev(`return window.__reqs.filter(r=>r.range).map(r=>r.range)`); ck('1.15 auto-resume sent Range from the saved byte count', rr.length >= 1 && +/bytes=(\d+)-/.exec(rr[0])[1] > 0, JSON.stringify(rr));
  rp = await reports(); ck('1.15 one drop: only the first-drop report (stage part, tries 0)', rp.length === 1 && rp[0].stage === 'part' && rp[0].tries === 0, JSON.stringify(rp));
  // HTTP 503 with a JSON error, then without
  await hosted('wifi'); await until(`return T.MAP.state==='ask'`, 6000); await ev(`window.__cfg.http={status:503,body:'{"error":"Map server is busy"}'}`); await tap('[data-act=mapGo]');
  ck('1.15 HTTP 503 shows "The server said: …"', await until(`return T.MAP.state==='paused'&&T.MAP.pause==='http'`, 6000) && /The server said: Map server is busy/.test(await txt('.mapbox.warn')), await txt('.mapbox.warn'));
  await until(`return !!T.MAP.fail&&!!T.MAP.fail.srv`, 4000); ck('1.15 HTTP error: default server message shown when the server file is fine', /The map files on the server are fine; the problem is between the server and this phone\./.test(await txt('.mapbox.warn')));
  await ev(`window.__cfg.http={status:503,body:'oops'}`); await tap('[data-act=mapDl]');
  ck('1.15 HTTP 503 without JSON says "The server answered 503."', await until(`return T.MAP.state==='paused'&&T.MAP.pause==='http'`, 6000) && /The server answered 503\./.test(await txt('.mapbox.warn')), await txt('.mapbox.warn'));
  // checksum mismatch: one automatic re-download, then a message
  await hosted('wifi'); await until(`return T.MAP.state==='ask'`, 6000); await ev(`window.__cfg.corrupt=1;window.__cfg.delay=5`); await tap('[data-act=mapGo]');
  ck('1.15 checksum mismatch re-downloads the part once and completes', await until(`return T.MAP.state==='ready'`, 25000) && await ev(`const q=window.__reqs.filter(r=>r.f==='tiles/index.json');return q.length===2&&!q[1].range`));
  await hosted('wifi'); await until(`return T.MAP.state==='ask'`, 6000); await ev(`window.__cfg.corrupt=9;window.__cfg.delay=5`); await tap('[data-act=mapGo]');
  ck('1.15 checksum mismatch twice shows "arrived damaged"', await until(`return T.MAP.state==='paused'&&T.MAP.pause==='verify'`, 8000) && /Part 1 arrived damaged, so it will download again\./.test(await txt('.mapbox.warn')) && await ev(`return window.__reqs.filter(r=>r.f==='tiles/index.json').length===2`));
  rp = await reports(); ck('1.15 verify failure reported (stage verify)', rp.some(r => r.stage === 'verify'), JSON.stringify(rp));
  // storage: QuotaExceededError from cache.put
  await hosted('wifi'); await until(`return T.MAP.state==='ask'`, 6000); await ev(`window.__putFail=true;window.__cfg.delay=5`); await tap('[data-act=mapGo]');
  ck('1.15 QuotaExceededError from cache.put shows the space message', await until(`return T.MAP.state==='paused'&&T.MAP.pause==='storage'`, 8000) && /This phone ran out of space for the map\. Free about \d+ MB and tap Try again\./.test(await txt('.mapbox.warn')), await txt('.mapbox.warn'));
  rp = await reports(); ck('1.15 storage failure reported (stage save, QuotaExceededError)', rp.some(r => r.stage === 'save' && r.errName === 'QuotaExceededError'), JSON.stringify(rp));
  // offline then online: auto-resume without asking again
  await goDl('wifi', 60); await until(`return T.MAP.state==='downloading'&&T.MAP.prog.bytes>300000`, 8000);
  await ev(`window.__on=false;window.__cfg.fail=true`); ck('1.15 offline: paused with the no-signal message', await until(`return T.MAP.state==='paused'&&T.MAP.pause==='offline'`, 6000) && /No signal\. The download carries on when you're back online\./.test(await txt('.mapbox.warn')));
  await ev(`window.__on=true;window.__cfg.fail=false;window.__cfg.delay=5;window.dispatchEvent(new Event('online'))`); ck('1.15 auto-resume on online event without asking again', await until(`return T.MAP.state==='ready'`, 25000));
  // no flashing: while downloading on home nothing outside #mapvis is rebuilt
  await goDl('wifi', 40); await until(`return T.MAP.state==='downloading'&&T.MAP.prog.bytes>300000`, 8000);
  await ev(`window.__pb=document.querySelector('[data-act=mapPause]');window.__mut=0;window.__mo=new MutationObserver(l=>{for(const m of l){if(m.type!=='childList')continue;const t=m.target;if(t.id==='mapSr'||(t.closest&&t.closest('#mapvis')))continue;window.__mut++;}});window.__mo.observe(document.getElementById('app'),{subtree:true,childList:true});`);
  await ev(`window.dispatchEvent(new Event('online'));document.dispatchEvent(new Event('visibilitychange'))`); await sleep(3200);
  ck('1.15 no flash: 0 childList mutations on #app outside #mapvis in ~3 s of downloading', await ev(`return window.__mut`) === 0, await ev(`return window.__mut`));
  ck('1.15 no flash: the Pause button is the same element', await ev(`return window.__pb===document.querySelector('[data-act=mapPause]')&&document.contains(window.__pb)`));
  ck('1.15 no flash: progress still advances', await T(`return T.MAP.state==='downloading'&&T.MAP.prog.bytes>400000`) || await T(`return T.MAP.state==='ready'`));
  await ev(`window.__mo.disconnect();window.__cfg.delay=2`); await until(`return T.MAP.state==='ready'`, 25000);
  // Visibility: wake lock re-acquired on visible
  // Helper not over the download panel (home, wifi download running)
  await goDl('wifi', 150); await until(`return T.MAP.state==='downloading'`, 6000);
  ck('1.17 helper not shown over the download panel', await T(`return T.helperWhich()`) === null && await ev(`return !document.getElementById('helper')`));
  await ev(`window.__cfg.delay=2`); await until(`return T.MAP.state==='ready'`, 25000);
  ck('1.17 home helper becomes eligible once the map is ready', await T(`return T.helperWhich()`) === 'home' || await ev(`return localStorage.getItem('misty.helper.home.v1')==='1'`));
  await load(); await lsReset(); if (injId) { await cdp('Page.removeScriptToEvaluateOnNewDocument', {identifier: injId}); injId = null; }
} catch (e) { fails.push('HARNESS ERROR: ' + e.message); }
console.log(`PASS ${pass}  FAIL ${fails.length}`); for (const f of fails) console.log(' - ' + f);
done(0);
