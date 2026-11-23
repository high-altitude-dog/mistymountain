// Headless CDP test for the staff app (preview mode). Usage: node staff113.mjs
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
html = html.slice(0, i) + 'window.__T={S,go,ACT,wet,render,get cmap(){return cmap}};\n' + html.slice(i);
html = html.replace('<head>', "<head><script>try{if(!/help=1/.test(location.search))for(const k of ['sev','obs','loc','desc','skiout','refine','confirm','home'])localStorage.setItem('misty.helper.'+k+'.v1','1')}catch(e){}</script>");
fs.writeFileSync(path.join(PREV, 'index.html'), html);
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
} catch (e) { fails.push('HARNESS ERROR: ' + e.message); }
console.log(`PASS ${pass}  FAIL ${fails.length}`); for (const f of fails) console.log(' - ' + f);
done(0);
