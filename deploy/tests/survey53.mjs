// Backlog 5.3 guest survey: API + admin + demo data (real server on a scratch local database) and the guest page (headless Chromium).
// Usage: node deploy/tests/survey53.mjs        Needs: local postgres reachable over the unix socket as the current user (createdb/dropdb),
// /usr/bin/chromium, and server/node_modules. Creates and drops a scratch database; touches nothing else.
import { spawn, execFileSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os';
import { createHmac, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
const DIR = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.resolve(DIR, '..'), SERVER = path.join(ROOT, 'server'), WEB = path.join(ROOT, 'web');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'survey53-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0; const fails = [];
const ck = (name, cond, detail = '') => { if (cond) pass++; else fails.push(name + (detail !== '' ? ' -- ' + detail : '')); };
const DBN = 'misty_survey53_' + randomBytes(3).toString('hex');
const PORT = 18700 + Math.floor(Math.random() * 200), SECRET = 'test-secret-53';
let srv = null, pgc = null, chr = null, web = null;
const cleanup = async code => {
  try { if (chr) chr.kill(); if (web) web.close(); if (srv) srv.kill(); if (pgc) await pgc.end(); } catch (e) {}
  await sleep(300);
  try { execFileSync('dropdb', ['--if-exists', '-f', DBN], { stdio: 'ignore' }); } catch (e) {}
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) {}
  console.log(`PASS ${pass} FAIL ${fails.length}`); fails.forEach(f => console.log('FAIL ' + f));
  process.exit(code);
};
const req = createRequire(path.join(SERVER, 'package.json'));
try {
  // ---------- build and start the real server on a scratch database ----------
  execFileSync('createdb', [DBN]);
  const DIST = path.join(TMP, 'dist'); fs.mkdirSync(DIST);
  fs.symlinkSync(path.join(SERVER, 'node_modules'), path.join(TMP, 'node_modules'));
  fs.writeFileSync(path.join(TMP, 'package.json'), '{"type":"module"}');
  execFileSync(path.join(SERVER, 'node_modules/.bin/tsc'), ['-p', SERVER, '--outDir', DIST, '--noEmit', 'false'], { stdio: 'inherit' });
  const DBURL = `postgresql:///${DBN}?host=/var/run/postgresql`;
  srv = spawn('node', [path.join(DIST, 'server.js')], { cwd: TMP, stdio: 'ignore', env: { ...process.env, PORT: String(PORT), SECRET, DATABASE_URL: DBURL, WEB_DIR: WEB, DB_DIR: path.join(ROOT, 'db'), AUDIO_DIR: path.join(TMP, 'audio'), ADMIN_CODE: 'TEST', ADMIN_PIN: '123456', MISTY_NAMES: 'preuat' } });
  const B = `http://127.0.0.1:${PORT}`;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch (e) {} await sleep(300); }
  const { Client } = req('pg'); pgc = new Client({ connectionString: DBURL }); await pgc.connect();
  const sql = async (t, p = []) => (await pgc.query(t, p)).rows;
  const tok = (r = 'admin') => { const b = Buffer.from(JSON.stringify({ c: r === 'admin' ? 'TEST' : 'STAF', r, n: 'x', exp: Date.now() + 36e5 })).toString('base64url'); return b + '.' + createHmac('sha256', SECRET).update(b).digest('base64url'); };
  let ipn = 0;
  const call = async (method, p, body, t = tok()) => {   // a fresh X-Forwarded-For per call so the 30 per minute public limit never trips
    const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.1.' + (ipn >> 8) + '.' + (ipn++ & 255), ...(t ? { authorization: 'Bearer ' + t } : {}) }, body: method === 'GET' ? undefined : JSON.stringify(body || {}) });
    const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch (e) {}
    return { s: r.status, j, text, h: r.headers };
  };
  const uuid = () => crypto.randomUUID();
  const svTok = id => createHmac('sha256', SECRET).update('survey:' + id).digest('base64url');
  const withTok = o => (typeof o.attemptId === 'number' && !('surveyToken' in o) ? { ...o, surveyToken: svTok(o.attemptId) } : o);
  const sv = (o = {}) => call('POST', '/api/refresher/survey', withTok({ kind: 'exam', sessionId: uuid(), lang: 'en', ...o }), null);
  const row = async sid => (await sql('SELECT * FROM survey_responses WHERE session_id=$1', [sid]))[0];
  const count = async () => +(await sql('SELECT count(*) n FROM survey_responses'))[0].n;
  ck('server up, names mode preuat', (await call('GET', '/api/health', null, null)).j?.names === 'preuat');

  // ---------- fixtures: an event on Whistler (W) and one on Blackcomb (B), their Quick Sandbag rows and attempts ----------
  await sql("INSERT INTO staff(code,name,role,pin_hash) VALUES('STAF','Staff','staff','x') ON CONFLICT DO NOTHING");
  for (const [ref, m] of [['EV-W', 'W'], ['EV-B', 'B']]) await sql("INSERT INTO events(ref,short_code,mountain,staff_code,started_at,outcome) VALUES($1,'AAAAAAAA',$2,'STAF',now(),'qs')", [ref, m]);
  const sb = async (pass, ref) => (await sql('INSERT INTO sandbag(pass_number,first_ref) VALUES($1,$2) RETURNING id', [pass, ref]))[0].id;
  const pend = async (pass, ref) => (await sql("INSERT INTO sandbag_pending(pass_number,first_ref,event_at,hold_from) VALUES($1,$2,now(),now()+interval '1 day') RETURNING id", [pass, ref]))[0].id;
  const att = async (pass, sbId, pdId, passed) => +(await sql("INSERT INTO attempts(pass_number,sandbag_id,pending_id,started_at,language,score,total,passed,answers) VALUES($1,$2,$3,now(),'en',$4,20,$5,'[]') RETURNING id", [pass, sbId, pdId, passed ? 19 : 10, passed]))[0].id;
  const A1 = await att('999000000001', await sb('999000000001', 'EV-W'), null, true);      // via sandbag -> Whistler
  const A2 = await att('999000000002', null, await pend('999000000002', 'EV-B'), false);     // via sandbag_pending -> Blackcomb
  const A3 = await att('999000000003', await sb('999000000003', null), null, true);          // first_ref is null -> no mountain
  const A4 = await att('999000000004', await sb('999000000004', 'EV-B'), null, true);
  const A5 = await att('999000000005', await sb('999000000005', 'EV-W'), null, true);

  // ---------- POST /api/refresher/survey ----------
  // Token: a bare or forged attempt id is kept unlinked and never blocks the real guest's survey for that attempt.
  { const A6 = await att('999000000006', await sb('999000000006', 'EV-W'), null, true);
    let s1 = uuid(); await sv({ sessionId: s1, attemptId: A6, surveyToken: undefined, q1: 1 }); let d1 = await row(s1);
    ck('token: missing token stored unlinked', d1 && d1.attempt_id === null && d1.mountain === null, JSON.stringify(d1));
    s1 = uuid(); await sv({ sessionId: s1, attemptId: A6, surveyToken: svTok(A6 + 1), q1: 1 }); d1 = await row(s1);
    ck('token: wrong token stored unlinked', d1 && d1.attempt_id === null, JSON.stringify(d1));
    s1 = uuid(); const r1 = await sv({ sessionId: s1, attemptId: A6, q1: 9 }); d1 = await row(s1);
    ck('token: real guest still links after forged tries', r1.j && !r1.j.duplicate && d1 && String(d1.attempt_id) === String(A6) && d1.mountain === 'W', JSON.stringify(d1));
    await sql("DELETE FROM survey_responses WHERE attempt_id = $1 OR (attempt_id IS NULL AND q1 = 1)", [A6]); }
  let sid = uuid();
  let r = await sv({ sessionId: sid, attemptId: A1, lang: 'fr', metStaff: true, q1: 8, q2: 9, q3: 10, q4: 0, q5: 5, nps: 9, comment: '  Great.  ' });
  let d = await row(sid);
  ck('exam: ok', r.s === 200 && r.j.ok === true && !r.j.duplicate, r.text);
  ck('exam: values stored', d && d.q1 === 8 && d.q2 === 9 && d.q3 === 10 && d.q4 === 0 && d.q5 === 5 && d.nps === 9 && d.lang === 'fr' && d.kind === 'exam' && d.demo === false, JSON.stringify(d));
  ck('exam: met_staff forced null', d.met_staff === null);
  ck('exam: comment trimmed', d.comment === 'Great.');
  ck('exam: mountain from sandbag -> event (W)', d.mountain === 'W' && String(d.attempt_id) === String(A1), JSON.stringify(d));
  const before = JSON.stringify(d);
  r = await sv({ sessionId: sid, attemptId: A1, q1: 1, nps: 1, comment: 'changed' });
  ck('duplicate session: ok + duplicate, row unchanged', r.s === 200 && r.j.duplicate === true && JSON.stringify(await row(sid)) === before, r.text);
  r = await sv({ attemptId: A1, q1: 2 });
  ck('second session for the same attempt: duplicate, nothing new', r.s === 200 && r.j.duplicate === true && +(await sql('SELECT count(*) n FROM survey_responses WHERE attempt_id=$1', [A1]))[0].n === 1, r.text);
  sid = uuid(); r = await sv({ sessionId: sid, attemptId: A2 });
  d = await row(sid);
  ck('mountain from sandbag_pending -> event (B)', d.mountain === 'B', JSON.stringify(d));
  ck('omitted values are null', ['q1', 'q2', 'q3', 'q4', 'q5', 'nps', 'comment', 'met_staff'].every(k => d[k] === null), JSON.stringify(d));
  sid = uuid(); await sv({ sessionId: sid, attemptId: A3, q1: null, q2: null, nps: null, comment: '   ' });
  d = await row(sid);
  ck('explicit nulls and blank comment stay null; no event link -> mountain null', d.q1 === null && d.nps === null && d.comment === null && d.mountain === null, JSON.stringify(d));
  sid = uuid(); await sv({ sessionId: sid, attemptId: 987654, q1: 4 }); d = await row(sid);
  ck('unknown attemptId accepted without a link', d && d.attempt_id === null && d.mountain === null && d.q1 === 4);
  sid = uuid(); await sv({ sessionId: sid, q3: 0, nps: 0 }); d = await row(sid);
  ck('0 is a real answer, not null', d.q3 === 0 && d.nps === 0);
  sid = uuid(); r = await sv({ sessionId: sid, comment: 'x'.repeat(1000) });
  ck('comment of exactly 1000 accepted', r.s === 200 && (await row(sid)).comment.length === 1000);
  const n0 = await count();
  const bad = async (name, o) => { const x = await sv(o); ck('rejected 400: ' + name, x.s === 400, x.s + ' ' + x.text); };
  for (const [k, v] of [['q1', 11], ['q2', -1], ['q3', 5.5], ['q4', '5'], ['q5', true], ['nps', 11], ['nps', 'a'], ['q1', [3]], ['q2', {}]]) await bad(`${k}=${JSON.stringify(v)}`, { [k]: v });
  await bad('comment 1001 chars', { comment: 'x'.repeat(1001) }); await bad('comment not text', { comment: 5 });
  await bad('kind other', { kind: 'practice' }); await bad('kind missing', { kind: undefined }); await bad('sessionId not a uuid', { sessionId: 'abc' }); await bad('sessionId missing', { sessionId: undefined });
  await bad('metStaff not boolean', { kind: 'quiz', metStaff: 'yes' }); await bad('attemptId text', { attemptId: 'x' }); await bad('attemptId negative', { attemptId: -3 });
  ck('rejected requests stored nothing', (await count()) === n0);
  // quiz
  sid = uuid(); await sv({ kind: 'quiz', sessionId: sid, attemptId: A4, metStaff: true, q1: 7, q2: 6, q3: 5, q4: 4, q5: 3, nps: 2 }); d = await row(sid);
  ck('quiz Yes: q1 kept, q2 forced null, met_staff true, attempt ignored', d.q1 === 7 && d.q2 === null && d.met_staff === true && d.attempt_id === null && d.mountain === null && d.kind === 'quiz', JSON.stringify(d));
  sid = uuid(); await sv({ kind: 'quiz', sessionId: sid, metStaff: false, q1: 7, q2: 6, q3: 5 }); d = await row(sid);
  ck('quiz No: q1 forced null, q3 kept', d.q1 === null && d.q2 === null && d.q3 === 5 && d.met_staff === false, JSON.stringify(d));
  sid = uuid(); await sv({ kind: 'quiz', sessionId: sid, q1: 7 }); d = await row(sid);
  ck('quiz unanswered Yes/No: q1 forced null, met_staff null', d.q1 === null && d.met_staff === null);
  sid = uuid(); await sv({ kind: 'quiz', sessionId: sid, metStaff: true, q1: 3 }); r = await sv({ kind: 'quiz', sessionId: sid, metStaff: true, q1: 9 });
  ck('quiz duplicate session', r.j.duplicate === true && (await row(sid)).q1 === 3);
  sid = uuid(); r = await call('POST', '/api/refresher/survey', { kind: 'exam', sessionId: sid, lang: 'en', comment: 'I love Whisker Blackloam', q1: 6 }, null);
  ck('names: stored with the real name', (await row(sid)).comment === 'I love Whistler Blackcomb');
  ck('schema: no pass number or IP columns', (await sql("SELECT column_name FROM information_schema.columns WHERE table_name='survey_responses'")).map(x => x.column_name).every(c => !/pass|ip|name$/.test(c)));
  ck('schema: kind and range checks hold in the database', await pgc.query("INSERT INTO survey_responses(kind,session_id,q1) VALUES('exam',$1,11)", [uuid()]).then(() => false, () => true) && await pgc.query("INSERT INTO survey_responses(kind,session_id) VALUES('other',$1)", [uuid()]).then(() => false, () => true));

  // ---------- shown counts (the only trace of a skip) ----------
  const shownRows = () => sql('SELECT kind, mountain, demo, n FROM survey_shown ORDER BY kind, mountain');
  const nr = await count();
  r = await call('POST', '/api/refresher/survey/shown', withTok({ kind: 'exam', attemptId: A1 }), null); await call('POST', '/api/refresher/survey/shown', withTok({ kind: 'exam', attemptId: A1 }), null);
  await call('POST', '/api/refresher/survey/shown', { kind: 'quiz' }, null); await call('POST', '/api/refresher/survey/shown', { kind: 'exam', attemptId: 987654 }, null);
  let sh = await shownRows();
  ck('shown: counted per kind and mountain, unknown is empty string', r.s === 200 && sh.find(x => x.kind === 'exam' && x.mountain === 'W')?.n === 2 && sh.find(x => x.kind === 'quiz' && x.mountain === '')?.n === 1 && sh.find(x => x.kind === 'exam' && x.mountain === '')?.n === 1, JSON.stringify(sh));
  ck('shown: stores no response (Skip stores nothing)', (await count()) === nr);
  ck('shown: bad kind 400', (await call('POST', '/api/refresher/survey/shown', { kind: 'zzz' }, null)).s === 400);
  ck('shown: day is today in America/Vancouver', (await sql("SELECT (day = (now() AT TIME ZONE 'America/Vancouver')::date) ok FROM survey_shown WHERE kind='quiz'"))[0].ok === true);
  // rate limit exists on the public endpoints (30 per minute per IP)
  let last = 0; for (let i = 0; i < 32; i++) last = (await fetch(B + '/api/refresher/survey/shown', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.9.9.9' }, body: '{"kind":"quiz"}' })).status;
  ck('rate limit: 429 after 30 in a minute', last === 429, String(last));

  // ---------- admin summary: known numbers on 2020 dates ----------
  await sql('DELETE FROM survey_responses'); await sql('DELETE FROM survey_shown');
  const ins = (day, kind, o = {}) => sql(`INSERT INTO survey_responses(kind,session_id,created_at,lang,mountain,met_staff,q1,q2,q3,q4,q5,nps,comment,attempt_id) VALUES($1,$2,$3,'en',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [kind, uuid(), day + 'T20:00:00Z', o.m ?? null, o.met ?? null, o.q1 ?? null, o.q2 ?? null, o.q3 ?? null, o.q4 ?? null, o.q5 ?? null, o.nps ?? null, o.c ?? null, o.a ?? null]);
  const nps = [10, 9, 8, 7, 6, 0, 10];
  for (let i = 0; i < nps.length; i++) await ins('2020-01-0' + (i + 1), 'exam', { m: i % 2 ? 'B' : 'W', nps: nps[i], q1: [1, 2, 2, null, null, null, null][i], q3: i === 0 ? 10 : null, a: i === 0 ? A1 : i === 1 ? A2 : null, c: i < 3 ? 'comment ' + i : null });
  await ins('2020-02-01', 'quiz', { m: 'B', nps: 5, q4: 3, c: '=SUM(A1)' });
  await sql("INSERT INTO survey_shown(day,kind,mountain,demo,n) VALUES('2020-01-01','exam','W',false,6),('2020-01-02','exam','B',false,4),('2020-02-01','quiz','B',false,1),('2020-02-02','quiz','',false,3)");
  const sum = qs => call('GET', '/api/admin/survey' + qs);
  ck('admin survey: 401 without a token, 403 for staff', (await call('GET', '/api/admin/survey', null, null)).s === 401 && (await call('GET', '/api/admin/survey', null, tok('staff'))).s === 403);
  d = (await sum('?from=2020-01-01&to=2020-01-31')).j;
  ck('counts: shown 10, sent 7, skipped 3', d.counts.shown === 10 && d.counts.sent === 7 && d.counts.skipped === 3, JSON.stringify(d.counts));
  ck('q1 average 1 decimal (1,2,2 -> 1.7) and n 3', d.questions.q1.avg === 1.7 && d.questions.q1.n === 3, JSON.stringify(d.questions.q1));
  ck('q3 average 10 n 1; unanswered q2 avg null n 0', d.questions.q3.avg === 10 && d.questions.q3.n === 1 && d.questions.q2.avg === null && d.questions.q2.n === 0, JSON.stringify(d.questions));
  ck('nps: 3 promoters, 2 detractors, n 7 -> round(100/7) = 14', d.nps.promoters === 3 && d.nps.detractors === 2 && d.nps.n === 7 && d.nps.score === 14, JSON.stringify(d.nps));
  ck('nps average', d.questions.nps.avg === 7.1 && d.questions.nps.n === 7, JSON.stringify(d.questions.nps));
  ck('comments newest first', d.comments.map(c => c.comment).join() === 'comment 2,comment 1,comment 0', JSON.stringify(d.comments));
  ck('comment rows carry created_at, kind, lang, mountain', ['created_at', 'kind', 'lang', 'mountain', 'comment'].every(k => k in d.comments[0]));
  d = (await sum('?from=2020-01-01&to=2020-01-01')).j; ck('date filter: single day, shown 6, sent 1, skipped 5', d.counts.shown === 6 && d.counts.sent === 1 && d.counts.skipped === 5, JSON.stringify(d.counts));
  d = (await sum('?mountain=B&from=2020-01-01&to=2020-01-31')).j; ck('mountain filter on sent and shown', d.counts.sent === 3 && d.counts.shown === 4 && d.counts.skipped === 1, JSON.stringify(d.counts));
  d = (await sum('?kind=quiz')).j; ck('kind filter: quiz only (shown 4, sent 1, skipped 3)', d.counts.sent === 1 && d.counts.shown === 4 && d.counts.skipped === 3 && d.questions.q4.avg === 3, JSON.stringify(d.counts));
  d = (await sum('?kind=exam&from=2020-02-01&to=2020-02-28')).j; ck('skipped never negative (shown 0, sent 0)', d.counts.skipped === 0 && d.counts.shown === 0 && d.nps.score === null, JSON.stringify(d));
  await sql("INSERT INTO survey_shown(day,kind,mountain,demo,n) VALUES('2020-03-01','exam','W',false,1)"); await ins('2020-03-01', 'exam', { m: 'W' }); await ins('2020-03-01', 'exam', { m: 'W' });
  d = (await sum('?from=2020-03-01&to=2020-03-01')).j; ck('skipped = max(0, shown - sent)', d.counts.shown === 1 && d.counts.sent === 2 && d.counts.skipped === 0, JSON.stringify(d.counts));
  d = (await sum('?outcome=passed&from=2020-01-01&to=2020-01-31')).j; ck('outcome=passed: only the response whose attempt passed; shown/skipped blank', d.counts.sent === 1 && d.counts.shown === null && d.counts.skipped === null, JSON.stringify(d.counts));
  d = (await sum('?outcome=notyet&from=2020-01-01&to=2020-01-31')).j; ck('outcome=notyet: only the failed attempt', d.counts.sent === 1 && d.nps.n === 1 && d.questions.nps.avg === 9, JSON.stringify(d));
  d = (await sum('?outcome=notyet&kind=quiz')).j; ck('outcome implies exam (quiz ignored)', d.counts.sent >= 0 && d.questions.q4.n === 0);
  for (let i = 0; i < 205; i++) await ins('2021-05-01', 'quiz', { c: 'c' + String(i).padStart(3, '0') });
  d = (await sum('?from=2021-05-01&to=2021-05-01')).j; ck('comments capped at 200', d.comments.length === 200 && d.counts.sent === 205, String(d.comments.length));

  // ---------- CSV ----------
  const parse = t => { const rows = []; let cur = [], f = '', q = false; t = t.replace(/^﻿/, ''); for (let i = 0; i < t.length; i++) { const c = t[i]; if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; } else if (c === '"') q = true; else if (c === ',') { cur.push(f); f = ''; } else if (c === '\n') { cur.push(f); rows.push(cur); cur = []; f = ''; } else f += c; } return rows; };
  const csv = await call('GET', '/api/admin/export/survey.csv?from=2020-01-01&to=2020-02-28');
  const cr = parse(csv.text);
  ck('csv: content type and attachment name', /text\/csv/.test(csv.h.get('content-type')) && /misty-survey-/.test(csv.h.get('content-disposition')));
  ck('csv: columns exactly as specified (no session_id or attempt_id)', cr[0].join() === 'id,created_at,kind,lang,mountain,met_staff,q1,q2,q3,q4,q5,nps,comment,exam_passed,demo', cr[0].join());
  ck('csv: 8 rows in the date range, oldest first', cr.length === 9 && cr[1][1] < cr[8][1], String(cr.length));
  ck('csv: exam_passed true / false / blank', cr[1][13] === 'true' && cr[2][13] === 'false' && cr[3][13] === '');
  ck('csv: a comment starting with = is neutralised', cr[8][12] === "'=SUM(A1)", cr[8][12]);
  await ins('2020-04-01', 'exam', { c: 'He said "hi", then\nleft' });
  const c2 = parse((await call('GET', '/api/admin/export/survey.csv?from=2020-04-01&to=2020-04-01')).text);
  ck('csv: quotes, commas and newlines survive', c2[1][12] === 'He said "hi", then\nleft');
  ck('csv: filters apply (kind=quiz, outcome=passed)', parse((await call('GET', '/api/admin/export/survey.csv?kind=quiz&from=2020-01-01&to=2020-12-31')).text).length === 2 && parse((await call('GET', '/api/admin/export/survey.csv?outcome=passed&from=2020-01-01&to=2020-12-31')).text).length === 2);
  ck('csv: admins only', (await call('GET', '/api/admin/export/survey.csv', null, tok('staff'))).s === 403);

  // ---------- demo data ----------
  const dc0 = (await call('GET', '/api/admin/demo')).j;
  ck('demo counts start at zero', dc0.events === 0 && dc0.survey === 0 && dc0.surveyShown === 0, JSON.stringify(dc0));
  const real = await count(), realShown = +(await sql('SELECT COALESCE(sum(n),0) n FROM survey_shown'))[0].n;
  r = await call('POST', '/api/admin/demo'); ck('demo add ok', r.s === 200 && r.j.events === 210, r.text.slice(0, 200));
  const dc = (await call('GET', '/api/admin/demo')).j;
  ck('demoCounts include survey rows (40) and shown (60)', dc.survey === 40 && dc.surveyShown === 60, JSON.stringify(dc));
  const dr = await sql('SELECT * FROM survey_responses WHERE demo ORDER BY id');
  ck('demo rows: all flagged, Dec 2025 to Apr 2026', dr.length === 40 && dr.every(x => x.created_at >= new Date('2025-12-01T00:00:00Z') && x.created_at < new Date('2026-04-25T00:00:00Z')));
  ck('demo rows: mixed kinds, languages, mountains, some nulls and comments', new Set(dr.map(x => x.kind)).size === 2 && new Set(dr.map(x => x.lang)).size >= 4 && new Set(dr.map(x => x.mountain)).size >= 2 && dr.some(x => x.q1 === null) && dr.some(x => x.comment) && dr.some(x => x.comment === null));
  ck('demo rows: quiz q2 null, exam met_staff null, quiz q1 only after Yes', dr.filter(x => x.kind === 'quiz').every(x => x.q2 === null && (x.met_staff === true || x.q1 === null)) && dr.filter(x => x.kind === 'exam').every(x => x.met_staff === null));
  ck('demo rows: some linked to demo attempts', dr.filter(x => x.attempt_id).length >= 5);
  d = (await sum('')).j; ck('admin survey includes demo rows (like other demo data)', d.counts.sent === real + 40 && d.counts.shown === realShown + 60, JSON.stringify(d.counts));
  d = (await sum('?outcome=passed')).j; ck('outcome filter works on demo attempts', d.counts.sent >= 1 && d.counts.shown === null);
  ck('demo csv rows carry demo=true', parse((await call('GET', '/api/admin/export/survey.csv?from=2025-12-01&to=2026-04-30')).text).slice(1).filter(x => x[14] === 'true').length === 40);
  r = await call('POST', '/api/admin/demo'); ck('second add refused 409', r.s === 409);
  r = await call('DELETE', '/api/admin/demo');
  ck('demo remove: survey rows and shown gone, real rows stay', r.s === 200 && r.j.survey === 40 && (await count()) === real && +(await sql('SELECT count(*) n FROM survey_shown WHERE demo'))[0].n === 0 && +(await sql('SELECT COALESCE(sum(n),0) n FROM survey_shown'))[0].n === realShown, r.text);
  const dc2 = (await call('GET', '/api/admin/demo')).j; ck('demo counts back to zero', dc2.events === 0 && dc2.survey === 0 && dc2.surveyShown === 0, JSON.stringify(dc2));
  // demo events from before 5.3 are already live: the same button adds only the survey rows
  await call('POST', '/api/admin/demo'); await sql('DELETE FROM survey_responses WHERE demo'); await sql('DELETE FROM survey_shown WHERE demo');
  r = await call('POST', '/api/admin/demo'); ck('top-up: events already there, survey rows added alone', r.s === 200 && r.j.events === 0 && r.j.survey === 40 && (await call('GET', '/api/admin/demo')).j.events === 210, r.text);
  r = await call('POST', '/api/admin/demo'); ck('top-up twice refused', r.s === 409);
  await call('DELETE', '/api/admin/demo');
  // names: JSON out maps back to Blackloam/Whisker in preuat
  await ins('2022-01-01', 'exam', { c: 'Whistler Blackcomb was fun' });
  ck('names: admin output shows Whisker Blackloam', (await sum('?from=2022-01-01&to=2022-01-01')).j.comments[0].comment === 'Whisker Blackloam was fun');

  // ---------- admin page and static page sanity ----------
  const adminHtml = (await call('GET', '/admin/', null, null)).text;
  ck('admin page: Survey tab, filters, export, KPI labels present', ['data-v="survey"', 'svf', 'Export CSV', 'NPS score', 'exam only', 'Shown', 'Skipped'].every(x => adminHtml.includes(x)));
  const guestHtml = (await call('GET', '/exam/', null, null)).text, quizHtml = (await call('GET', '/quiz/', null, null)).text;
  ck('guest page served at /exam/ and /quiz/ with the survey code', guestHtml.includes('svSection') && quizHtml.includes('svSection'));
  ck('guest page: names mapped in preuat (NPS question)', guestHtml.includes('Whisker Blackloam to a friend') && !guestHtml.includes('Whistler Blackcomb to a friend'));

  // ================= guest page (headless Chromium, API stubbed; the recorded payloads are then posted to the real server) =================
  const SITE = path.join(TMP, 'site'); fs.mkdirSync(SITE);
  let html = fs.readFileSync(path.join(WEB, 'refresher', 'index.html'), 'utf8');
  const tail = 'route();\n}\n</script>', ti = html.lastIndexOf(tail); if (ti < 0) throw new Error('inject point not found');
  html = html.slice(0, ti) + 'window.__T={S,ACT,go,render,IDS,T,get L(){return L}};\n' + html.slice(ti);
  fs.writeFileSync(path.join(SITE, 'index.html'), html);
  const HP = 8800 + Math.floor(Math.random() * 90), CP = 9500 + Math.floor(Math.random() * 90);
  web = http.createServer((q, s) => {
    const p = new URL(q.url, 'http://x').pathname;
    if (p === '/' || p === '/exam/' || p === '/quiz/') { s.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return s.end(fs.readFileSync(path.join(SITE, 'index.html'))); }
    if (p.startsWith('/shared/')) { const f = path.join(WEB, p); if (fs.existsSync(f)) { s.writeHead(200, { 'content-type': 'text/javascript' }); return s.end(fs.readFileSync(f)); } }
    s.writeHead(404); s.end('no');
  }).listen(HP, '127.0.0.1');
  const prof = path.join(TMP, 'prof');
  chr = spawn('/usr/bin/chromium', ['--headless=new', '--remote-debugging-port=' + CP, '--user-data-dir=' + prof, '--no-first-run', '--disable-gpu'], { stdio: 'ignore' });
  let targets; for (let k = 0; k < 50; k++) { try { targets = await (await fetch(`http://127.0.0.1:${CP}/json/list`)).json(); if (targets.find(t => t.type === 'page')) break; } catch (e) {} await sleep(200); }
  const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  let id = 0; const pend2 = new Map();
  ws.onmessage = m => { const x = JSON.parse(m.data); if (x.id && pend2.has(x.id)) { pend2.get(x.id)(x); pend2.delete(x.id); } };
  const cdp = (method, params = {}) => new Promise(r => { const n = ++id; pend2.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
  const ev = async expr => { const x = await cdp('Runtime.evaluate', { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true }); if (x.result.exceptionDetails) throw new Error(JSON.stringify(x.result.exceptionDetails).slice(0, 300)); return x.result.result.value; };
  const STUB = `(()=>{
const fx=new URLSearchParams(location.search).get('fx')||'ok';
const rec=window.__rec={survey:[],shown:[],posts:0};
const Q=[];for(let n=1;n<=22;n++)Q.push({id:n,status:'live',topic:'code',src:'wb',fixed:false,video:null,media:null,content:{en:{q:'Question number '+n+'?',a:['Right answer '+n,'Wrong A '+n,'Wrong B '+n,'Wrong C '+n],e:'Because '+n+'.'}}});
const J=(o,s=200)=>new Response(JSON.stringify(o),{status:s,headers:{'content-type':'application/json'}});
const realFetch=window.fetch.bind(window);
window.fetch=async(url,opts)=>{
 if(typeof url!=='string'||!url.startsWith('/api/refresher/'))return realFetch(url,opts);
 const ep=url.slice(15),b=opts&&opts.body?JSON.parse(opts.body):null;
 if(ep==='questions')return J(Q);
 if(ep==='check')return J({listed:true,held:true});
 if(ep==='attempt')return J({recorded:true,attemptId:7,score:20,total:20,passed:true,listed:false,held:true,history:null});
 if(ep==='survey/shown'){rec.shown.push(b);return J({ok:true});}
 if(ep==='survey'){rec.posts++;const f=window.__fail||0;if(f===1)throw new TypeError('offline');if(f===2)return J({error:'x'},500);if(f===3)return J({error:'bad'},400);rec.survey.push(b);return J({ok:true});}
 return J({error:'nope'},404);};
})();`;
  await cdp('Page.enable'); await cdp('Page.addScriptToEvaluateOnNewDocument', { source: STUB });
  const BASE = `http://127.0.0.1:${HP}`;
  const vp = (w, h = 820) => cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  const load = async (p, lang = 'en', clear = true) => {
    await cdp('Page.navigate', { url: BASE + '/about-blank-reset' }); await sleep(120);
    if (clear) await ev(`localStorage.clear();localStorage.setItem('refresher.lang',JSON.stringify(${JSON.stringify(lang)}))`);
    await cdp('Page.navigate', { url: BASE + p }); await sleep(700); await ev(`for(let i=0;i<40&&!window.__T;i++)await new Promise(r=>setTimeout(r,100));`);
  };
  const T = e => ev(`const T=window.__T,S=T.S;${e}`);
  const mouse = async (x, y, types = ['mouseMoved', 'mousePressed', 'mouseReleased']) => { for (const type of types) await cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, buttons: type === 'mouseReleased' ? 0 : 1 }); };
  const center = async sel => { const c = await ev(`const el=document.querySelector(${JSON.stringify(sel)});if(!el)return null;el.scrollIntoView({block:'center'});const b=el.getBoundingClientRect();return [b.left+b.width/2,b.top+b.height/2,b.left,b.width]`); if (!c) throw new Error('no ' + sel); return c; };
  const tap = async sel => { const c = await center(sel); await mouse(c[0], c[1]); await sleep(60); };
  const keyPress = async (k) => { for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: { ArrowRight: 39, ArrowLeft: 37, ArrowUp: 38, ArrowDown: 40, Home: 36, End: 35, Delete: 46, PageUp: 33, PageDown: 34 }[k] || 0 }); await sleep(40); };
  const txt = sel => ev(`const e=document.querySelector(${JSON.stringify(sel)});return e?e.innerText.replace(/\\s+/g,' ').trim():null`);
  const rec = () => ev('return JSON.parse(JSON.stringify(window.__rec))');
  // get to the result screen for a mode; picks answers so the score is known
  const toResult = async (kind, lang = 'en', fx = 'ok') => {
    await load(kind === 'quiz' ? '/quiz/?fx=' + fx : '/exam/?fx=' + fx, lang);
    if (kind === 'quiz') await T(`T.ACT.beginQuiz()`);
    else { await T(`document.getElementById('passIn').value='004399215507'`); await tap('[data-act=startTest]'); await sleep(400); await tap('[data-act=begin]'); await sleep(300); }
    await T(`S.picks=S.qs.map((q,j)=>j<${kind === 'quiz' ? 17 : 19}?q.correct:(q.correct+1)%4);${kind === 'exam' ? 'S.attemptId=7;S.listed=false;' : ''}T.go('result')`); await sleep(250);
  };
  const overflow = () => ev(`const d=document.documentElement;return {sw:d.scrollWidth,cw:d.clientWidth}`);
  const posted = [];

  await vp(390);
  // ---- exam, English ----
  await toResult('exam');
  ck('exam: heading and intro as drawn', (await txt('#survey h2')) === 'Two minutes to help us?' && (await txt('#survey p.mute')) === "Optional and anonymous. Drag each slider, or skip any question. It isn't linked to your name, and it doesn't change your result.");
  ck('exam: survey sits under the result, before the answers list', await ev(`const a=document.querySelector('.hero').getBoundingClientRect().bottom,s=document.getElementById('survey').getBoundingClientRect().top,l=document.querySelector('.rv');return s>=a-1&&(!l||l.getBoundingClientRect().top>s)`));
  ck('exam: old end-of-test comment box is gone', await ev(`return !document.getElementById('comIn')&&!document.getElementById('comments')`));
  const labels = await ev(`return [...document.querySelectorAll('#survey .lab, #survey label, #survey .svs')].map(e=>e.textContent.trim())`);
  ck('exam: sections and questions in order', JSON.stringify(labels) === JSON.stringify(['Your conversation with the safety team', 'How was your conversation with the safety team overall?', 'The staff member explained clearly why they stopped me.', 'I was treated fairly and with respect.', 'The Safety Refresher', 'The refresher was easy to use on my phone.', 'I learned something that will change how I ride.', 'How likely are you to recommend Whistler Blackcomb to a friend?', "Anything else you'd like to tell us?"]), JSON.stringify(labels));
  ck('exam: no Yes/No gate', await ev(`return !document.querySelector('[data-act=svMet]')`));
  ck('exam: 5 sliders, all unset with "Not answered" and "?"', await ev(`const s=[...document.querySelectorAll('.svsl')];return s.length===5&&s.every(e=>e.classList.contains('unset')&&!e.hasAttribute('aria-valuenow')&&e.getAttribute('aria-valuetext')==='Not answered'&&e.querySelector('.svthumb').textContent==='?'&&e.getAttribute('role')==='slider'&&e.tabIndex===0)`));
  ck('exam: textarea maxlength 1000, placeholder Optional; Send then Skip', await ev(`const t=document.getElementById('svCom');const b=[...document.querySelectorAll('#survey > button')].map(x=>x.textContent);return t.maxLength===1000&&t.placeholder==='Optional'&&b.join()==='Send,Skip'`));
  ck('exam: shown posted once on first render', (await rec()).shown.length === 1 && (await rec()).shown[0].kind === 'exam' && (await rec()).shown[0].attemptId === 7, JSON.stringify((await rec()).shown));
  await T(`T.render()`); await sleep(100); ck('exam: re-render does not post shown again', (await rec()).shown.length === 1);
  ck('touch targets: sliders, NPS, Skip/Send, Yes/No >= 44px', await ev(`return [...document.querySelectorAll('.svsl,.svnps button,#survey > button,.svseg button')].every(e=>e.getBoundingClientRect().height>=43.9)`));
  // value words
  const wordAt = async (sel, v) => { const c = await center(sel); await mouse(Math.min(c[2] + c[3] * v / 10, c[2] + c[3] - 1), c[1]); return ev(`const e=document.querySelector(${JSON.stringify(sel)});return [e.getAttribute('aria-valuenow'),e.getAttribute('aria-valuetext'),e.nextElementSibling.querySelector('.svval').textContent,e.querySelector('.svthumb').textContent]`); };
  const Q = [[0, 'Very poor'], [1, 'Very poor'], [2, 'Poor'], [3, 'Poor'], [4, 'OK'], [6, 'OK'], [7, 'Good'], [8, 'Good'], [9, 'Very good'], [10, 'Very good']];
  let okq = true, bq = ''; for (const [v, w] of Q) { const x = await wordAt('.svsl[data-k=q1]', v); if (x[0] != v || x[1] !== w || x[2] !== w || x[3] != v) { okq = false; bq += v + ':' + x + ' '; } }
  ck('quality words at 0..10 and thumb number', okq, bq);
  const AG = [[0, 'Strongly disagree'], [1, 'Strongly disagree'], [2, 'Disagree'], [3, 'Disagree'], [4, 'Somewhat disagree'], [5, 'Neither'], [6, 'Somewhat agree'], [7, 'Somewhat agree'], [8, 'Agree'], [9, 'Agree'], [10, 'Strongly agree']];
  let oka = true, ba = ''; for (const [v, w] of AG) { const x = await wordAt('.svsl[data-k=q2]', v); if (x[0] != v || x[1] !== w || x[2] !== w) { oka = false; ba += v + ':' + x + ' '; } }
  ck('agree words at 0..10', oka, ba);
  ck('slider ends: quality and agree labels', await ev(`const e=n=>[...document.querySelectorAll('.svsl[data-k='+n+'] ~ .svends span')];const a=e('q1'),b=e('q3');return a[0].textContent==='Very poor'&&a[2].textContent==='Very good'&&b[0].textContent==='Strongly disagree'&&b[2].textContent==='Strongly agree'`));
  // drag
  { const c = await center('.svsl[data-k=q3]'); await mouse(c[2] + c[3] * .2, c[1], ['mouseMoved', 'mousePressed']); await mouse(c[2] + c[3] * .7, c[1], ['mouseMoved']); await mouse(c[2] + c[3] * .7, c[1], ['mouseReleased']); }
  ck('drag sets the value under the pointer (7)', (await T(`return S.sv.v.q3`)) === 7);
  { const c = await center('.svsl[data-k=q3]'); await mouse(c[2] + c[3] * .9, c[1], ['mouseMoved', 'mousePressed']); await mouse(c[2] - 40, c[1], ['mouseMoved', 'mouseReleased']); }
  ck('drag past the ends is clamped to 0', (await T(`return S.sv.v.q3`)) === 0);
  // keyboard
  await T(`document.querySelector('.svsl[data-k=q4]').focus()`);
  await keyPress('ArrowRight'); ck('keyboard: first arrow sets the middle value (5)', (await T(`return S.sv.v.q4`)) === 5 && (await T(`return document.querySelector('.svsl[data-k=q4]').getAttribute('aria-valuenow')`)) === '5');
  await keyPress('ArrowRight'); await keyPress('ArrowUp'); ck('keyboard: arrows add 1', (await T(`return S.sv.v.q4`)) === 7);
  await keyPress('ArrowLeft'); await keyPress('ArrowDown'); ck('keyboard: arrows subtract 1', (await T(`return S.sv.v.q4`)) === 5);
  await keyPress('Home'); ck('keyboard: Home is 0', (await T(`return S.sv.v.q4`)) === 0); await keyPress('End'); ck('keyboard: End is 10', (await T(`return S.sv.v.q4`)) === 10);
  await keyPress('ArrowRight'); ck('keyboard: stays at 10', (await T(`return S.sv.v.q4`)) === 10);
  await keyPress('PageDown'); ck('keyboard: PageDown -2', (await T(`return S.sv.v.q4`)) === 8);
  await keyPress('Delete'); ck('keyboard: Delete clears back to unanswered', (await T(`const e=document.querySelector('.svsl[data-k=q4]');return S.sv.v.q4===null&&e.classList.contains('unset')&&!e.hasAttribute('aria-valuenow')&&e.getAttribute('aria-valuetext')==='Not answered'&&e.querySelector('.svthumb').textContent==='?'`)));
  // NPS
  await tap('[data-act=svNps][data-v="9"]'); ck('NPS: button pressed, others not', await ev(`const b=[...document.querySelectorAll('[data-act=svNps]')];return b.length===11&&b.filter(x=>x.getAttribute('aria-pressed')==='true').map(x=>x.textContent).join()==='9'&&b.every(x=>x.tagName==='BUTTON')`));
  await tap('[data-act=svNps][data-v="4"]'); ck('NPS: choosing another moves the selection', (await T(`return S.sv.v.nps`)) === 4);
  await tap('[data-act=svNps][data-v="4"]'); ck('NPS: tapping the chosen one again clears it (null)', (await T(`return S.sv.v.nps`)) === null);
  await tap('[data-act=svNps][data-v="10"]');
  ck('NPS ends labelled', await ev(`const s=[...document.querySelectorAll('.svnps + .svends span')].map(x=>x.textContent);return s.join('|')==='Not at all likely|Extremely likely'`));
  // comment + language switch keeps answers
  await T(`const t=document.getElementById('svCom');t.value='Nice and quick';t.dispatchEvent(new Event('input',{bubbles:true}))`);
  await ev(`const s=document.getElementById('lang');s.value='fr';s.dispatchEvent(new Event('change'))`); await sleep(200);
  ck('language switch keeps values and comment, no second shown', await T(`return S.sv.v.q3===0&&S.sv.v.nps===10&&document.getElementById('svCom').value==='Nice and quick'&&window.__rec.shown.length===1`));
  ck('language switch: heading translated', (await txt('#survey h2')) === 'Deux minutes pour nous aider ?');
  await ev(`const s=document.getElementById('lang');s.value='en';s.dispatchEvent(new Event('change'))`); await sleep(200);
  // Send
  await tap('[data-act=svSend]'); await sleep(400);
  let rc = await rec(); let p = rc.survey[0];
  ck('Send: one POST with exam payload', rc.survey.length === 1 && p.kind === 'exam' && /^[0-9a-f-]{36}$/.test(p.sessionId) && p.attemptId === 7 && p.lang === 'en', JSON.stringify(p));
  ck('Send: answered values and nulls', p.q2 === 10 && p.q3 === 0 && p.q1 === 10 && p.q4 === null && p.q5 === null && p.nps === 10 && p.comment === 'Nice and quick', JSON.stringify(p));
  ck('Send: exam payload has no metStaff and no pass number', !('metStaff' in p) && !JSON.stringify(p).match(/pass|004399/i));
  ck('Send: thank-you replaces the form', (await txt('#survey')) === 'Thank you. That helps.' && await ev(`return !document.querySelector('.svsl')&&!document.getElementById('svCom')`));
  posted.push(p);
  await T(`T.render()`); await sleep(100); ck('after Send: re-render keeps the thank-you, no second POST', (await txt('#survey')) === 'Thank you. That helps.' && (await rec()).survey.length === 1);
  const doneKeys = await ev(`return JSON.parse(localStorage.getItem('refresher.survey.done')||'[]')`);
  ck('sent session id (and attempt) are remembered in localStorage', doneKeys.includes(p.sessionId) && doneKeys.includes('a7'), JSON.stringify(doneKeys));
  // ---- Skip sends nothing and stays hidden ----
  await toResult('exam');
  await tap('.svsl[data-k=q1]'); await tap('[data-act=svSkip]'); await sleep(300);
  rc = await rec();
  ck('Skip: survey gone, nothing sent, shown counted once', !(await ev(`return !!document.getElementById('survey')`)) && rc.survey.length === 0 && rc.posts === 0 && rc.shown.length === 1);
  await T(`T.render()`); await sleep(100); ck('Skip: stays hidden after re-render (even with a touched slider)', !(await ev(`return !!document.getElementById('survey')`)) && (await rec()).shown.length === 1);
  const skippedSid = (await ev(`return JSON.parse(localStorage.getItem('refresher.survey.done')||'[]')`));
  ck('Skip: session remembered in localStorage', skippedSid.length >= 1);
  // same attempt id, new page load, survey must not come back
  await cdp('Page.navigate', { url: BASE + '/exam/?fx=ok' }); await sleep(700); await ev(`for(let i=0;i<40&&!window.__T;i++)await new Promise(r=>setTimeout(r,100));`);
  await T(`document.getElementById('passIn').value='004399215507'`); await tap('[data-act=startTest]'); await sleep(400); if (await ev(`return !!document.querySelector('[data-act=begin]')`)) await tap('[data-act=begin]'); await sleep(300);   // a saved exam in progress resumes by itself
  await T(`S.picks=S.qs.map(q=>q.correct);S.attemptId=7;S.listed=false;T.go('result')`); await sleep(250);
  ck('reload: the same attempt (id 7) never shows the survey again', !(await ev(`return !!document.getElementById('survey')`)) && (await rec()).shown.length === 0, String((await rec()).shown.length));
  await T(`S.attemptId=8;S.sv=null;T.render()`); await sleep(150);
  ck('a new attempt (id 8) does show it', await ev(`return !!document.getElementById('survey')`));

  // ---- practice mode: no survey ----
  await toResult('exam'); await T(`S.mode='practice';S.qs=S.qs.slice(0,3);S.picks=[];T.go('result')`); await sleep(200);
  ck('practice result: no survey', !(await ev(`return !!document.getElementById('survey')`)));

  // ---- quiz ----
  await toResult('quiz');
  ck('quiz: heading and intro as drawn', (await txt('#survey h2')) === 'Tell us how it went' && (await txt('#survey p.mute')) === 'Optional and anonymous. Drag each slider, or skip any question.');
  ck('quiz: result box says answers are below the survey', (await txt('.hero')).includes('Your answers and the reasons are below the survey.'));
  ck('quiz: answers and reasons stay below the survey', await ev(`const s=document.getElementById('survey').getBoundingClientRect().bottom;const l=document.querySelector('.rv');return !!l&&l.getBoundingClientRect().top>=s-1`));
  ck('quiz: Yes/No first, q1 hidden, 3 sliders', (await txt('#survey .svq .lab')) === 'Did a member of the safety team give you this quiz today?' && await ev(`return !document.querySelector('.svsl[data-k=q1]')&&document.querySelectorAll('.svsl').length===3&&[...document.querySelectorAll('.svseg button')].map(b=>b.getAttribute('aria-pressed')).join()==='false,false'&&[...document.querySelectorAll('.svsl')].map(e=>e.dataset.k).join()==='q3,q4,q5'`));
  ck('quiz: no q2 slider', await ev(`return !document.querySelector('.svsl[data-k=q2]')`));
  ck('quiz: shown posted with kind quiz and no attempt', (await rec()).shown.length === 1 && (await rec()).shown[0].kind === 'quiz' && (await rec()).shown[0].attemptId === null);
  await tap('[data-act=svMet][data-v="1"]');
  ck('quiz: Yes reveals q1 first, Yes pressed, focus stays', await ev(`const k=[...document.querySelectorAll('.svsl')].map(e=>e.dataset.k).join();return k==='q1,q3,q4,q5'&&document.querySelector('[data-act=svMet][data-v="1"]').getAttribute('aria-pressed')==='true'&&document.activeElement.dataset.v==='1'`));
  ck('quiz: q1 text', (await txt('#svl-q1')) === 'How was your conversation with the safety team?' && (await txt('#svl-q4')) === 'The quiz was easy to use on my phone.');
  await tap('.svsl[data-k=q1]'); const q1v = await T(`return S.sv.v.q1`);
  await tap('[data-act=svMet][data-v="0"]'); ck('quiz: No hides q1 again, No pressed', await ev(`return !document.querySelector('.svsl[data-k=q1]')&&document.querySelector('[data-act=svMet][data-v="0"]').getAttribute('aria-pressed')==='true'`));
  await tap('[data-act=svMet][data-v="1"]'); ck('quiz: Yes again brings q1 back with its value', (await T(`return S.sv.v.q1`)) === q1v && q1v != null);
  await tap('[data-act=svMet][data-v="0"]');
  await tap('.svsl[data-k=q5]'); await tap('[data-act=svNps][data-v="3"]');
  await tap('[data-act=svSend]'); await sleep(400);
  rc = await rec(); p = rc.survey[rc.survey.length - 1];
  ck('quiz Send: metStaff false, q1 and q2 null (even though q1 was touched), q5 and nps set', p.kind === 'quiz' && p.metStaff === false && p.q1 === null && p.q2 === null && p.q5 != null && p.nps === 3 && !('attemptId' in p), JSON.stringify(p));
  posted.push(p);
  await toResult('quiz'); await tap('[data-act=svMet][data-v="1"]'); await tap('.svsl[data-k=q1]'); await tap('[data-act=svSend]'); await sleep(400);
  p = (await rec()).survey.slice(-1)[0]; ck('quiz Send with Yes: q1 included, other untouched sliders null', p.metStaff === true && p.q1 != null && p.q3 === null && p.q4 === null && p.nps === null && p.comment === null, JSON.stringify(p)); posted.push(p);

  // ---- offline tolerance ----
  await toResult('quiz', 'en', 'ok'); await T(`window.__fail=1`); await tap('[data-act=svNps][data-v="6"]'); const t0 = Date.now(); await tap('[data-act=svSend]');
  await sleep(500); ck('offline: nothing in the queue yet, retry pending (button disabled)', await ev(`return document.querySelector('[data-act=svSend]').disabled===true&&!localStorage.getItem('refresher.survey.queue')`));
  await sleep(2400); rc = await rec();
  const qd = await ev(`return JSON.parse(localStorage.getItem('refresher.survey.queue')||'[]')`);
  ck('offline: retried once after ~2 s, then queued, thank-you shown', rc.posts >= 2 && Date.now() - t0 >= 2000 && qd.length === 1 && qd[0].nps === 6 && (await txt('#survey')) === 'Thank you. That helps.', JSON.stringify({ posts: rc.posts, qd }));
  await T(`window.__fail=0`);
  await cdp('Page.navigate', { url: BASE + '/' }); await sleep(900);
  ck('queue flushed on the next load of /', (await ev(`return localStorage.getItem('refresher.survey.queue')`)) === '[]' && (await rec()).survey.length === 1 && (await rec()).survey[0].nps === 6, JSON.stringify(await rec()));
  posted.push((await rec()).survey[0]);
  // server error (5xx) twice -> queued; a 400 -> dropped, not queued
  await toResult('exam'); await T(`window.__fail=2`); await tap('[data-act=svSend]'); await sleep(2900);
  ck('500 twice: queued', (await ev(`return JSON.parse(localStorage.getItem('refresher.survey.queue')||'[]').length`)) === 1);
  await T(`window.__fail=0`); await cdp('Page.navigate', { url: BASE + '/quiz/' }); await sleep(900);
  ck('queue flushed on /quiz/ too', (await ev(`return localStorage.getItem('refresher.survey.queue')`)) === '[]');
  await toResult('exam'); await T(`window.__fail=3`); await tap('[data-act=svSend]'); await sleep(600);
  ck('400 from the server: thank-you shown, not queued, not retried', (await txt('#survey')) === 'Thank you. That helps.' && (await ev(`return localStorage.getItem('refresher.survey.queue')`)) === null);

  // ---- the payloads the page produced are accepted by the real server ----
  let accepted = true, why = '';
  for (const q of posted) { const x = await call('POST', '/api/refresher/survey', { ...q, sessionId: uuid(), attemptId: q.attemptId ? A5 : undefined }, null); if (x.s !== 200 || x.j.duplicate) { accepted = false; why += x.text + ' '; } }
  ck('real server accepts every payload the page sent (' + posted.length + ')', accepted && posted.length >= 4, why);

  // ---- all 6 languages: every key present, rendered, no English left ----
  const EN = await T(`return T.T.en`);
  const SVK = Object.keys(EN).filter(k => /^sv/.test(k));
  for (const lang of ['en', 'fr', 'es', 'ja', 'pt', 'ru']) {
    const tr = await T(`return T.T[${JSON.stringify(lang)}]`);
    ck(`${lang}: every survey key present (${SVK.length}), word lists 5 and 7 long`, SVK.every(k => k in tr && (Array.isArray(EN[k]) ? tr[k].length === EN[k].length && tr[k].every(x => x && x.length) : typeof tr[k] === 'string' && tr[k].length)), SVK.filter(k => !(k in tr)).join());
    for (const kind of ['exam', 'quiz']) {
      await toResult(kind, lang); if (kind === 'quiz') await tap('[data-act=svMet][data-v="1"]');
      const body = await ev(`const c=document.getElementById('survey').cloneNode(true);c.querySelectorAll('.mt').forEach(e=>e.remove());return c.textContent.replace(/\\s+/g,' ')`);
      const used = kind === 'exam' ? ['svExH', 'svExP', 'svSec1', 'svSec2', 'svQ1e', 'svQ2', 'svQ3', 'svQ4e', 'svQ5', 'svNps', 'svNpsLo', 'svNpsHi', 'svCom', 'svSend', 'svSkip', 'svNA'] : ['svQzH', 'svQzP', 'svMet', 'svYes', 'svNo', 'svQ1z', 'svQ3', 'svQ4z', 'svQ5', 'svNps', 'svNpsLo', 'svNpsHi', 'svCom', 'svSend', 'svSkip', 'svNA'];
      const miss = used.filter(k => !body.includes(tr[k].replace(/\s+/g, ' ')));
      ck(`${lang} ${kind}: survey rendered in the language`, miss.length === 0, miss.join());
      if (lang !== 'en') { const eng = used.filter(k => tr[k] !== EN[k] && body.includes(EN[k].replace(/\s+/g, ' ')) && !tr[k].includes(EN[k])); ck(`${lang} ${kind}: no English left`, eng.length === 0, eng.join()); }
      ck(`${lang} ${kind}: result sub line`, kind === 'exam' || (await txt('.hero')).includes(tr.svQzSub));
      await T(`document.querySelector('.svsl').focus()`); await keyPress('End');
      ck(`${lang} ${kind}: value word translated at 10`, kind === 'exam' ? (await ev(`return document.querySelector('.svsl .svthumb').textContent`)) === '10' && (await ev(`return document.querySelector('.svsl').getAttribute('aria-valuetext')`)) === tr.svQual[4] : (await ev(`return document.querySelector('.svsl').getAttribute('aria-valuetext')`)) === tr.svQual[4]);
      await keyPress('Home'); await T(`document.querySelectorAll('.svsl')[1].focus()`); await keyPress('End');
      ck(`${lang} ${kind}: agree word at 10`, (await ev(`return document.querySelectorAll('.svsl')[1].getAttribute('aria-valuetext')`)) === tr.svAgr[6]);
    }
  }

  // ---- layout: no sideways scroll at the widths of the 4.3 harness; survey visible and inside the column ----
  for (const kind of ['exam', 'quiz']) {
    await toResult(kind); if (kind === 'quiz') await tap('[data-act=svMet][data-v="1"]');
    for (const w of [320, 390, 834, 1024, 1280, 1440]) {
      await vp(w); await sleep(250); const o = await overflow();
      ck(`${kind} survey @${w}: no horizontal scroll`, o.sw <= o.cw, JSON.stringify(o));
      const g = await ev(`const s=document.getElementById('survey').getBoundingClientRect(),a=document.getElementById('app').getBoundingClientRect();return {l:s.left,r:s.right,al:a.left,ar:a.right,w:s.width,nps:[...document.querySelectorAll('.svnps button')].map(b=>b.getBoundingClientRect().width)}`);
      ck(`${kind} survey @${w}: inside the app column`, g.l >= g.al - 1 && g.r <= g.ar + 1, JSON.stringify(g));
      if (w >= 834) ck(`${kind} survey @${w}: follows the 760px result column`, g.w <= 760.5, String(g.w));
    }
    for (const lang of ['ru', 'ja', 'pt', 'es', 'fr']) { await toResult(kind, lang); await vp(320); if (kind === 'quiz') await tap('[data-act=svMet][data-v="1"]'); await sleep(200); const o = await overflow(); ck(`${lang} ${kind} survey @320: no horizontal scroll`, o.sw <= o.cw, JSON.stringify(o)); }
    await vp(390);
  }
  // dark scheme still readable: thumb and text use the theme variables
  await toResult('exam'); await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }); await sleep(150);
  ck('dark scheme: thumb background follows the theme', await ev(`const c=getComputedStyle(document.querySelector('.svthumb')).backgroundColor;const b=getComputedStyle(document.body).backgroundColor;return c!=='rgb(255, 255, 255)'||b==='rgb(255, 255, 255)'`));
  await cdp('Emulation.setEmulatedMedia', { features: [] });
  await cleanup(fails.length ? 1 : 0);
} catch (e) { fails.push('HARNESS ERROR: ' + (e.stack || e.message)); await cleanup(1); }
