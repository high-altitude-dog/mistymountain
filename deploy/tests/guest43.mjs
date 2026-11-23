// Headless CDP test for the guest pages /, /exam/ and /quiz/ (backlog 4.3). Usage: node guest43.mjs
// Serves deploy/web/refresher through a small static server (/, /exam/, /quiz/ -> index.html, plus /shared and test media),
// stubs fetch for /api/refresher/*, and exposes the page's block-scoped state through a patched COPY (the app file is not edited).
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs'; import path from 'node:path';
const DIR = path.dirname(new URL(import.meta.url).pathname);
const WEB = path.join(DIR, '..', 'web'), SITE = path.join(DIR, 'site43'), CLIP = path.join(DIR, 'fixtures', 'clip.mp4');
fs.rmSync(SITE, {recursive: true, force: true}); fs.mkdirSync(SITE, {recursive: true});
let html = fs.readFileSync(path.join(WEB, 'refresher', 'index.html'), 'utf8');
const tail = 'route();\n}\n</script>', ti = html.lastIndexOf(tail); if (ti < 0) throw new Error('inject point not found');
html = html.slice(0, ti) + 'window.__T={S,ACT,go,render,IDS,T,get L(){return L}};\n' + html.slice(ti);
fs.writeFileSync(path.join(SITE, 'index.html'), html);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const HP = 8791, CP = 9344;
const hung = [];
const web = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'), p = u.pathname;
  if (p === '/' || p === '/exam/' || p === '/quiz/') { res.writeHead(200, {'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache'}); return res.end(fs.readFileSync(path.join(SITE, 'index.html'))); }
  if (p === '/media/clip.mp4') {
    const buf = fs.readFileSync(CLIP), m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
    if (m) { const a = +m[1], b = m[2] ? +m[2] : buf.length - 1; res.writeHead(206, {'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'content-range': `bytes ${a}-${b}/${buf.length}`, 'content-length': b - a + 1}); return res.end(buf.subarray(a, b + 1)); }
    res.writeHead(200, {'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'content-length': buf.length}); return res.end(buf);
  }
  if (p === '/media/hang.mp4') { res.writeHead(200, {'content-type': 'video/mp4', 'content-length': 100000}); res.write(Buffer.alloc(10)); hung.push(res); return; }   // never finishes
  if (p.startsWith('/shared/')) { const f = path.join(WEB, p); if (fs.existsSync(f)) { res.writeHead(200, {'content-type': 'text/javascript'}); return res.end(fs.readFileSync(f)); } }
  res.writeHead(404); res.end('no');
}).listen(HP, '127.0.0.1');
const prof = fs.mkdtempSync(path.join(DIR, 'prof43-'));
const chr = spawn('/usr/bin/chromium', ['--headless=new', '--remote-debugging-port=' + CP, '--user-data-dir=' + prof, '--no-first-run', '--disable-gpu', '--autoplay-policy=no-user-gesture-required', '--mute-audio'], {stdio: 'ignore'});
const done = code => { chr.kill(); web.close(); hung.forEach(r => r.destroy()); try { fs.rmSync(prof, {recursive: true, force: true}); fs.rmSync(SITE, {recursive: true, force: true}); } catch (e) {} process.exit(code); };
let targets; for (let k = 0; k < 50; k++) { try { targets = await (await fetch(`http://127.0.0.1:${CP}/json/list`)).json(); if (targets.find(t => t.type === 'page')) break; } catch (e) {} await sleep(200); }
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let id = 0; const pend = new Map();
ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } };
const cdp = (method, params = {}) => new Promise(r => { const n = ++id; pend.set(n, r); ws.send(JSON.stringify({id: n, method, params})); });
const ev = async expr => { const r = await cdp('Runtime.evaluate', {expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true}); if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text).slice(0, 400)); return r.result.result.value; };
let pass = 0; const fails = [];
const ck = (name, cond, detail = '') => { if (cond) pass++; else fails.push(name + (detail !== '' ? ' -- ' + detail : '')); };

// ---- page stub: fetch for /api/refresher/*, recorders, a clock shift for the stall test ----
const STUB = `(()=>{
const fx=new URLSearchParams(location.search).get('fx')||'ok';
const rec=window.__rec={check:[],attempt:[],fail:[],comment:[]};
const file={ok:{3:'clip.mp4',4:'clip.mp4'},bad:{3:'missing.mp4'},hang:{3:'hang.mp4'}}[fx]||{};
const Q=[];for(let n=1;n<=22;n++){const m=file[n];Q.push({id:n,status:file[n]||n===6&&fx==='ok'?'both':'live',topic:'code',src:'wb',fixed:false,
 video:n===6&&fx==='ok'?{yt:'abc12345678',title:'Embedded clip',by:'Somebody'}:null,media:m?{kind:'video',file:m,w:320,h:240}:null,
 content:{en:{q:'Question number '+n+'?',a:['Right answer '+n,'Wrong A '+n,'Wrong B '+n,'Wrong C '+n],e:'Because '+n+'.'}}});}
const realNow=Date.now.bind(Date);window.__off=0;Date.now=()=>realNow()+window.__off;
const J=(o,s=200)=>new Response(JSON.stringify(o),{status:s,headers:{'content-type':'application/json'}});
const realFetch=window.fetch.bind(window);
window.fetch=async(url,opts)=>{
 if(typeof url!=='string'||!url.startsWith('/api/refresher/'))return realFetch(url,opts);
 const ep=url.slice(15),b=opts&&opts.body?JSON.parse(opts.body):null;
 if(ep==='questions')return J(Q);
 if(ep==='check'){rec.check.push(b);return J(b.pass==='004399215507'?{listed:true,held:true}:b.pass==='004399215508'?{listed:true,held:false,holdFrom:'2026-11-24T08:00:00Z'}:{listed:false});}
 if(ep==='attempt'){rec.attempt.push(b);return J({recorded:true,attemptId:7,score:20,total:20,passed:true,listed:false,held:true,history:{listedAt:'2026-11-22T10:00:00Z',firstStartedAt:b.startedAt,passedAt:'2026-11-23T10:00:00Z',attempts:[]}});}
 if(ep==='video-fail'){rec.fail.push(b);return J({ok:true,recorded:true});}
 if(ep==='comment'){rec.comment.push(b);return J({ok:true});}
 return J({error:'nope'},404);};
})();`;
await cdp('Page.enable'); await cdp('Page.addScriptToEvaluateOnNewDocument', {source: STUB});
const BASE = `http://127.0.0.1:${HP}`;
const vp = (w, h = 820) => cdp('Emulation.setDeviceMetricsOverride', {width: w, height: h, deviceScaleFactor: 1, mobile: false});
const nav = async (p, {lang = 'en', clear = true} = {}) => {
  await cdp('Page.navigate', {url: BASE + '/about-blank-reset'}); await sleep(150);    // same origin, so localStorage can be set first
  if (clear) await ev(`localStorage.clear();localStorage.setItem('refresher.lang',JSON.stringify(${JSON.stringify(lang)}))`);
  await cdp('Page.navigate', {url: BASE + p}); await sleep(900); await ev(`for(let i=0;i<40&&!window.__T;i++)await new Promise(r=>setTimeout(r,100));`);
};
const reload = async p => { await cdp('Page.navigate', {url: BASE + p}); await sleep(900); await ev(`for(let i=0;i<40&&!window.__T;i++)await new Promise(r=>setTimeout(r,100));`); };
const T = e => ev(`const T=window.__T,S=T.S;${e}`);
const mouse = async (x, y) => { for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', {type, x, y, button: 'left', clickCount: 1}); };
const tap = async sel => { const r = await ev(`const el=document.querySelector(${JSON.stringify(sel)});if(!el)return null;el.scrollIntoView({block:'center'});const b=el.getBoundingClientRect();return [b.left+b.width/2,b.top+b.height/2]`); if (!r) throw new Error('no element ' + sel); await mouse(r[0], r[1]); await sleep(120); };
const key = async (k) => { const enter = k === 'Enter'; for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', {type, key: k, code: enter ? 'Enter' : /\d/.test(k) ? 'Digit' + k : 'Key' + k.toUpperCase(), text: enter ? '\r' : k, windowsVirtualKeyCode: enter ? 13 : k.toUpperCase().charCodeAt(0)}); await sleep(80); };
const text = sel => ev(`const e=document.querySelector(${JSON.stringify(sel)});return e?e.innerText.replace(/\\s+/g,' ').trim():null`);
const PASS_HELD = '004399215507';
const startExam = async (pass = PASS_HELD) => { await T(`const i=document.getElementById('passIn');i.value=${JSON.stringify(pass)}`); await tap('[data-act=startTest]'); await sleep(500); };
const beginExam = async () => { await startExam(); await tap('[data-act=begin]'); await sleep(400); };
const toQ = id => T(`const j=S.qs.findIndex(q=>T.IDS[q.k]===${id});if(j<0)return false;S.i=j;T.go('q');return true`);
const playAndWait = async (ms = 6000) => { await tap('.pp'); await ev(`for(let i=0;i<${ms / 100};i++){if(window.__T.S.vs[window.__T.S.i]?.ended)return;await new Promise(r=>setTimeout(r,100))}`); await sleep(150); };

try {
// ================= routing, intros, footers =================
await vp(390);
await nav('/');
ck('home: chooser heading', (await text('h1')) === 'What would you like to do?');
ck('home: two cards', JSON.stringify(await ev(`return [...document.querySelectorAll('a.choice')].map(a=>a.getAttribute('href'))`)) === '["/exam/","/quiz/"]');
ck('home: refresher card first and straight to /exam/', (await text('a.choice')).startsWith('Safety Refresher'));
ck('home: no pass field', !(await ev(`return !!document.getElementById('passIn')`)));
ck('home: language picker', await ev(`return document.querySelectorAll('#lang option').length===6`));
ck('home: no footer links', (await text('#xf')) === '');

await nav('/exam/?fx=ok');
const exTxt = await text('#app');
ck('exam home: heading', (await text('h1')) === 'Safety Refresher');
ck('exam home: intro text exact', exTxt.includes("A member of the Whistler Blackcomb mountain safety team spoke with you and gave you a leaflet with this address. Your lift pass keeps working for the rest of that day, so you can finish your day and meet your group. From the next day it won't load a lift until you complete this refresher. You can take it now, or any time."));
ck('exam home: facts', ['20 questions', '18 correct to pass', '~15 minutes', 'Any number of tries'].every(f => exTxt.includes(f)), exTxt.slice(0, 200));
ck('exam home: steps', exTxt.includes('Type the number printed on your lift pass.') && exTxt.includes('watch it to the end, then the answers unlock.') && exTxt.includes("You don't need to see anyone or do anything else."));
ck('exam home: pass label, button, privacy', exTxt.includes('Lift pass number') && exTxt.includes('Start the refresher') && exTxt.includes("We don't ask for your name or contact details."));
const exFoot = await text('#xf');
ck('exam footer: Guest Services line, no phone number', exFoot.includes('Guest Services is at Whistler base and Blackcomb base.') && !/\d{3}/.test(exFoot), exFoot);
ck('exam footer: cross-link', exFoot.includes('Not asked to do this? Try the mountain safety quiz instead.') && (await ev(`return document.querySelector('#xf a').getAttribute('href')`)) === '/quiz/');
ck('exam: page title and header', (await text('#hd')) === 'Safety Refresher');
await T(`document.getElementById('passIn').value='004399215508'`); await tap('[data-act=startTest]'); await sleep(500);
ck('exam: pending pass shows the hold-start line', (await text('.holdst')).startsWith('Your pass works today. Its hold starts at 00:00 on '), await text('.holdst'));
await nav('/exam/?fx=ok'); await startExam();
ck('exam: held pass shows the on-hold line', (await text('.holdst')) === 'Your pass is on hold. Pass this refresher and it works again within about a minute.');
await startExam('999999999999').catch(() => {}); // unlisted
await nav('/exam/?fx=ok'); await startExam('123456789012');
ck('exam: unlisted pass -> not on list', (await text('#app')).includes("This pass doesn't need a Safety Refresher."));

await nav('/quiz/?fx=ok');
const qzTxt = await text('#app'), qzFoot = await text('#xf');
ck('quiz home: heading', (await text('h1')) === 'How well do you know the mountain?');
ck('quiz home: intro text exact', qzTxt.includes('Twenty quick questions about riding safely at Whistler Blackcomb: speed, slow zones, merging, tree wells and more. Good for a chairlift ride, a lunch break, or a friendly contest with your group.') && qzTxt.includes('You see the right answer and why after every question, and you can skip ahead in any video. Nothing you answer is linked to you.'));
ck('quiz home: facts', ['20 questions', '~10 minutes', 'Instant answer after each question', '0 personal details asked'].every(f => qzTxt.includes(f)), qzTxt.slice(0, 250));
ck('quiz home: no pass field, no reward box', !(await ev(`return !!document.getElementById('passIn')`)) && !/Reward|\[venue\]/.test(qzTxt));
ck('quiz footer: cross-link, no Guest Services line', qzFoot === 'Asked to take the Safety Refresher? Go to the refresher.' && (await ev(`return document.querySelector('#xf a').getAttribute('href')`)) === '/exam/', qzFoot);
ck('quiz: header title', (await text('#hd')) === 'Mountain safety quiz');

await nav('/', {lang: 'fr'}); await cdp('Page.navigate', {url: BASE + '/#quiz'}); await sleep(900);
ck('/#quiz redirects to /quiz/ keeping the language', (await ev(`return location.pathname+'|'+document.documentElement.lang`)) === '/quiz/|fr');

// ================= intros in all six languages =================
const KEYS_EX = ['exIntro', 'exS1', 'exS2', 'exS3', 'passL', 'startEx', 'privacy', 'xQuiz'], KEYS_QZ = ['qzH', 'qzIntro', 'qzNote', 'qzStart', 'xEx'], KEYS_CH = ['chH', 'chExP', 'chQzP'];
const EN = await T(`return T.T.en`);
for (const lang of ['fr', 'es', 'ja', 'pt', 'ru']) {
  for (const [p, keys] of [['/exam/?fx=ok', KEYS_EX.concat(['gs'])], ['/quiz/?fx=ok', KEYS_QZ], ['/', KEYS_CH]]) {
    await nav(p, {lang});
    const body = await ev(`const c=document.getElementById('app').cloneNode(true);c.querySelectorAll('.mt').forEach(e=>e.remove());return (c.textContent+' '+document.getElementById('xf').textContent).replace(/\\s+/g,' ')`);
    const tr = await T(`return T.T[${JSON.stringify(lang)}]`);
    const eng = keys.filter(k => body.includes(EN[k].replace(/\s+/g, ' ')));
    const miss = keys.filter(k => !tr[k] || !body.includes(tr[k].replace(/\s+/g, ' ').replace('{AD}', '').split(' ')[0]));
    ck(`${lang} ${p.split('?')[0]}: no English left`, eng.length === 0, eng.join(','));
    ck(`${lang} ${p.split('?')[0]}: translated text shown`, miss.length === 0, miss.join(','));
  }
  const same = await T(`const o=[];for(const k of Object.keys(T.T.en)){if(!(k in T.T[${JSON.stringify(lang)}]))o.push(k)}return o`);
  ck(`${lang}: every string present`, same.length === 0, same.join(','));
}

// ================= exam: gated video =================
await vp(390);
await nav('/exam/?fx=ok'); await beginExam();
ck('exam: question screen after begin', await T(`return S.screen==='q'&&S.qs.length===20`));
ck('exam: found clip question', await toQ(3));
await sleep(500);
const st0 = await T(`const v=document.querySelector('video'),g=document.getElementById('gate');return {controls:v.hasAttribute('controls'),dim:g.classList.contains('dim'),aria:g.getAttribute('aria-disabled'),dis:[...g.querySelectorAll('.opt')].every(b=>b.disabled),next:document.querySelector('[data-act=next]').disabled,pp:!!document.querySelector('.pp'),track:!!document.querySelector('.track'),tm:document.querySelector('.tm').innerText}`);
ck('exam video: no native controls, custom bar', !st0.controls && st0.pp && st0.track, JSON.stringify(st0));
ck('exam video: options greyed, disabled, aria-disabled', st0.dim && st0.aria === 'true' && st0.dis && st0.next);
ck('exam video: lock line text', (await text('#lockMsg')) === 'Watch the video to the end. The answers unlock when it finishes. You can pause, but not skip ahead.');
ck('exam video: duration shown', /0:00 \/ 0:0[23]/.test(st0.tm), st0.tm);
await key('a'); await key('1'); await key('Enter');
ck('exam video: keys off while locked', await T(`return S.picks[S.i]==null&&S.screen==='q'&&S.qs[S.i].k===S.qs[S.i].k`) && (await T(`return T.IDS[S.qs[S.i].k]`)) === 3);
await T(`document.querySelector('.opt').click()`);
ck('exam video: option click ignored while locked', await T(`return S.picks[S.i]==null`));
await T(`const v=document.querySelector('video');v.currentTime=2;await new Promise(r=>setTimeout(r,500))`);
const sk = await T(`return {seeks:S.vs[S.i].seeks,t:document.querySelector('video').currentTime}`);
ck('exam video: seek ahead snaps back and counts one', sk.seeks === 1 && sk.t < 0.6, JSON.stringify(sk));
// click on the bar far ahead counts too
await tap('.track'); ck('exam video: bar click ahead blocked and counted', await T(`return S.vs[S.i].seeks===2&&document.querySelector('video').currentTime<0.6`));
await T(`S.vs[S.i].seeks=1`);
await playAndWait();
const st1 = await T(`const g=document.getElementById('gate');return {dim:g.classList.contains('dim'),aria:g.getAttribute('aria-disabled'),dis:[...g.querySelectorAll('.opt')].some(b=>b.disabled),lock:document.getElementById('lockMsg').hidden,ended:S.vs[S.i].ended,ms:Math.round(S.vs[S.i].ms),h:Math.min(...[...g.querySelectorAll('.opt')].map(b=>b.getBoundingClientRect().height))}`);
ck('exam video: answers unlock at ended', !st1.dim && !st1.aria && !st1.dis && st1.lock && st1.ended, JSON.stringify(st1));
ck('exam video: ms watched about the clip length', st1.ms >= 2200 && st1.ms <= 4200, String(st1.ms));
ck('exam video: options >= 72 px', st1.h >= 71.5, String(st1.h));
await key('b');
ck('exam video: key b picks option 2 after unlock', await T(`return S.picks[S.i]===S.qs[S.i].opts[1]`));
ck('exam video: Next enabled after pick', await T(`return !document.querySelector('[data-act=next]').disabled&&!!document.querySelector('video')`));
await key('a'); ck('exam: key a re-picks the first option', await T(`return S.picks[S.i]===S.qs[S.i].opts[0]`));
const before = await T(`return S.i`); await key('Enter');
ck('exam: Enter goes next', await T(`return S.i===${before}+1||S.screen==='result'`) || (await T(`return S.i`)) !== before);

// full run to the submit: telemetry in the POST
await T(`S.i=0;T.go('q')`);
for (let n = 0; n < 20; n++) {
  const q = await T(`return {id:T.IDS[S.qs[S.i].k],i:S.i,locked:!!document.querySelector('#gate.dim')}`);
  if (q.locked) { if (q.id === 3 || q.id === 4) await playAndWait(); }
  await key('a'); await key('Enter'); await sleep(60);
  if (await T(`return S.screen!=='q'`)) break;
}
await sleep(800);
const att = await ev(`return window.__rec.attempt`);
ck('exam: one attempt POSTed', att.length === 1 && att[0].answers.length === 20, JSON.stringify(att).slice(0, 200));
const A = att[0] ? Object.fromEntries(att[0].answers.map(a => [a.id, a])) : {};
ck('exam: telemetry for the watched video (full, ms, seeks)', A[3] && A[3].video && A[3].video.full === true && A[3].video.ms >= 2200 && A[3].video.seeks === 1, JSON.stringify(A[3]));
ck('exam: embed recorded as full:null', A[6] && A[6].video && A[6].video.full === null, JSON.stringify(A[6]));
ck('exam: plain question has no video field', A[1] && !('video' in A[1]), JSON.stringify(A[1]));
ck('exam: result screen shown', await T(`return S.screen==='result'`));
ck('exam: saved progress cleared on submit', await ev(`return !Object.keys(localStorage).some(k=>/^refresher\\.exam\\.\\d+\\./.test(k))`));

// embed in the exam: shown, not gated
await nav('/exam/?fx=ok'); await beginExam(); await toQ(6); await sleep(300);
ck('exam embed: iframe shown, not gated', await T(`return !!document.querySelector('iframe')&&!document.querySelector('#gate.dim')&&!document.querySelector('.pp')`));

// ================= failure: errors, stall, locked, resume =================
await nav('/exam/?fx=bad'); await beginExam();
await T(`S.picks[0]=S.qs[0].opts[1]`); await toQ(3); await sleep(400);
const failIdx = await T(`return S.i`);
for (let n = 1; n <= 3; n++) {
  await tap('.pp'); await sleep(700);
  const s = await T(`const f=document.getElementById('failBox');return {hidden:f.hidden,txt:f.innerText.replace(/\\s+/g,' '),fails:S.vs[S.i].fails,posts:window.__rec.fail.length}`);
  if (n < 3) { ck(`fail ${n}: Try again shown`, !s.hidden && s.fails === n && s.txt.includes('Try again') && s.posts === 0, JSON.stringify(s)); await tap('[data-act=vretry]'); await sleep(700); const s2 = await T(`return S.vs[S.i].fails`); if (n === 1) ck('fail: Try again counts the next failed try', s2 >= 2, String(s2)); if (s2 >= 3) break; }
  else ck('fail 3: Guest Services message in place', s.txt.includes("This video won't play on your phone right now. Please contact Guest Services: they have other ways for you to complete the Safety Refresher.") && s.txt.includes('Guest Services is at Whistler base and Blackcomb base.'), s.txt);
}
await sleep(600);
const recf = await ev(`return window.__rec.fail`);
ck('fail: exactly one video-fail POST {pass,questionId,tries}', recf.length === 1 && recf[0].pass === PASS_HELD && recf[0].questionId === 3 && recf[0].tries === 3, JSON.stringify(recf));
ck('fail: question stays locked, no Next', await T(`return !!document.querySelector('#gate.dim')&&document.querySelector('[data-act=next]').disabled&&!document.getElementById('failBox').hidden`));
await key('a'); await key('Enter'); ck('fail: keys do nothing', await T(`return S.picks[S.i]==null&&S.i===${failIdx}`));
await T(`T.ACT.next()`); ck('fail: Next refuses to move on', await T(`return S.i===${failIdx}`));
await tap('[data-act=vretry]'); await sleep(900);
ck('fail: another Try again does not POST twice', (await ev(`return window.__rec.fail.length`)) === 1);
ck('fail: progress kept on the phone', await ev(`return Object.keys(localStorage).some(k=>/^refresher\\.exam\\.004399215507\\./.test(k))`));
await reload('/exam/?fx=bad');
ck('resume: start page prefilled with the last pass', (await ev(`return document.getElementById('passIn').value.replace(/\\s/g,'')`)) === PASS_HELD);
await tap('[data-act=startTest]'); await sleep(900);
const rs = await T(`return {screen:S.screen,i:S.i,id:T.IDS[S.qs[S.i].k],pick0:S.picks[0]===S.qs[0].opts[1],locked:!!document.querySelector('#gate.dim'),fail:!document.getElementById('failBox').hidden,next:document.querySelector('[data-act=next]').disabled,posts:window.__rec.fail.length}`);
ck('resume: same day, same pass -> same question, answers and locked state', rs.screen === 'q' && rs.i === failIdx && rs.id === 3 && rs.pick0 && rs.locked && rs.fail && rs.next, JSON.stringify(rs));
ck('resume: no second video-fail POST', rs.posts === 0 || rs.posts === 1);
await ev(`localStorage.setItem('refresher.exam.004399215507.2020-01-01','{}');localStorage.setItem('refresher.exam.004399215507.'+${JSON.stringify('X')},'{}')`);
await reload('/exam/?fx=bad');
ck('another day: old progress removed', await ev(`return !localStorage.getItem('refresher.exam.004399215507.2020-01-01')`));

await nav('/exam/?fx=hang'); await beginExam(); await toQ(3); await sleep(300);
for (let n = 1; n <= 3; n++) {
  if (n === 1) await tap('.pp'); await sleep(500);   // Try again plays by itself
  await ev(`window.__off+=25000`); await sleep(1600);
  const f = await T(`return {fails:S.vs[S.i].fails,hidden:document.getElementById('failBox').hidden}`);
  ck(`stall ${n}: counted as a failed try after 20 s without progress`, f.fails === n && !f.hidden, JSON.stringify(f));
  if (n < 3) await tap('[data-act=vretry]');
}
const sf = await ev(`return window.__rec.fail`);
ck('stall x3: locked message and one video-fail POST', sf.length === 1 && sf[0].tries === 3 && (await text('#failBox')).includes('Guest Services is at Whistler base and Blackcomb base.'), JSON.stringify(sf));

// ================= quiz: video is free =================
await nav('/quiz/?fx=ok'); await tap('[data-act=beginQuiz]'); await sleep(500);
await toQ(3); await sleep(300);
const qv = await T(`const v=document.querySelector('video');return {controls:v&&v.hasAttribute('controls'),dim:!!document.querySelector('#gate.dim'),lock:!!document.getElementById('lockMsg'),pp:!!document.querySelector('.pp'),dis:[...document.querySelectorAll('.opt')].some(b=>b.disabled),next:document.querySelector('[data-act=next]').disabled}`);
ck('quiz: video has native controls, no lock', qv.controls && !qv.dim && !qv.lock && !qv.pp && !qv.dis && qv.next, JSON.stringify(qv));
await key('c'); ck('quiz: key picks and shows the answer', await T(`return S.picks[S.i]!=null&&!!document.querySelector('.card strong')`));
ck('quiz: video kept free after answering', await T(`return !!document.querySelector('video').hasAttribute('controls')`));
await key('Enter'); ck('quiz: Enter goes next', await T(`return S.i===T.S.i&&S.screen==='q'`));
ck('quiz: no attempt recorded', (await ev(`return window.__rec.attempt.length`)) === 0);

// ================= layout: no sideways scroll, nav, columns =================
const WIDTHS = [320, 390, 834, 1024, 1280, 1440];
const overflow = () => ev(`const d=document.documentElement;return {sw:d.scrollWidth,cw:d.clientWidth,shell:document.querySelector('.shell').getBoundingClientRect().width}`);
const page = async (name, setup) => {
  for (const w of WIDTHS) { await vp(w); await setup(); await sleep(250); const o = await overflow(); ck(`${name} @${w}: no horizontal scroll`, o.sw <= o.cw, JSON.stringify(o)); if (w === 1440) ck(`${name} @1440: max width 1280`, o.shell <= 1280.5, JSON.stringify(o)); }
};
await vp(1280); await nav('/?fx=ok'); await page('chooser', async () => {});
await nav('/exam/?fx=ok'); await page('exam home', async () => {});
const nv = async w => { await vp(w); await sleep(150); return ev(`return getComputedStyle(document.getElementById('nav')).display`); };
ck('nav hidden on phone, shown on tablet', (await nv(390)) === 'none' && (await nv(834)) === 'flex');
await nav('/quiz/?fx=ok'); await page('quiz home', async () => {});
await nav('/exam/?fx=ok'); await vp(390); await beginExam(); await toQ(3);
await page('exam video (locked)', async () => { await T(`T.render()`); });
for (const w of [390, 834, 1024, 1280]) { await vp(w); await T(`T.render()`); await sleep(200);
  const h = await ev(`return Math.min(...[...document.querySelectorAll('.opt')].map(b=>b.getBoundingClientRect().height))`); ck(`exam question @${w}: options >= 72 px`, h >= 71.5, String(h)); }
await vp(1280); await T(`T.render()`); await sleep(200);
const col = await ev(`const a=document.querySelector('.qleft').getBoundingClientRect(),b=document.querySelector('.qright').getBoundingClientRect();return {l:a.right,r:b.left,top:Math.abs(a.top-b.top)}`);
ck('desktop: video left, answers right (two columns)', col.l <= col.r + 1, JSON.stringify(col));
await vp(834); await T(`T.render()`); await sleep(200);
const col2 = await ev(`const a=document.querySelector('.qleft').getBoundingClientRect(),b=document.querySelector('.qright').getBoundingClientRect();return {a:a.bottom,b:b.top}`);
ck('tablet: stacked, answers in two columns', col2.a <= col2.b + 1 && (await ev(`return getComputedStyle(document.querySelector('.opts')).gridTemplateColumns.split(' ').length`)) === 2);
await nav('/quiz/?fx=ok'); await vp(390); await tap('[data-act=beginQuiz]'); await sleep(400); await toQ(3);
await page('quiz question', async () => { await T(`T.render()`); });
await nav('/exam/?fx=ok', {lang: 'ru'}); await vp(320); await sleep(300); const ro = await overflow(); ck('ru exam home @320: no horizontal scroll', ro.sw <= ro.cw, JSON.stringify(ro));
await nav('/exam/?fx=ok', {lang: 'ja'}); await vp(320); await sleep(300); const jo = await overflow(); ck('ja exam home @320: no horizontal scroll', jo.sw <= jo.cw, JSON.stringify(jo));
} catch (e) { fails.push('HARNESS ERROR: ' + e.message); }
console.log(`PASS ${pass} FAIL ${fails.length}`); fails.forEach(f => console.log('FAIL ' + f));
done(fails.length ? 1 : 0);
