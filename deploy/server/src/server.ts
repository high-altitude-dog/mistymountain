// Misty Mountain Safety API: staff app sync, Quick Sandbag list, Safety Refresher and admin panel.
import Fastify, { FastifyReply, FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import pg from 'pg';
import { createHmac, createHash, createCipheriv, createDecipheriv, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { readFileSync, existsSync, mkdirSync, createReadStream, statSync, readdirSync } from 'node:fs';
import { writeFile, open as fopen, unlink, stat, rename } from 'node:fs/promises';
import { probeMedia, MEDIA_LIMITS } from './media.js';
import path from 'node:path';
import { addDemo, addDemoSurvey } from './demo.js';
import { namesMode, installNames } from './names.js';

const env = (k: string, d?: string) => {
  const v = process.env[k] ?? d;
  if (v === undefined) throw new Error(`Missing environment variable ${k}`);
  return v;
};
const PORT = +env('PORT', '8080');
const SECRET = env('SECRET');
const WEB = env('WEB_DIR', path.resolve('..', 'web'));
const DBDIR = env('DB_DIR', path.resolve('..', 'db'));
const AUDIO = env('AUDIO_DIR', path.resolve('.', 'data', 'audio'));
const PASS_MARK = 18, TEST_LEN = 20, RETENTION = '25 months', LOCK_AFTER = 5, LOCK_FOR = '2 hours';
const OUTCOMES = ['fb', 'qs', 'san']; // 1.13: 'Quiz with incentive' is now Feedback + quiz_incentive; old phones' 'inc' is mapped on the way in
const LIVEISH = ['live', 'exam', 'quiz', 'both'], MAX_PINS = 10; // 4.1: pinned questions are live too
const LANGS = ['en', 'fr', 'es', 'ja', 'pt', 'ru'];
mkdirSync(AUDIO, { recursive: true });
const MEDIA = path.join(AUDIO, 'media'); // inside the misty-audio volume so uploads survive rebuilds
mkdirSync(path.join(MEDIA, 'tmp'), { recursive: true });

const pool = new pg.Pool({ connectionString: env('DATABASE_URL'), max: 10 });
const q = (text: string, params: unknown[] = []) => pool.query(text, params);

// ---------- auth ----------
const hashPin = (pin: string) => { const salt = randomBytes(16); return salt.toString('hex') + ':' + scryptSync(pin, salt, 32).toString('hex'); };
const checkPin = (pin: string, stored: string) => {
  const [s, h] = stored.split(':');
  const a = scryptSync(pin, Buffer.from(s, 'hex'), 32), b = Buffer.from(h, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
};
const b64 = (s: string) => Buffer.from(s).toString('base64url');
const sign = (body: string) => createHmac('sha256', SECRET).update(body).digest('base64url');
type Who = { c: string; r: 'staff' | 'admin'; n: string; exp: number };
const makeToken = (w: Omit<Who, 'exp'>, days = 14) => { const body = b64(JSON.stringify({ ...w, exp: Date.now() + days * 864e5 })); return body + '.' + sign(body); };
function readToken(req: FastifyRequest): Who | null {
  const h = req.headers.authorization || '';
  const t = h.startsWith('Bearer ') ? h.slice(7) : (req.query as any)?.t;
  if (!t || typeof t !== 'string') return null;
  const [body, sig] = t.split('.');
  if (!body || !sig || sign(body) !== sig) return null;
  try { const w = JSON.parse(Buffer.from(body, 'base64url').toString()) as Who; return w.exp > Date.now() ? w : null; } catch { return null; }
}
class HttpError extends Error { constructor(public code: number, msg: string) { super(msg); } }
const need = (req: FastifyRequest, role?: 'admin') => {
  const w = readToken(req);
  if (!w) throw new HttpError(401, 'Sign in again');
  if (role === 'admin' && w.r !== 'admin') throw new HttpError(403, 'Admins only');
  return w;
};
// The Lift Access password is stored encrypted (AES-256-GCM, key derived from SECRET) so admins can reveal it.
const encKey = createHash('sha256').update('lift:' + SECRET).digest();
const encrypt = (t: string) => { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', encKey, iv); const d = Buffer.concat([c.update(t, 'utf8'), c.final()]); return [iv, c.getAuthTag(), d].map(b => b.toString('base64url')).join('.'); };
const decrypt = (t: string) => { const [iv, tag, d] = t.split('.').map(x => Buffer.from(x, 'base64url')); const c = createDecipheriv('aes-256-gcm', encKey, iv); c.setAuthTag(tag); return Buffer.concat([c.update(d), c.final()]).toString('utf8'); };
const genSecret = (n: number) => { const a = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'; let out = ''; for (const b of randomBytes(n)) out += a[b % a.length]; return out; };
const getSetting = async (k: string) => (await q('SELECT value FROM settings WHERE key=$1', [k])).rows[0]?.value;
const setSetting = (k: string, v: unknown) => q('INSERT INTO settings(key,value) VALUES($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value', [k, JSON.stringify(v)]);
const audit = (who: string | null, action: string, detail: unknown = null) => q('INSERT INTO audit(who,action,detail) VALUES($1,$2,$3)', [who, action, JSON.stringify(detail)]);

// Simple per-IP rate limit for the public refresher endpoints.
const hits = new Map<string, number[]>();
const limit = (req: FastifyRequest, max = 30, ms = 60_000) => {
  const now = Date.now(), k = req.ip, a = (hits.get(k) || []).filter(t => now - t < ms);
  a.push(now); hits.set(k, a);
  if (a.length > max) throw new HttpError(429, 'Too many requests. Try again in a minute.');
};

// ---------- zones (2.1): staff pick a zone; admins draw each zone's geofence on the map ----------
type LL = [number, number];
type Zone = { id: string; name: string; mountain: 'B' | 'W'; polygon: LL[] | null; hidden: boolean; exits?: string[] };
// 1.9 Wet weather mode replaces 3.2's tapping-tips switch; until it is first set, it follows the old switch.
const wetWeather = async () => { const v = await getSetting('wet_weather'); return typeof v === 'boolean' ? v : (await getSetting('tap_tips')) === true; };
// 1.9: 0 to 4 exit routes per zone, in order, each a short name.
const checkExits = (x: any, zone: string): string[] => {
  if (x == null) return [];
  if (!Array.isArray(x) || x.length > 4) throw new HttpError(400, `${zone}: up to 4 exit routes`);
  const out = x.map((e: any) => str(e, 40).trim().replace(/\s+/g, ' ')).filter(Boolean);
  if (new Set(out.map(e => e.toLowerCase())).size !== out.length) throw new HttpError(400, `${zone}: two exit routes have the same name`);
  return out;
};
const MAP_BOUNDS: [LL, LL] = [[50.09327, -122.95624], [50.12234, -122.89581]]; // same as the staff app
const ZB = (() => { const [[s, w], [n, e]] = MAP_BOUNDS, dl = (n - s) * 0.05, dg = (e - w) * 0.05; return { s: s - dl, n: n + dl, w: w - dg, e: e + dg }; })();
// A rectangle of w x h metres centred on lat,lng (corners clockwise from north-west).
const rect = (lat: number, lng: number, w: number, h: number): LL[] => {
  const dLat = h / 2 / 111320, dLng = w / 2 / (111320 * Math.cos(lat * Math.PI / 180)), r = (x: number) => +x.toFixed(6);
  return [[r(lat + dLat), r(lng - dLng)], [r(lat + dLat), r(lng + dLng)], [r(lat - dLat), r(lng + dLng)], [r(lat - dLat), r(lng - dLng)]];
};
const ZONE_SEED: Zone[] = [
  ['jackpot', 'Jackpot', 'B'], ['c-landing', 'C-Landing', 'B'], ['1010', '1010', 'B'], ['sulphur-alley', 'Sulphur Alley', 'B'],
  ['blackcomb-base', 'Blackcomb Base', 'B'], ['whistler-base', 'Whistler Base', 'W'], ['the-office', 'The Office', 'B'],
].map(([id, name, mountain]) => ({ id, name, mountain: mountain as 'B' | 'W', hidden: false,
  polygon: id === 'blackcomb-base' ? rect(50.1152, -122.9476, 400, 250) : id === 'whistler-base' ? rect(50.1128, -122.9545, 400, 250) : null }));
// Do segments ab and cd cross (touching at a shared end point does not count)?
const cross = (a: LL, b: LL, c: LL, d: LL) => {
  const o = (p: LL, q: LL, r: LL) => Math.sign((q[1] - p[1]) * (r[0] - p[0]) - (q[0] - p[0]) * (r[1] - p[1]));
  const on = (p: LL, q: LL, r: LL) => Math.min(p[0], r[0]) <= q[0] && q[0] <= Math.max(p[0], r[0]) && Math.min(p[1], r[1]) <= q[1] && q[1] <= Math.max(p[1], r[1]);
  const o1 = o(a, b, c), o2 = o(a, b, d), o3 = o(c, d, a), o4 = o(c, d, b);
  if (o1 !== o2 && o3 !== o4 && o1 && o2 && o3 && o4) return true;
  return (!o1 && on(a, c, b)) || (!o2 && on(a, d, b)) || (!o3 && on(c, a, d)) || (!o4 && on(c, b, d));
};
function checkPolygon(p: unknown, name: string): LL[] | null {
  if (p == null) return null;
  if (!Array.isArray(p) || p.length < 3 || p.length > 40) throw new HttpError(400, `${name}: a geofence needs 3 to 40 corners`);
  const pts = p.map(x => { if (!Array.isArray(x) || x.length !== 2 || !x.every(n => typeof n === 'number' && isFinite(n))) throw new HttpError(400, `${name}: each corner must be [lat, lng]`); return [+x[0].toFixed(6), +x[1].toFixed(6)] as LL; });
  if (pts.some(([la, lo]) => la < ZB.s || la > ZB.n || lo < ZB.w || lo > ZB.e)) throw new HttpError(400, `${name}: every corner must be on the map`);
  const n = pts.length;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (j === i + 1 || (i === 0 && j === n - 1)) continue; // neighbouring edges share a corner
    if (cross(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n])) throw new HttpError(400, `${name}: the geofence's edges cross each other. Move or undo corners so the outline doesn't cross itself.`);
  }
  // Repeated corners or a zero-area outline are mistakes too.
  let area = 0; for (let i = 0; i < n; i++) { const [a, b] = [pts[i], pts[(i + 1) % n]]; area += a[1] * b[0] - b[1] * a[0]; }
  if (Math.abs(area) < 1e-9) throw new HttpError(400, `${name}: the geofence has no area`);
  return pts;
}

const digits = (s: unknown) => String(s ?? '').replace(/\D/g, '');
const str = (s: unknown, max = 2000) => String(s ?? '').slice(0, max);

// ---------- boot ----------
async function migrate() {
  await q(readFileSync(path.join(DBDIR, 'schema.sql'), 'utf8'));
  // Seed questions are inserted once each; deleting one later does not bring it back.
  const seedFile = path.join(DBDIR, 'seed-questions.json');
  if (existsSync(seedFile)) {
    const seed = JSON.parse(readFileSync(seedFile, 'utf8'));
    let done: number[] = await getSetting('seed_done');
    if (!done) {
      const { rows: [{ n }] } = await q('SELECT count(*)::int n FROM questions');
      done = n ? seed.filter((s: any) => s.id <= 50).map((s: any) => s.id) : [];
    }
    let added = 0;
    for (const s of seed) {
      if (done.includes(s.id)) continue;
      const r = await q('INSERT INTO questions(id,status,topic,src,video,content,author,fixed_order) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (id) DO NOTHING',
        [s.id, 'live', s.topic, s.src, s.video ? JSON.stringify(s.video) : null, JSON.stringify(s.content), s.author || 'bank v0.3', !!s.fixed]);
      added += r.rowCount || 0; done.push(s.id);
    }
    await setSetting('seed_done', done);
    await q("SELECT setval('questions_id_seq', GREATEST((SELECT max(id) FROM questions), 1))");
    if (added) console.log(`Seeded ${added} questions`);
  }
  const code = (process.env.ADMIN_CODE || '').toUpperCase(), pin = process.env.ADMIN_PIN || '';
  if (/^[A-Z]{4}$/.test(code) && pin) {
    const { rowCount } = await q('SELECT 1 FROM staff WHERE code=$1', [code]);
    if (!rowCount) { await q('INSERT INTO staff(code,name,role,pin_hash) VALUES($1,$2,$3,$4)', [code, process.env.ADMIN_NAME || 'Administrator', 'admin', hashPin(pin)]); console.log('Created admin', code); }
  }
  if (!(await getSetting('lift_user'))) {
    await setSetting('lift_user', process.env.LIFT_USER || 'liftaccess-' + genSecret(4).toLowerCase());
    await setSetting('lift_pass', encrypt(process.env.LIFT_PASSWORD || genSecret(24)));
    await setSetting('lift_changed', { at: new Date(), by: 'install' });
  }
  await q("DELETE FROM settings WHERE key='lift_key'");
  if (!(await getSetting('zones'))) { await setSetting('zones', ZONE_SEED); console.log('Seeded zones'); }
}
// 1.10: a Quick Sandbag hold starts at 00:00 America/Vancouver on the calendar day after the event (DST-safe in SQL).
const HOLD_FROM_SQL = (ts: string) => `((date_trunc('day', (${ts}) AT TIME ZONE 'America/Vancouver') + interval '1 day') AT TIME ZONE 'America/Vancouver')`;
// Move every pending pass whose hold has started onto the Quick Sandbag list (the only table Lift Access reads).
let promoting: Promise<void> | null = null;
async function promotePending(): Promise<void> {
  if (promoting) return promoting;
  promoting = (async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query('SELECT * FROM sandbag_pending WHERE closed_at IS NULL AND hold_from <= now() ORDER BY hold_from FOR UPDATE SKIP LOCKED');
      for (const p of rows) {
        const ins = await client.query(`INSERT INTO sandbag(pass_number,first_ref,listed_at,hold_from,demo) VALUES($1,$2,$3,$4,$5)
          ON CONFLICT (pass_number) WHERE cleared_at IS NULL DO NOTHING RETURNING id`, [p.pass_number, p.first_ref, p.added_at, p.hold_from, p.demo]);
        let sid = ins.rows[0]?.id, how = 'moved to list';
        if (!sid) { sid = (await client.query('SELECT id FROM sandbag WHERE pass_number=$1 AND cleared_at IS NULL', [p.pass_number])).rows[0]?.id; how = 'already on list'; }
        await client.query("UPDATE sandbag_pending SET closed_at=now(), closed_how=$2, closed_by='system', sandbag_id=$3 WHERE id=$1", [p.id, how, sid]);
        await client.query('UPDATE attempts SET sandbag_id=$2 WHERE pending_id=$1 AND sandbag_id IS NULL', [p.id, sid]);
      }
      await client.query('COMMIT');
      if (rows.length) await audit('system', 'holds started', { passes: rows.length });
    } catch (err) { await client.query('ROLLBACK'); throw err; } finally { client.release(); promoting = null; }
  })();
  return promoting;
}
async function retention() {
  const r1 = await q(`DELETE FROM events WHERE started_at < now() - interval '${RETENTION}'`);
  const r2 = await q(`DELETE FROM attempts WHERE finished_at < now() - interval '${RETENTION}'`);
  const r3 = await q(`DELETE FROM sandbag WHERE cleared_at IS NOT NULL AND cleared_at < now() - interval '${RETENTION}'`);
  await q(`DELETE FROM observations WHERE seen_at < now() - interval '${RETENTION}'`);
  await q(`DELETE FROM sandbag_pending WHERE closed_at IS NOT NULL AND closed_at < now() - interval '${RETENTION}'`);
  const r4 = await q(`DELETE FROM audit WHERE at < now() - interval '${RETENTION}'`);
  const n = (r1.rowCount || 0) + (r2.rowCount || 0) + (r3.rowCount || 0) + (r4.rowCount || 0);
  if (n) await audit('system', 'retention', { events: r1.rowCount, attempts: r2.rowCount, sandbag: r3.rowCount, audit: r4.rowCount });
}

const app = Fastify({ logger: { level: 'info' }, trustProxy: true, bodyLimit: 2 * 1024 * 1024 });
const NAMES = namesMode(process.env.MISTY_NAMES); // 'preuat' (default) shows Blackloam/Whisker; 'real' shows Blackcomb/Whistler
installNames(app, NAMES);
app.setErrorHandler((err: any, _req, reply) => {
  const code = err instanceof HttpError ? err.code : err.statusCode && err.statusCode < 500 ? err.statusCode : 500;
  if (code >= 500) app.log.error(err);
  reply.code(code).send({ error: code >= 500 ? 'Server error' : err.message });
});
app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: 9 * 1024 * 1024 }, (_r, body, done) => done(null, body));
app.addContentTypeParser(/^audio\//, { parseAs: 'buffer', bodyLimit: 12 * 1024 * 1024 }, (_r, body, done) => done(null, body));

// ---------- health and auth ----------
app.get('/api/health', async () => { await q('SELECT 1'); return { ok: true, names: NAMES, time: new Date().toISOString() }; });

app.post('/api/auth/login', async (req) => {
  limit(req, 20);
  const b = req.body as any || {};
  const code = str(b.code, 4).toUpperCase(), pin = str(b.pin, 32);
  const { rows: [s] } = await q('SELECT * FROM staff WHERE code=$1 AND active', [code]);
  // Brute-force protection: 5 wrong PINs lock the account for 2 hours (an admin can unlock it sooner).
  if (s && s.locked_until && new Date(s.locked_until) > new Date()) {
    await audit(code, 'login refused: locked');
    throw new HttpError(423, `This account is locked after ${LOCK_AFTER} wrong PINs. Try again after ${new Date(s.locked_until).toLocaleTimeString('en-CA', { timeZone: 'America/Vancouver', hour: '2-digit', minute: '2-digit', hour12: false })} (Pacific), or ask an admin to unlock it.`);
  }
  if (!s || !checkPin(pin, s.pin_hash)) {
    if (s) {
      const { rows: [u] } = await q(`UPDATE staff SET
        locked_until = CASE WHEN failed_count + 1 >= $2 THEN now() + interval '${LOCK_FOR}' ELSE locked_until END,
        failed_count = CASE WHEN failed_count + 1 >= $2 THEN 0 ELSE failed_count + 1 END
        WHERE code=$1 RETURNING failed_count, locked_until`, [code, LOCK_AFTER]);
      if (u.locked_until && new Date(u.locked_until) > new Date()) {
        await audit(code, 'account locked', { until: u.locked_until });
        throw new HttpError(423, `Wrong PIN. That was the ${LOCK_AFTER}th wrong PIN, so this account is now locked for 2 hours. An admin can unlock it sooner.`);
      }
      await audit(code, 'login failed', { attempt: u.failed_count });
      if (u.failed_count >= LOCK_AFTER - 2) throw new HttpError(401, `Staff code or PIN not recognised. ${LOCK_AFTER - u.failed_count} more wrong PIN${LOCK_AFTER - u.failed_count > 1 ? 's' : ''} will lock this account for 2 hours.`);
    } else await audit(code, 'login failed');
    throw new HttpError(401, 'Staff code or PIN not recognised');
  }
  await q('UPDATE staff SET last_seen=now(), failed_count=0, locked_until=NULL WHERE code=$1', [code]);
  return { token: makeToken({ c: s.code, r: s.role, n: s.name }), staff: { code: s.code, name: s.name, role: s.role } };
});
app.get('/api/me', async (req) => { const w = need(req); return { code: w.c, name: w.n, role: w.r }; });

// ---------- staff app ----------
// 1.9: a guest description is plain words (colour, pattern, wear, age, sex). Keep only short word-like keys and values,
// so nothing that looks like markup is ever stored; the shared sketch also checks every value against its own lists.
const DESC_WORD = /^[A-Za-z0-9 \-–\/]{1,40}$/;
function cleanDesc(v: any, depth = 0): any {
  if (typeof v === 'string') return DESC_WORD.test(v) ? v : undefined;
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  if (depth >= 4 || v == null) return undefined; // desc > pat > part > cols
  if (Array.isArray(v)) return v.slice(0, 6).map(x => cleanDesc(x, depth + 1) ?? null);
  if (typeof v !== 'object') return undefined;
  const out: any = {};
  for (const [k, x] of Object.entries(v).slice(0, 30)) { if (!DESC_WORD.test(k)) continue; const c = cleanDesc(x, depth + 1); if (c !== undefined) out[k] = c; }
  return out;
}
type InEvent = { test?: boolean; observation_ref?: string; map?: boolean; ref: string; short: string; mountain: string; start: string; later?: boolean; obs: string[]; observed?: any; logged?: any; guest?: any; sev?: number; out: string; qi?: boolean; notes?: string };
type LinkConflict = { ref: string; observation: string; by: string };
async function saveEvent(e: InEvent, staff: string, linkConflicts: LinkConflict[] = []) {
  if (!/^[A-Z]{4}-[BW]-\d{8}-\d{6}-[0-9A-Z]{8}$/.test(e.ref || '')) throw new Error('Bad reference');
  if (e.out === 'inc') { e.out = 'fb'; e.qi = true; } // a phone queued before 1.13
  if (!OUTCOMES.includes(e.out)) throw new Error('Bad outcome');
  if (e.ref.slice(0, 4) !== staff) throw new Error('Reference belongs to another staff code');
  if (e.guest && e.guest.desc) e.guest.desc = cleanDesc(e.guest.desc);
  const cred = e.guest && e.guest.cred ? digits(e.guest.cred).slice(0, 32) : null;
  if (e.out === 'qs' && !cred) throw new Error('Quick Sandbag needs a pass number');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const r = await client.query(`INSERT INTO events(ref,short_code,mountain,staff_code,started_at,entered_later,observations,observed,logged,guest,pass_number,severity,outcome,notes,quiz_incentive)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) ON CONFLICT (ref) DO NOTHING`,
      [e.ref, str(e.short, 8), e.mountain === 'W' ? 'W' : 'B', staff, new Date(e.start), !!e.later, (e.obs || []).map(o => str(o, 200)).slice(0, 10),
       e.observed ? JSON.stringify(e.observed) : null, e.logged ? JSON.stringify(e.logged) : null, e.guest ? JSON.stringify(e.guest) : null, cred,
       e.sev == null ? null : Math.max(0, Math.min(100, Math.round(e.sev))), e.out, str(e.notes, 4000), e.out === 'fb' && e.qi === true]);
    // 1.10: the hold starts at 00:00 the day after the event. A pass already held, or already waiting, keeps its earlier start.
    if (r.rowCount && e.out === 'qs' && cred && e.test !== true) { // test events never hold a pass
      const held = await client.query('SELECT 1 FROM sandbag WHERE pass_number=$1 AND cleared_at IS NULL', [cred]);
      if (!held.rowCount) await client.query(`INSERT INTO sandbag_pending(pass_number,first_ref,event_at,hold_from,added_by) VALUES($1,$2,$3,${HOLD_FROM_SQL('$3::timestamptz')},$4)
        ON CONFLICT (pass_number) WHERE closed_at IS NULL DO NOTHING`, [cred, e.ref, new Date(e.start), staff]);
    }
    if (r.rowCount && e.map === false) await client.query('UPDATE events SET map_missing=true WHERE ref=$1', [e.ref]);
    if (r.rowCount && e.test === true) await client.query('UPDATE events SET test=true WHERE ref=$1', [e.ref]);
    // 1.9: an event started from an observation links both. First save wins; a later one still saves its event.
    if (r.rowCount && e.observation_ref && /^OBS-/.test(e.observation_ref)) {
      await client.query('UPDATE events SET observation_ref=$2 WHERE ref=$1', [e.ref, str(e.observation_ref, 60)]);
      const l = await client.query('UPDATE observations SET event_ref=$2, event_by=$3 WHERE ref=$1 AND event_ref IS NULL RETURNING ref', [e.observation_ref, e.ref, staff]);
      if (!l.rowCount) { const { rows: [o] } = await client.query('SELECT event_by FROM observations WHERE ref=$1', [e.observation_ref]); if (o) linkConflicts.push({ ref: e.ref, observation: e.observation_ref, by: o.event_by }); }
    }
    await client.query('COMMIT');
    if (r.rowCount && e.out === 'qs') promotePending().catch(err => app.log.error(err)); // an event entered late may already be due
    return r.rowCount ? 'saved' : 'already saved';
  } catch (err) { await client.query('ROLLBACK'); throw err; } finally { client.release(); }
}
app.post('/api/events', async (req) => {
  const w = need(req);
  const list = ((req.body as any)?.events || []) as InEvent[];
  const saved: string[] = [], errors: { ref: string; error: string }[] = [];
  const linkConflicts: LinkConflict[] = [];
  for (const e of list.slice(0, 200)) {
    try { await saveEvent(e, w.c, linkConflicts); saved.push(e.ref); }
    catch (err: any) { errors.push({ ref: e?.ref, error: err.message }); }
  }
  return { saved, errors, alreadyStarted: linkConflicts }; // 'Already started by <code>' (the event itself is saved)
});
app.put('/api/events/:ref/audio', async (req) => {
  const w = need(req);
  const ref = (req.params as any).ref as string;
  const { rows: [e] } = await q('SELECT staff_code FROM events WHERE ref=$1', [ref]);
  if (!e) throw new HttpError(404, 'Sync the event first');
  if (e.staff_code !== w.c && w.r !== 'admin') throw new HttpError(403, 'Not your event');
  const buf = req.body as Buffer;
  if (!Buffer.isBuffer(buf) || !buf.length) throw new HttpError(400, 'No audio');
  const type = (req.headers['content-type'] || 'audio/webm').split(';')[0];
  const ext = type.includes('mp4') || type.includes('aac') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
  const file = ref.replace(/[^A-Z0-9-]/g, '') + '.' + ext;
  await writeFile(path.join(AUDIO, file), buf);
  await q('UPDATE events SET audio_path=$2 WHERE ref=$1', [ref, file]);
  return { ok: true };
});
app.get('/api/events/history', async (req) => {
  need(req);
  const pass = digits((req.query as any).pass);
  if (pass.length < 6) return [];
  const { rows } = await q(`SELECT ref, short_code short, started_at start, observations obs, severity sev, outcome out, quiz_incentive qi, staff_code staff, observed, mountain
    FROM events WHERE pass_number=$1 ORDER BY started_at DESC LIMIT 50`, [pass]);
  const { rows: [sb] } = await q('SELECT listed_at FROM sandbag WHERE pass_number=$1 AND cleared_at IS NULL', [pass]);
  const { rows: [pd] } = sb ? { rows: [] as any[] } : await q('SELECT hold_from FROM sandbag_pending WHERE pass_number=$1 AND closed_at IS NULL', [pass]);
  return { events: rows, listedSince: sb ? sb.listed_at : null, holdFrom: pd ? pd.hold_from : null };
});

// ---------- Lift Access (read-only, HTTP Basic authentication) ----------
let lastReadWrite = 0;
const same = (x: string, y: string) => timingSafeEqual(createHash('sha256').update(x).digest(), createHash('sha256').update(y).digest());
app.get('/api/lift/sandbag', async (req, reply) => {
  limit(req, 60);   // rate-limited rather than locked, so a stranger can't lock Lift Access out
  const h = req.headers.authorization || '';
  const pair = h.startsWith('Basic ') ? Buffer.from(h.slice(6), 'base64').toString('utf8') : '';
  const i = pair.indexOf(':'), u = i < 0 ? '' : pair.slice(0, i), pw = i < 0 ? '' : pair.slice(i + 1);
  const okUser = same(u, await getSetting('lift_user')), okPass = same(pw, decrypt(await getSetting('lift_pass')));
  if (!okUser || !okPass) {
    reply.header('www-authenticate', 'Basic realm="Misty Quick Sandbag List", charset="UTF-8"');
    throw new HttpError(401, 'Wrong API user or password');
  }
  if (Date.now() - lastReadWrite > 30_000) { lastReadWrite = Date.now(); await setSetting('lift_last_read', new Date()); }
  await promotePending().catch(err => app.log.error(err)); // holds that started at 00:00 appear on the first read after
  const { rows } = await q('SELECT pass_number, listed_at, hold_from FROM sandbag WHERE cleared_at IS NULL AND NOT demo AND pass_number NOT LIKE \'999%\' AND hold_from <= now() ORDER BY listed_at');
  reply.header('cache-control', 'no-store');
  if ((req.query as any).format === 'csv') {
    reply.type('text/csv; charset=utf-8');
    return 'pass_number,listed_at,hold_from\n' + rows.map(r => `${r.pass_number},${r.listed_at.toISOString()},${r.hold_from.toISOString()}`).join('\n') + '\n';
  }
  return { generated: new Date().toISOString(), count: rows.length, passes: rows };
});

// ---------- Safety Refresher (public) ----------
app.post('/api/refresher/check', async (req) => {
  limit(req);
  const pass = digits((req.body as any)?.pass);
  if (pass.length < 6) throw new HttpError(400, 'Pass number too short');
  await promotePending().catch(() => {});
  const { rows: [sb] } = await q('SELECT listed_at FROM sandbag WHERE pass_number=$1 AND cleared_at IS NULL', [pass]);
  if (sb) return { listed: true, held: true };
  const { rows: [pd] } = await q('SELECT hold_from FROM sandbag_pending WHERE pass_number=$1 AND closed_at IS NULL', [pass]);
  return pd ? { listed: true, held: false, holdFrom: pd.hold_from } : { listed: false };
});
app.get('/api/refresher/questions', async (_req, reply) => {
  reply.header('cache-control', 'no-store');
  const { rows } = await q("SELECT id, status, topic, src, video, media, content, fixed_order fixed FROM questions WHERE status = ANY($1) ORDER BY id", [LIVEISH]);
  return rows;
});
app.post('/api/refresher/attempt', async (req) => {
  limit(req);
  const b = (req.body as any) || {};
  const pass = digits(b.pass);
  const answers = Array.isArray(b.answers) ? b.answers : [];
  if (pass.length < 6) throw new HttpError(400, 'Pass number too short');
  const ids = answers.map((a: any) => +a.id);
  if (answers.length !== TEST_LEN || new Set(ids).size !== TEST_LEN) throw new HttpError(400, `A test has ${TEST_LEN} different questions`);
  const { rows: known } = await q('SELECT id FROM questions WHERE id = ANY($1)', [ids]);
  if (known.length !== TEST_LEN) throw new HttpError(400, 'Unknown question');
  // 4.3: optional per-answer video telemetry from the exam page, sanitized: full true/false/null, ms watched, blocked seeks.
  const cleanVideo = (v: any) => {
    if (!v || typeof v !== 'object') return undefined;
    const n = (x: unknown, max: number) => { const k = Math.round(Number(x)); return Number.isFinite(k) ? Math.min(max, Math.max(0, k)) : 0; };
    return { full: v.full === true ? true : v.full === false ? false : null, ms: n(v.ms, 3_600_000), seeks: n(v.seeks, 1000) };
  };
  const marked = answers.map((a: any) => { const video = cleanVideo(a.video); return { id: +a.id, ok: +a.pick === 0, ...(video ? { video } : {}) }; });   // option 0 is always the correct one
  const score = marked.filter((m: any) => m.ok).length, passed = score >= PASS_MARK;
  const lang = LANGS.includes(b.language) ? b.language : 'en';
  const started = isNaN(Date.parse(b.startedAt)) ? new Date() : new Date(b.startedAt);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // 1.10: the pass is either held (sandbag) or waiting for its hold to start (sandbag_pending); the exam works for both.
    const { rows: [sb] } = await client.query('SELECT * FROM sandbag WHERE pass_number=$1 AND cleared_at IS NULL AND hold_from <= now() FOR UPDATE', [pass]);
    const { rows: [pd] } = sb ? { rows: [] as any[] } : await client.query('SELECT * FROM sandbag_pending WHERE pass_number=$1 AND closed_at IS NULL FOR UPDATE', [pass]);
    if (!sb && !pd) { await client.query('ROLLBACK'); return { recorded: false, score, total: TEST_LEN, passed, listed: false }; }
    const { rows: [att] } = await client.query('INSERT INTO attempts(pass_number,sandbag_id,pending_id,held,started_at,language,score,total,passed,answers) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id',
      [pass, sb ? sb.id : null, pd ? pd.id : null, !!sb, started, lang, score, TEST_LEN, passed, JSON.stringify(marked)]);
    let history: any = null;
    if (passed) {
      if (sb) await client.query("UPDATE sandbag SET cleared_at=now(), cleared_how='passed' WHERE id=$1", [sb.id]);
      else await client.query("UPDATE sandbag_pending SET closed_at=now(), closed_how='passed' WHERE id=$1", [pd.id]);
      const { rows: at } = await client.query(sb ? 'SELECT started_at, finished_at, score FROM attempts WHERE sandbag_id=$1 ORDER BY started_at' : 'SELECT started_at, finished_at, score FROM attempts WHERE pending_id=$1 ORDER BY started_at', [sb ? sb.id : pd.id]);
      history = { listedAt: (sb || pd).listed_at || pd.added_at, firstStartedAt: at[0].started_at, passedAt: new Date(), attempts: at };
    }
    await client.query('COMMIT');
    return { recorded: true, attemptId: att.id, surveyToken: sign('survey:' + att.id), score, total: TEST_LEN, passed, listed: !passed, held: !!sb, holdFrom: pd ? pd.hold_from : null, history };
  } catch (err) { await client.query('ROLLBACK'); throw err; } finally { client.release(); }
});

// 4.3: an exam video would not load after 3 tries; admin sees it on the Quick Sandbag List row. Unlisted passes record nothing.
app.post('/api/refresher/video-fail', async (req) => {
  limit(req, 10);
  const b = (req.body as any) || {};
  const pass = digits(b.pass), qid = Number(b.questionId), tries = Number(b.tries);
  if (pass.length < 6) throw new HttpError(400, 'Pass number too short');
  if (!Number.isInteger(tries) || tries < 1 || tries > 20) throw new HttpError(400, 'Bad tries');
  if (!Number.isInteger(qid)) throw new HttpError(400, 'Unknown question');
  const { rows: [kq] } = await q('SELECT id FROM questions WHERE id=$1', [qid]);
  if (!kq) throw new HttpError(400, 'Unknown question');
  const { rows: [sb] } = await q('SELECT id FROM sandbag WHERE pass_number=$1 AND cleared_at IS NULL AND hold_from <= now()', [pass]);
  const { rows: [pd] } = sb ? { rows: [] as any[] } : await q('SELECT id FROM sandbag_pending WHERE pass_number=$1 AND closed_at IS NULL', [pass]);
  if (!sb && !pd) return { ok: true, recorded: false };
  // Public endpoint: one row per pass and question in 12 h is enough for the admin note (repeats are dropped).
  const { rows: [dup] } = await q("SELECT 1 FROM video_failures WHERE pass_number=$1 AND question_id=$2 AND at > now() - interval '12 hours'", [pass, qid]);
  if (dup) return { ok: true, recorded: true };
  await q('INSERT INTO video_failures(pass_number,question_id,tries,sandbag_id,pending_id) VALUES($1,$2,$3,$4,$5)', [pass, qid, tries, sb ? sb.id : null, pd ? pd.id : null]);
  return { ok: true, recorded: true };
});

// Free-text comments from the end of the quiz or exam (no pass number is stored with them).
app.post('/api/refresher/comment', async (req) => {
  limit(req, 10);
  const b = (req.body as any) || {};
  const text = str(b.text, 3000).trim();
  if (text.length < 2) throw new HttpError(400, 'Write a comment first');
  const mode = ['test', 'quiz', 'practice'].includes(b.mode) ? b.mode : 'quiz';
  const att = Number.isInteger(b.attemptId) ? b.attemptId : null;
  await q('INSERT INTO comments(language,mode,attempt_id,text) VALUES($1,$2,(SELECT id FROM attempts WHERE id=$3),$4)', [LANGS.includes(b.language) ? b.language : 'en', mode, att, text]);
  return { ok: true };
});


// ---------- 5.3 guest survey after the exam and quiz (anonymous: no pass number, name or IP) ----------
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const svKind = (v: unknown): 'exam' | 'quiz' => { if (v !== 'exam' && v !== 'quiz') throw new HttpError(400, 'Unknown survey'); return v; };
const svScore = (v: unknown, name: string): number | null => {
  if (v == null) return null;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 10) throw new HttpError(400, `${name} must be a whole number from 0 to 10`);
  return v;
};
// The attempt (if it exists) and the mountain of the event behind its Quick Sandbag row; null when there is no such link.
// The attempt id is only trusted with the token the attempt's own result returned (ids are sequential, so a bare id could be
// claimed by anyone and block the real guest's survey). Without a valid token the response is kept, unlinked.
const svTokenOk = (id: number, tok: unknown) => {
  if (typeof tok !== 'string') return false;
  const a = Buffer.from(tok), b = Buffer.from(sign('survey:' + id));
  return a.length === b.length && timingSafeEqual(a, b);
};
const svAttempt = async (id: unknown, tok: unknown): Promise<{ id: string; mountain: string | null } | null> => {
  if (id == null) return null;
  if (typeof id !== 'number' || !Number.isInteger(id) || id < 1) throw new HttpError(400, 'Bad attempt');
  if (!svTokenOk(id, tok)) return null;
  const { rows: [a] } = await q(`SELECT a.id::text id, COALESCE((SELECT e.mountain FROM sandbag s JOIN events e ON e.ref = s.first_ref WHERE s.id = a.sandbag_id),
    (SELECT e.mountain FROM sandbag_pending p JOIN events e ON e.ref = p.first_ref WHERE p.id = a.pending_id)) mountain FROM attempts a WHERE a.id = $1`, [id]);
  return a ? { id: a.id, mountain: a.mountain ? String(a.mountain).trim() : null } : null;
};
// Called once per session when the survey first appears. With the responses it gives 'skipped' as an anonymous count.
app.post('/api/refresher/survey/shown', async (req) => {
  limit(req);
  const b = (req.body as any) || {};
  const kind = svKind(b.kind);
  const att = kind === 'exam' ? await svAttempt(b.attemptId, b.surveyToken) : null;
  await q(`INSERT INTO survey_shown(day,kind,mountain,demo,n) VALUES((now() AT TIME ZONE 'America/Vancouver')::date,$1,$2,false,1)
    ON CONFLICT (day,kind,mountain,demo) DO UPDATE SET n = survey_shown.n + 1`, [kind, att?.mountain || '']);
  return { ok: true };
});
app.post('/api/refresher/survey', async (req) => {
  limit(req);
  const b = (req.body as any) || {};
  const kind = svKind(b.kind);
  if (typeof b.sessionId !== 'string' || !UUID_RE.test(b.sessionId)) throw new HttpError(400, 'Bad session');
  const v: Record<string, number | null> = {};
  for (const k of ['q1', 'q2', 'q3', 'q4', 'q5', 'nps']) v[k] = svScore(b[k], k);
  if (b.metStaff != null && typeof b.metStaff !== 'boolean') throw new HttpError(400, 'metStaff must be true or false');
  if (b.comment != null && typeof b.comment !== 'string') throw new HttpError(400, 'Comment must be text');
  const comment = String(b.comment ?? '').trim();
  if (comment.length > 1000) throw new HttpError(400, 'Comment is too long (1000 characters at most)');
  let met: boolean | null = null;
  if (kind === 'quiz') { met = b.metStaff === true ? true : b.metStaff === false ? false : null; v.q2 = null; if (met !== true) v.q1 = null; }
  const att = kind === 'exam' ? await svAttempt(b.attemptId, b.surveyToken) : null;
  const { rows } = await q(`INSERT INTO survey_responses(kind,session_id,attempt_id,lang,mountain,met_staff,q1,q2,q3,q4,q5,nps,comment) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
    ON CONFLICT DO NOTHING RETURNING id`, [kind, b.sessionId.toLowerCase(), att?.id || null, LANGS.includes(b.lang) ? b.lang : 'en', att?.mountain || null, met, v.q1, v.q2, v.q3, v.q4, v.q5, v.nps, comment || null]);
  return rows.length ? { ok: true } : { ok: true, duplicate: true };
});
// Filters shared by the admin summary and the CSV. outcome (passed | notyet) applies to exam responses through their attempt.
function surveyFilter(qs: any) {
  const where: string[] = [], p: unknown[] = [];
  const add = (sql: string, val: unknown) => { p.push(val); where.push(sql.replace('?', '$' + p.length)); };
  const day = (x: unknown) => typeof x === 'string' && /^\d{4}-\d\d-\d\d$/.test(x) && !isNaN(Date.parse(x));
  const outcome = qs.outcome === 'passed' || qs.outcome === 'notyet' ? qs.outcome : null;
  const kind = outcome ? 'exam' : qs.kind === 'exam' || qs.kind === 'quiz' ? qs.kind : null;
  if (kind) add('r.kind=?', kind);
  if (qs.mountain === 'B' || qs.mountain === 'W') add('r.mountain=?', qs.mountain);
  if (day(qs.from)) add("(r.created_at AT TIME ZONE 'America/Vancouver')::date >= ?::date", qs.from);
  if (day(qs.to)) add("(r.created_at AT TIME ZONE 'America/Vancouver')::date <= ?::date", qs.to);
  if (outcome) add('r.attempt_id IN (SELECT id FROM attempts WHERE passed = ?)', outcome === 'passed');
  return { sql: where.length ? 'WHERE ' + where.join(' AND ') : '', p, kind, outcome, day };
}
app.get('/api/admin/survey', async (req) => {
  need(req, 'admin');
  const qs = req.query as any, f = surveyFilter(qs);
  const { rows: [st] } = await q(`SELECT count(*)::int sent,
    ${['q1', 'q2', 'q3', 'q4', 'q5', 'nps'].map(k => `round(avg(r.${k}),1)::float ${k}_avg, count(r.${k})::int ${k}_n`).join(', ')},
    count(*) FILTER (WHERE r.nps >= 9)::int prom, count(*) FILTER (WHERE r.nps <= 6)::int det FROM survey_responses r ${f.sql}`, f.p);
  // 'Shown' has no outcome, so it is not given when the exam outcome filter is on.
  let shown: number | null = null, skipped: number | null = null;
  if (!f.outcome) {
    const w: string[] = [], p: unknown[] = [];
    const add = (sql: string, v: unknown) => { p.push(v); w.push(sql.replace('?', '$' + p.length)); };
    if (f.kind) add('kind=?', f.kind);
    if (qs.mountain === 'B' || qs.mountain === 'W') add('mountain=?', qs.mountain);
    if (f.day(qs.from)) add('day >= ?::date', qs.from);
    if (f.day(qs.to)) add('day <= ?::date', qs.to);
    const { rows: [sh] } = await q(`SELECT COALESCE(sum(n),0)::int n FROM survey_shown ${w.length ? 'WHERE ' + w.join(' AND ') : ''}`, p);
    shown = sh.n; skipped = Math.max(0, shown! - st.sent);
  }
  const questions: Record<string, { avg: number | null; n: number }> = {};
  for (const k of ['q1', 'q2', 'q3', 'q4', 'q5', 'nps']) questions[k] = { avg: st[k + '_avg'], n: st[k + '_n'] };
  const npsScore = st.nps_n ? Math.round(100 * (st.prom - st.det) / st.nps_n) : null;
  const { rows: comments } = await q(`SELECT r.created_at, r.kind, r.lang, r.mountain, r.comment FROM survey_responses r ${f.sql ? f.sql + ' AND' : 'WHERE'} r.comment IS NOT NULL ORDER BY r.created_at DESC, r.id DESC LIMIT 200`, f.p);
  return { counts: { shown, sent: st.sent, skipped }, questions, nps: { score: npsScore, n: st.nps_n, promoters: st.prom, detractors: st.det }, comments };
});

// ---------- admin ----------
const mtnWhere = (m: unknown, col = 'mountain') => (m === 'B' || m === 'W' ? `${col}='${m}'` : 'true');
app.get('/api/admin/summary', async (req) => {
  need(req, 'admin');
  const m = mtnWhere((req.query as any).mountain) + ' AND NOT test'; // test-mode events are not statistics
  const today = `started_at >= date_trunc('day', now() AT TIME ZONE 'America/Vancouver') AT TIME ZONE 'America/Vancouver'`;
  const pend = await q('SELECT count(*)::int n FROM sandbag_pending WHERE closed_at IS NULL');
  const [t, w, out, list, tests, staff, last] = await Promise.all([
    q(`SELECT count(*)::int n FROM events WHERE ${m} AND ${today}`),
    q(`SELECT count(*)::int n FROM events WHERE ${m} AND started_at > now() - interval '7 days'`),
    q(`SELECT CASE WHEN outcome = 'fb' AND quiz_incentive THEN 'fbq' ELSE outcome END outcome, count(*)::int n FROM events WHERE ${m} AND started_at > now() - interval '30 days' GROUP BY 1`), // 1.13: Feedback split into with / without quiz
    q('SELECT count(*)::int n FROM sandbag WHERE cleared_at IS NULL'),
    q(`SELECT count(*)::int attempts, count(*) FILTER (WHERE passed)::int passed FROM attempts WHERE finished_at > now() - interval '30 days'`),
    q(`SELECT count(DISTINCT staff_code)::int n FROM events WHERE ${m} AND started_at > now() - interval '7 days'`),
    q(`SELECT ref, short_code short, started_at start, observations obs, outcome out, quiz_incentive qi, staff_code staff, observed, mountain FROM events WHERE ${m} ORDER BY started_at DESC LIMIT 8`)
  ]);
  const days = await q(`SELECT to_char(d, 'YYYY-MM-DD') AS "day", (SELECT count(*)::int FROM events WHERE ${m} AND (started_at AT TIME ZONE 'America/Vancouver')::date = d) n
    FROM generate_series((now() AT TIME ZONE 'America/Vancouver')::date - 13, (now() AT TIME ZONE 'America/Vancouver')::date, interval '1 day') d`);
  return { today: t.rows[0].n, week: w.rows[0].n, outcomes30: Object.fromEntries(out.rows.map(r => [r.outcome, r.n])), onList: list.rows[0].n, startTomorrow: pend.rows[0].n,
    tests30: tests.rows[0], activeStaff7: staff.rows[0].n, recent: last.rows, days: days.rows };
});

function eventFilter(qs: any) {
  const where: string[] = ['NOT test'], p: unknown[] = []; // 1.9 part 3: test-mode events stay out of lists and exports
  const add = (sql: string, v: unknown) => { p.push(v); where.push(sql.replace('?', '$' + p.length)); };
  if (qs.mountain === 'B' || qs.mountain === 'W') add('mountain=?', qs.mountain);
  if (OUTCOMES.includes(qs.outcome)) add('outcome=?', qs.outcome);
  else if (qs.outcome === 'fbq') where.push("outcome='fb' AND quiz_incentive");
  else if (qs.outcome === 'fbonly') where.push("outcome='fb' AND NOT quiz_incentive");
  if (/^[A-Z]{4}$/i.test(qs.staff || '')) add('staff_code=?', qs.staff.toUpperCase());
  if (digits(qs.pass).length >= 4) add("pass_number LIKE '%' || ? || '%'", digits(qs.pass));
  if (qs.from && !isNaN(Date.parse(qs.from))) add('started_at >= ?', new Date(qs.from));
  if (qs.to && !isNaN(Date.parse(qs.to))) add('started_at < ?', new Date(Date.parse(qs.to) + 864e5));
  if (qs.text) { p.push(String(qs.text).replace(/-/g, '')); const i = '$' + p.length; where.push(`(replace(ref,'-','') ILIKE '%' || ${i} || '%' OR short_code ILIKE '%' || ${i} || '%' OR notes ILIKE '%' || ${i} || '%')`); }
  return { sql: where.length ? 'WHERE ' + where.join(' AND ') : '', p };
}
app.get('/api/admin/events', async (req) => {
  need(req, 'admin');
  const f = eventFilter(req.query);
  const lim = Math.min(500, +(req.query as any).limit || 200);
  const { rows } = await q(`SELECT *, (audio_path IS NOT NULL) has_audio FROM events ${f.sql} ORDER BY started_at DESC LIMIT ${lim}`, f.p);
  const { rows: [{ n }] } = await q(`SELECT count(*)::int n FROM events ${f.sql}`, f.p);
  rows.forEach(r => delete r.audio_path);
  return { total: n, rows };
});
const csvCell = (v: unknown) => { const s = v == null ? '' : typeof v === 'object' && !(v instanceof Date) ? JSON.stringify(v) : v instanceof Date ? v.toISOString() : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
app.get('/api/admin/export/:what', async (req, reply) => {
  const w = need(req, 'admin');
  const what = (req.params as any).what;
  let rows: any[];
  if (what === 'events.csv') { const f = eventFilter(req.query); rows = (await q(`SELECT ref, short_code, mountain, staff_code, started_at, entered_later, array_to_string(observations,'; ') category, observed, logged, pass_number, guest, severity, outcome, quiz_incentive, notes, (audio_path IS NOT NULL) has_audio, map_missing, observation_ref, received_at, demo FROM events ${f.sql} ORDER BY started_at`, f.p)).rows; }
  else if (what === 'sandbag.csv') rows = (await q('SELECT pass_number, first_ref, listed_at, hold_from, cleared_at, cleared_how, cleared_by, demo FROM sandbag ORDER BY listed_at')).rows;
  else if (what === 'observations.csv') rows = (await q("SELECT ref, staff_code, mountain, seen_at, array_to_string(categories,'; ') category, observed, guest_desc, reported_by, notes, priority, exit_route, group_id, jsonb_array_length(passes) + 1 seen_times, jsonb_array_length(fts_tags) failed_to_stop, event_ref, event_by, map_missing, received_at, demo FROM observations WHERE NOT test ORDER BY seen_at")).rows;
  else if (what === 'testlog.csv') rows = (await q('SELECT phone, session, staff, at, screen, action, target, value, ms_prev, ms_guest, guest_seq, extra FROM testlog ORDER BY phone, at, id')).rows;
  else if (what === 'pending.csv') rows = (await q('SELECT pass_number, first_ref, event_at, hold_from, added_at, added_by, closed_at, closed_how, closed_by, demo FROM sandbag_pending ORDER BY added_at')).rows;
  else if (what === 'attempts.csv') rows = (await q(`SELECT pass_number, started_at, finished_at, language, score, total, passed, CASE WHEN held IS NULL THEN '' WHEN held THEN 'while held' ELSE 'before the hold' END hold, demo,
    (SELECT count(*)::int FROM jsonb_array_elements(answers) x WHERE x->'video'->>'full' = 'true') videos_watched_full,
    (SELECT count(*)::int FROM jsonb_array_elements(answers) x WHERE x->'video' IS NOT NULL) videos_total,
    (SELECT COALESCE(sum((x->'video'->>'ms')::int), 0)::int FROM jsonb_array_elements(answers) x WHERE x->'video' IS NOT NULL) video_ms,
    (SELECT COALESCE(sum((x->'video'->>'seeks')::int), 0)::int FROM jsonb_array_elements(answers) x WHERE x->'video' IS NOT NULL) blocked_seeks
    FROM attempts ORDER BY finished_at`)).rows;
  else if (what === 'map_reports.csv') rows = (await q('SELECT at, staff_code, phone, data FROM map_reports ORDER BY at, id')).rows;
  else if (what === 'comments.csv') rows = (await q('SELECT at, language, mode, attempt_id, text FROM comments ORDER BY at')).rows;
  else if (what === 'survey.csv') {
    const f = surveyFilter(req.query);
    const guard = (t: string | null) => t != null && /^[=+\-@\t\r]/.test(t) ? "'" + t : t;   // a comment must not open as a spreadsheet formula
    rows = (await q(`SELECT r.id, r.created_at, r.kind, r.lang, r.mountain, r.met_staff, r.q1, r.q2, r.q3, r.q4, r.q5, r.nps, r.comment, (SELECT a.passed FROM attempts a WHERE a.id = r.attempt_id) exam_passed, r.demo
      FROM survey_responses r ${f.sql} ORDER BY r.created_at, r.id`, f.p)).rows;
    rows.forEach(r => { r.comment = guard(r.comment); });
  }
  else if (what === 'questions.csv') rows = (await q("SELECT id, status, topic, src, content->'en'->>'q' question, content->'en'->'a'->>0 correct, content->'en'->>'e' why, author, updated_at FROM questions ORDER BY id")).rows;
  else throw new HttpError(404, 'Unknown export');
  await audit(w.c, 'export', { what, rows: rows.length });
  reply.type('text/csv; charset=utf-8').header('content-disposition', `attachment; filename="misty-${what.replace('.csv', '')}-${new Date().toISOString().slice(0, 10)}.csv"`);
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  return '﻿' + cols.join(',') + '\n' + rows.map(r => cols.map(c => csvCell(r[c])).join(',')).join('\n') + '\n';
});
app.get('/api/admin/events/:ref/audio', async (req, reply) => {
  need(req, 'admin');
  const { rows: [e] } = await q('SELECT audio_path FROM events WHERE ref=$1', [(req.params as any).ref]);
  if (!e || !e.audio_path) throw new HttpError(404, 'No voice note');
  const ext = path.extname(e.audio_path);
  reply.type(ext === '.m4a' ? 'audio/mp4' : ext === '.ogg' ? 'audio/ogg' : 'audio/webm');
  return reply.send(createReadStream(path.join(AUDIO, path.basename(e.audio_path))));
});

app.get('/api/admin/staff', async (req) => {
  need(req, 'admin');
  const { rows } = await q(`SELECT s.code, s.name, s.role, s.active, s.created_at, s.last_seen, CASE WHEN s.locked_until > now() THEN s.locked_until END locked_until, s.failed_count,
    (SELECT count(*)::int FROM events e WHERE e.staff_code=s.code AND e.started_at > now() - interval '30 days') events30
    FROM staff s ORDER BY s.active DESC, s.code`);
  return rows;
});
app.post('/api/admin/staff', async (req) => {
  const w = need(req, 'admin');
  const b = (req.body as any) || {};
  const code = str(b.code, 4).toUpperCase();
  if (!/^[A-Z]{4}$/.test(code)) throw new HttpError(400, 'Staff code must be four letters');
  if (!/^\d{4,8}$/.test(b.pin || '')) throw new HttpError(400, 'PIN must be 4 to 8 digits');
  const role = b.role === 'admin' ? 'admin' : 'staff';
  const r = await q('INSERT INTO staff(code,name,role,pin_hash) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING', [code, str(b.name, 80), role, hashPin(b.pin)]);
  if (!r.rowCount) throw new HttpError(409, 'That staff code is already used');
  await audit(w.c, 'staff added', { code, role });
  return { ok: true };
});
app.patch('/api/admin/staff/:code', async (req) => {
  const w = need(req, 'admin');
  const code = (req.params as any).code.toUpperCase(), b = (req.body as any) || {};
  const sets: string[] = [], p: unknown[] = [code];
  const set = (col: string, v: unknown) => { p.push(v); sets.push(`${col}=$${p.length}`); };
  if (b.name != null) set('name', str(b.name, 80));
  if (b.role === 'admin' || b.role === 'staff') { if (code === w.c && b.role !== 'admin') throw new HttpError(400, "You can't remove your own admin role"); set('role', b.role); }
  if (typeof b.active === 'boolean') { if (code === w.c && !b.active) throw new HttpError(400, "You can't deactivate yourself"); set('active', b.active); }
  if (b.pin != null) { if (!/^\d{4,8}$/.test(b.pin)) throw new HttpError(400, 'PIN must be 4 to 8 digits'); set('pin_hash', hashPin(b.pin)); }
  if (b.pin != null || b.unlock === true) { set('locked_until', null); set('failed_count', 0); }
  if (!sets.length) return { ok: true };
  const r = await q(`UPDATE staff SET ${sets.join(',')} WHERE code=$1`, p);
  if (!r.rowCount) throw new HttpError(404, 'No such staff code');
  await audit(w.c, b.unlock === true && Object.keys(b).length === 1 ? 'account unlocked' : 'staff changed', { code, fields: Object.keys(b).map(k => k === 'pin' ? 'pin (reset)' : k) });
  return { ok: true };
});

app.get('/api/admin/sandbag', async (req) => {
  const w = need(req);
  const open = (req.query as any).state !== 'cleared';
  if (!open && w.r !== 'admin') throw new HttpError(403, 'Admins only');
  await promotePending().catch(() => {});
  // 1.10: held passes (sandbag) and passes whose hold starts at 00:00 (sandbag_pending, kind 'pending'). Pending rows that
  // moved to the list are not repeated; ones closed before their hold (passed or removed) show in the history.
  const { rows } = await q(`SELECT * FROM (
    SELECT 'held' kind, s.id, s.pass_number, s.first_ref, s.listed_at, s.hold_from, s.cleared_at, s.cleared_how, s.cleared_by, s.demo,
      (SELECT count(*)::int FROM attempts a WHERE a.sandbag_id=s.id) attempts, (SELECT max(score) FROM attempts a WHERE a.sandbag_id=s.id) best,
      (SELECT count(*)::int FROM events e WHERE e.pass_number=s.pass_number) events, e.staff_code, e.mountain, e.observations, e.short_code,
      (SELECT json_build_object('tries', f.tries, 'at', f.at) FROM video_failures f WHERE f.sandbag_id=s.id ORDER BY f.at DESC LIMIT 1) video_fail
    FROM sandbag s LEFT JOIN events e ON e.ref=s.first_ref WHERE ${open ? 's.cleared_at IS NULL' : 's.cleared_at IS NOT NULL'}
    UNION ALL
    SELECT 'pending', p.id, p.pass_number, p.first_ref, p.added_at, p.hold_from, p.closed_at, p.closed_how, p.closed_by, p.demo,
      (SELECT count(*)::int FROM attempts a WHERE a.pending_id=p.id), (SELECT max(score) FROM attempts a WHERE a.pending_id=p.id),
      (SELECT count(*)::int FROM events e WHERE e.pass_number=p.pass_number), e.staff_code, e.mountain, e.observations, e.short_code,
      (SELECT json_build_object('tries', f.tries, 'at', f.at) FROM video_failures f WHERE f.pending_id=p.id ORDER BY f.at DESC LIMIT 1) video_fail
    FROM sandbag_pending p LEFT JOIN events e ON e.ref=p.first_ref
    WHERE ${open ? 'p.closed_at IS NULL' : "p.closed_at IS NOT NULL AND p.closed_how NOT IN ('moved to list','already on list')"}
  ) x ORDER BY ${open ? 'listed_at DESC' : 'cleared_at DESC'} LIMIT 1000`);
  if (w.r !== 'admin') rows.forEach(r => { r.pass_number = '•••• ' + String(r.pass_number).slice(-4); r.first_ref = null; });
  return rows;
});
app.post('/api/admin/sandbag', async (req) => {
  const w = need(req, 'admin');
  const pass = digits((req.body as any)?.pass);
  if (pass.length < 6) throw new HttpError(400, 'Pass number too short');
  const b = (req.body as any) || {}, now = b.startNow === true, reason = str(b.reason, 300).trim();
  if (now && reason.length < 3) throw new HttpError(400, 'Give a reason for starting the hold now');
  const { rows: [held] } = await q('SELECT 1 FROM sandbag WHERE pass_number=$1 AND cleared_at IS NULL', [pass]);
  if (held) throw new HttpError(409, 'That pass is already on the list');
  if (now) {
    // Start the hold now: the pass goes straight on the list; a waiting row for it is closed.
    await q("UPDATE sandbag_pending SET closed_at=now(), closed_how='admin: hold started now', closed_by=$2 WHERE pass_number=$1 AND closed_at IS NULL", [pass, w.c]);
    await q('INSERT INTO sandbag(pass_number) VALUES($1)', [pass]);
    await audit(w.c, 'sandbag added by admin, hold started now', { pass, reason });
    return { ok: true, held: true };
  }
  const r = await q(`INSERT INTO sandbag_pending(pass_number,event_at,hold_from,added_by) VALUES($1,now(),${HOLD_FROM_SQL('now()')},$2)
    ON CONFLICT (pass_number) WHERE closed_at IS NULL DO NOTHING RETURNING hold_from`, [pass, w.c]);
  if (!r.rowCount) throw new HttpError(409, 'That pass is already waiting for its hold to start');
  await audit(w.c, 'sandbag added by admin, hold starts tomorrow', { pass, holdFrom: r.rows[0].hold_from });
  return { ok: true, held: false, holdFrom: r.rows[0].hold_from };
});
// 1.10: remove a pass before its hold starts (it never reaches Lift Access), and the Settings view of the waiting table.
app.post('/api/admin/pending/:id/clear', async (req) => {
  const w = need(req, 'admin');
  const reason = str((req.body as any)?.reason, 300).trim();
  if (reason.length < 3) throw new HttpError(400, 'Give a reason');
  const r = await q("UPDATE sandbag_pending SET closed_at=now(), closed_how=$2, closed_by=$3 WHERE id=$1 AND closed_at IS NULL RETURNING pass_number", [+(req.params as any).id, 'admin: ' + reason, w.c]);
  if (!r.rowCount) throw new HttpError(404, 'Not waiting');
  await audit(w.c, 'pending hold removed by admin', { pass: r.rows[0].pass_number, reason });
  return { ok: true };
});
app.get('/api/admin/pending', async (req) => {
  need(req, 'admin');
  await promotePending().catch(() => {});
  const { rows } = await q(`SELECT p.id, p.pass_number, p.first_ref, p.event_at, p.hold_from, p.added_at, p.added_by, p.demo, p.closed_at, p.closed_how, p.closed_by,
      e.short_code, e.mountain, (SELECT count(*)::int FROM attempts a WHERE a.pending_id=p.id) attempts,
      (SELECT json_build_object('tries', f.tries, 'at', f.at) FROM video_failures f WHERE f.pending_id=p.id ORDER BY f.at DESC LIMIT 1) video_fail
    FROM sandbag_pending p LEFT JOIN events e ON e.ref=p.first_ref
    WHERE p.closed_at IS NULL OR p.closed_at > now() - interval '30 days' ORDER BY p.closed_at IS NOT NULL, p.hold_from, p.closed_at DESC LIMIT 1000`);
  return rows;
});
app.post('/api/admin/sandbag/:id/clear', async (req) => {
  const w = need(req, 'admin');
  const reason = str((req.body as any)?.reason, 300).trim();
  if (reason.length < 3) throw new HttpError(400, 'Give a reason');
  const r = await q("UPDATE sandbag SET cleared_at=now(), cleared_how=$2, cleared_by=$3 WHERE id=$1 AND cleared_at IS NULL RETURNING pass_number", [+(req.params as any).id, 'admin: ' + reason, w.c]);
  if (!r.rowCount) throw new HttpError(404, 'Not on the list');
  await audit(w.c, 'sandbag cleared by admin', { pass: r.rows[0].pass_number, reason });
  return { ok: true };
});
app.get('/api/admin/comments', async (req) => {
  need(req, 'admin');
  return (await q(`SELECT c.id, c.at, c.language, c.mode, c.text, a.score, a.passed FROM comments c LEFT JOIN attempts a ON a.id=c.attempt_id ORDER BY c.at DESC LIMIT 500`)).rows;
});
app.get('/api/admin/attempts', async (req) => {
  need(req, 'admin');
  const pass = digits((req.query as any).pass);
  const { rows } = await q(`SELECT id, pass_number, started_at, finished_at, language, score, total, passed FROM attempts ${pass ? 'WHERE pass_number=$1' : ''} ORDER BY finished_at DESC LIMIT 200`, pass ? [pass] : []);
  return rows;
});

// Question bank: every signed-in user can read and draft; admins set status and delete.
function checkContent(c: any) {
  const en = c && c.en;
  if (!en || !str(en.q).trim() || !Array.isArray(en.a) || en.a.length !== 4 || en.a.some((x: unknown) => !str(x).trim()) || !str(en.e).trim())
    throw new HttpError(400, 'A question needs the English question, the correct answer, three wrong answers and an explanation');
  const out: any = {};
  for (const l of LANGS) if (c[l] && c[l].q) out[l] = { q: str(c[l].q, 400), a: (c[l].a || []).slice(0, 4).map((x: unknown) => str(x, 200)), e: str(c[l].e, 800), ...(c[l].vt ? { vt: str(c[l].vt, 120) } : {}) };
  return out;
}
const TOPICS = ['code', 'slow', 'slope', 'park', 'lift', 'bounds', 'prep', 'sis'];
app.get('/api/admin/questions', async (req) => {
  need(req);
  const { rows } = await q(`SELECT id, status, topic, src, video, media, content, author, created_at, updated_at, updated_by, fixed_order,
    (SELECT count(*)::int FROM attempts a, jsonb_array_elements(a.answers) x WHERE (x->>'id')::int = questions.id) asked,
    (SELECT count(*)::int FROM attempts a, jsonb_array_elements(a.answers) x WHERE (x->>'id')::int = questions.id AND (x->>'ok')::boolean) right_n
    FROM questions ORDER BY id`);
  return rows;
});
app.post('/api/admin/questions', async (req) => {
  const w = need(req);
  const b = (req.body as any) || {};
  const content = checkContent(b.content);
  const topic = TOPICS.includes(b.topic) ? b.topic : 'code';
  const src = ['wb', 'arc', 'dss', 'dssP', 'dssW'].includes(b.src) ? b.src : 'wb';
  const { rows: [r] } = await q('INSERT INTO questions(status,topic,src,content,author,updated_by) VALUES($1,$2,$3,$4,$5,$5) RETURNING id', ['draft', topic, src, JSON.stringify(content), w.c]);
  await audit(w.c, 'question drafted', { id: r.id });
  return { id: r.id };
});
app.patch('/api/admin/questions/:id', async (req) => {
  const w = need(req);
  const id = +(req.params as any).id, b = (req.body as any) || {};
  const { rows: [cur] } = await q('SELECT * FROM questions WHERE id=$1', [id]);
  if (!cur) throw new HttpError(404, 'No such question');
  const admin = w.r === 'admin';
  if (b.status != null) {
    if (!admin) throw new HttpError(403, 'Only admins can change the status');
    if (![...LIVEISH, 'paused', 'draft'].includes(b.status)) throw new HttpError(400, 'Bad status');
    for (const [mode, label] of [['exam', 'exam'], ['quiz', 'quiz']]) {
      const pins = (s: string) => s === mode || s === 'both';
      if (pins(b.status) && !pins(cur.status)) {
        const { rows: [{ n }] } = await q("SELECT count(*)::int n FROM questions WHERE status IN ($1,'both') AND id<>$2", [mode, id]);
        if (n >= MAX_PINS) throw new HttpError(400, `At most ${MAX_PINS} questions can be pinned to the ${label}. Unpin one first.`);
      }
    }
    if (b.status === 'paused' || b.status === 'draft') {
      const { rows: [{ n }] } = await q("SELECT count(*)::int n FROM questions WHERE status = ANY($2) AND id<>$1", [id, LIVEISH]);
      if (n < TEST_LEN) throw new HttpError(400, `At least ${TEST_LEN} questions must stay live`);
    }
  }
  if (b.content != null || b.topic != null || b.src != null) {
    if (!admin && !(cur.status === 'draft' && cur.author === w.c)) throw new HttpError(403, 'Staff can edit only their own drafts');
  }
  const content = b.content != null ? checkContent(b.content) : cur.content;
  let video = cur.video, fixed = cur.fixed_order;
  if (admin && b.video !== undefined) {
    const v = b.video;
    video = !v ? null : /^[\w-]{6,20}$/.test(v.yt || '') ? { yt: v.yt, title: str(v.title, 120), by: str(v.by, 80), vertical: !!v.vertical }
      : /^\d{5,12}$/.test(v.vimeo || '') ? { vimeo: v.vimeo, title: str(v.title, 120), by: str(v.by, 80), vertical: !!v.vertical } : cur.video;
  }
  if (admin && typeof b.fixed === 'boolean') fixed = b.fixed;
  await q('UPDATE questions SET status=$2, topic=$3, src=$4, content=$5, updated_at=now(), updated_by=$6, video=$7, fixed_order=$8 WHERE id=$1',
    [id, b.status ?? cur.status, TOPICS.includes(b.topic) ? b.topic : cur.topic, b.src ?? cur.src, JSON.stringify(content), w.c, video ? JSON.stringify(video) : null, fixed]);
  await audit(w.c, b.status != null && b.status !== cur.status ? `question ${b.status}` : 'question edited', { id });
  return { ok: true };
});
app.delete('/api/admin/questions/:id', async (req) => {
  const w = need(req, 'admin');
  const id = +(req.params as any).id;
  const { rows: [cur] } = await q('SELECT status FROM questions WHERE id=$1', [id]);
  if (!cur) throw new HttpError(404, 'No such question');
  if (LIVEISH.includes(cur.status)) {
    const { rows: [{ n }] } = await q("SELECT count(*)::int n FROM questions WHERE status = ANY($1)", [LIVEISH]);
    if (n <= TEST_LEN) throw new HttpError(400, `At least ${TEST_LEN} questions must stay live`);
  }
  const { rows: [m] } = await q('DELETE FROM questions WHERE id=$1 RETURNING media', [id]);
  await dropMedia(m && m.media);
  await audit(w.c, 'question deleted', { id });
  return { ok: true };
});

app.get('/api/admin/settings', async (req) => {
  need(req, 'admin');
  const { rows: [{ n, oldest }] } = await q(`SELECT (SELECT count(*)::int FROM events) n, LEAST((SELECT min(started_at) FROM events), (SELECT min(finished_at) FROM attempts),
    (SELECT min(cleared_at) FROM sandbag), (SELECT min(at) FROM audit)) + interval '${RETENTION}' oldest`);
  return { retention: RETENTION, passMark: PASS_MARK, testLength: TEST_LEN, events: n, nextDelete: oldest,
    wetWeather: await wetWeather(), testMode: (await getSetting('test_mode')) === true, lastRead: await getSetting('lift_last_read') || null };
});
// Staff app options (admin switch); staff get them with the zones. 1.9: Wet weather mode (was 3.2's tapping tips).
app.put('/api/admin/staffapp', async (req) => {
  const w = need(req, 'admin');
  const b = (req.body as any) || {};
  if (typeof b.testMode === 'boolean') {   // 1.9 part 3
    await setSetting('test_mode', b.testMode);
    await audit(w.c, 'Test mode turned ' + (b.testMode ? 'on' : 'off'));
    return { ok: true, testMode: b.testMode };
  }
  const v = b.wetWeather ?? b.tapTips;
  if (typeof v !== 'boolean') throw new HttpError(400, 'wetWeather must be true or false');
  await setSetting('wet_weather', v);
  await audit(w.c, 'Wet weather mode turned ' + (v ? 'on' : 'off'));
  return { ok: true, wetWeather: v };
});
app.get('/api/admin/lift', async (req) => {
  const w = need(req, 'admin');
  await audit(w.c, 'Lift Access credentials revealed');
  const ch = await getSetting('lift_changed') || {};
  return { path: '/api/lift/sandbag', user: await getSetting('lift_user'), password: decrypt(await getSetting('lift_pass')),
    changedAt: ch.at, changedBy: ch.by, lastRead: await getSetting('lift_last_read') || null };
});
app.get('/api/admin/lift/status', async (req) => {
  need(req);
  return { lastRead: await getSetting('lift_last_read') || null };
});
app.put('/api/admin/lift', async (req) => {
  const w = need(req, 'admin');
  const b = (req.body as any) || {};
  const user = str(b.user, 60).trim(), password = str(b.password, 200);
  if (!/^[A-Za-z0-9._-]{3,40}$/.test(user)) throw new HttpError(400, 'The API user must be 3 to 40 letters, digits, dots, dashes or underscores');
  if (password.length < 16) throw new HttpError(400, 'The password needs at least 16 characters');
  if (/[\s:]/.test(password)) throw new HttpError(400, "The password can't contain spaces or colons");
  await setSetting('lift_user', user); await setSetting('lift_pass', encrypt(password)); await setSetting('lift_changed', { at: new Date(), by: w.c });
  await audit(w.c, 'Lift Access credentials changed', { user });
  return { ok: true };
});
// Zones: staff get the visible ones in order; admins get all of them with recent use, and replace the whole list.
const zonesNow = async (): Promise<Zone[]> => (await getSetting('zones')) || ZONE_SEED;
app.get('/api/zones', async (req) => {
  need(req);
  const wv = await wetWeather(), tm = (await getSetting('test_mode')) === true;
  // tapTips stays for phones still running the previous app version.
  return { zones: (await zonesNow()).filter(z => !z.hidden).map(({ id, name, mountain, polygon, exits }) => ({ id, name, mountain, polygon, exits: exits || [] })), wetWeather: wv, tapTips: wv, testMode: tm };
});
app.get('/api/admin/zones', async (req) => {
  need(req, 'admin');
  const { rows } = await q(`SELECT observed->>'zone' zone, count(*)::int n FROM events WHERE observed ? 'zone' AND started_at > now() - interval '30 days' GROUP BY 1`);
  const used = Object.fromEntries(rows.map(r => [r.zone, r.n]));
  return { zones: (await zonesNow()).map(z => ({ ...z, events30: used[z.name] || 0 })), bounds: MAP_BOUNDS };
});
app.put('/api/admin/zones', async (req) => {
  const w = need(req, 'admin');
  const list = (req.body as any)?.zones;
  if (!Array.isArray(list) || !list.length || list.length > 40) throw new HttpError(400, 'Send 1 to 40 zones');
  const old = await zonesNow(), byId = new Map(old.map(z => [z.id, z]));
  const names = new Set<string>(), ids = new Set<string>();
  const next: Zone[] = list.map((z: any) => {
    const name = str(z?.name, 60).trim().replace(/\s+/g, ' ');
    if (!name) throw new HttpError(400, 'Every zone needs a name');
    if (names.has(name.toLowerCase())) throw new HttpError(400, `There are two zones called ${name}`);
    names.add(name.toLowerCase());
    let id = str(z?.id, 60);
    if (!/^[a-z0-9-]{1,60}$/.test(id) || ids.has(id)) id = (name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'zone') + '-' + genSecret(4).toLowerCase();
    ids.add(id);
    const mountain = z?.mountain === 'W' ? 'W' : 'B';
    return { id, name, mountain, polygon: checkPolygon(z?.polygon, name), hidden: !!z?.hidden, exits: checkExits(z?.exits, name) };
  });
  // Audit what changed, zone by zone.
  const changes: string[] = [];
  for (const z of next) {
    const o = byId.get(z.id);
    if (!o) { changes.push(`added ${z.name}`); continue; }
    if (o.name !== z.name) changes.push(`renamed ${o.name} to ${z.name}`);
    if (o.mountain !== z.mountain) changes.push(`${z.name}: mountain ${z.mountain}`);
    if (JSON.stringify(o.polygon) !== JSON.stringify(z.polygon)) changes.push(z.polygon ? `${z.name}: geofence ${o.polygon ? 'changed' : 'drawn'} (${z.polygon.length} corners)` : `${z.name}: geofence cleared`);
    if (o.hidden !== z.hidden) changes.push(`${z.name}: ${z.hidden ? 'hidden' : 'shown'}`);
    if (JSON.stringify(o.exits || []) !== JSON.stringify(z.exits || [])) changes.push(`${z.name}: exit routes ${(z.exits || []).length ? (z.exits || []).join(', ') : 'cleared'}`);
  }
  for (const o of old) if (!ids.has(o.id)) changes.push(`removed ${o.name}`);
  if (old.map(z => z.id).filter(i => ids.has(i)).join() !== next.map(z => z.id).filter(i => byId.has(i)).join()) changes.push('reordered');
  await setSetting('zones', next);
  if (changes.length) await audit(w.c, 'zones changed', { changes });
  return { ok: true, zones: next };
});
// 6.2 demo data: add (refused if any exist) or remove all of it, each in one transaction.
const demoCounts = async () => (await q('SELECT (SELECT count(*) FROM events WHERE demo)::int events, (SELECT count(*) FROM sandbag WHERE demo)::int sandbag, (SELECT count(*) FROM attempts WHERE demo)::int attempts, (SELECT count(*) FROM survey_responses WHERE demo)::int survey, (SELECT COALESCE(sum(n),0) FROM survey_shown WHERE demo)::int "surveyShown"')).rows[0];
app.get('/api/admin/demo', async (req) => { need(req, 'admin'); return demoCounts(); });
app.post('/api/admin/demo', async (req) => {
  const w = need(req, 'admin');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if ((await client.query('SELECT 1 FROM events WHERE demo LIMIT 1')).rowCount) {
      // Demo events from before 5.3 are already there: add only the survey demo rows (once).
      if ((await client.query('SELECT 1 FROM survey_responses WHERE demo LIMIT 1')).rowCount) throw new HttpError(409, 'Demo data is already there. Remove it first.');
      const sv = await addDemoSurvey(client);
      await client.query('COMMIT');
      await audit(w.c, 'demo survey data added', sv);
      return { events: 0, sandbag: 0, attempts: 0, ...sv };
    }
    const staff = (await client.query("SELECT code FROM staff WHERE role='staff' ORDER BY code")).rows.map(r => r.code);
    if (!staff.length) staff.push(w.c);
    const n = await addDemo(client, staff, w.c);
    await client.query('COMMIT');
    await audit(w.c, 'demo data added', n);
    return n;
  } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
});
app.delete('/api/admin/demo', async (req) => {
  const w = need(req, 'admin');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const sv = await client.query('DELETE FROM survey_responses WHERE demo'); await client.query('DELETE FROM survey_shown WHERE demo'); const a = await client.query('DELETE FROM attempts WHERE demo'); await client.query('DELETE FROM sandbag_pending WHERE demo'); await client.query('DELETE FROM observations WHERE demo'); const s = await client.query('DELETE FROM sandbag WHERE demo'), e = await client.query('DELETE FROM events WHERE demo');
    await client.query('COMMIT');
    const n = { events: e.rowCount, sandbag: s.rowCount, attempts: a.rowCount, survey: sv.rowCount };
    await audit(w.c, 'demo data removed', n);
    return n;
  } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
});
app.get('/api/admin/audit', async (req) => {
  need(req, 'admin');
  return (await q('SELECT * FROM audit ORDER BY at DESC LIMIT 200')).rows;
});

// ---------- 4.2 question media: chunked upload (Apache caps bodies at 13 MB), header checks, public serving ----------
type Upload = { qid: number; kind: 'image' | 'video'; size: number; got: number; tmp: string; by: string; at: number; dur?: number; w?: number; h?: number; alt: string };
const uploads = new Map<string, Upload>();
const CHUNK = 8 * 1024 * 1024;
const dropMedia = async (m: any) => { if (m && m.file) await unlink(path.join(MEDIA, path.basename(m.file))).catch(() => {}); };
setInterval(() => { for (const [k, u] of uploads) if (Date.now() - u.at > 3600e3) { uploads.delete(k); unlink(u.tmp).catch(() => {}); } }, 600e3).unref();
app.post('/api/admin/questions/:id/media', async (req) => {
  const w = need(req, 'admin');
  const id = +(req.params as any).id, b = (req.body as any) || {};
  const { rows: [cur] } = await q('SELECT id FROM questions WHERE id=$1', [id]);
  if (!cur) throw new HttpError(404, 'No such question');
  const kind = b.kind === 'video' ? 'video' : b.kind === 'image' ? 'image' : null;
  if (!kind) throw new HttpError(400, 'Choose a picture or a video');
  const size = Math.floor(+b.size);
  if (!(size > 0) || size > MEDIA_LIMITS[kind].bytes) throw new HttpError(400, kind === 'image' ? 'Pictures can be up to 5 MB.' : 'Videos can be up to 50 MB.');
  if (uploads.size > 20) throw new HttpError(429, 'Too many uploads in progress. Try again in a minute.');
  const token = randomBytes(16).toString('hex');
  const num = (x: unknown, max: number) => { const n = Math.round(+(x as any)); return n > 0 && n <= max ? n : undefined; };
  uploads.set(token, { qid: id, kind, size, got: 0, tmp: path.join(MEDIA, 'tmp', token), by: w.c, at: Date.now(),
    dur: +b.duration > 0 ? +b.duration : undefined, w: num(b.w, 20000), h: num(b.h, 20000), alt: str(b.alt, 200) });
  await writeFile(path.join(MEDIA, 'tmp', token), Buffer.alloc(0));
  return { token, chunk: CHUNK };
});
app.put('/api/admin/media-upload/:token', async (req) => {
  const w = need(req, 'admin');
  const u = uploads.get((req.params as any).token);
  if (!u || u.by !== w.c) throw new HttpError(404, 'Upload not found. Start again.');
  const off = +((req.query as any).offset ?? -1), buf = req.body as Buffer;
  if (!Buffer.isBuffer(buf) || !buf.length || buf.length > CHUNK) throw new HttpError(400, 'Bad chunk');
  if (off !== u.got) throw new HttpError(409, `Expected offset ${u.got}`);
  if (u.got + buf.length > u.size) throw new HttpError(400, 'The file is larger than announced');
  const fh = await fopen(u.tmp, 'a'); try { await fh.write(buf); } finally { await fh.close(); }
  u.got += buf.length; u.at = Date.now();
  return { got: u.got };
});
app.post('/api/admin/media-upload/:token/finish', async (req) => {
  const w = need(req, 'admin');
  const token = (req.params as any).token, u = uploads.get(token);
  if (!u || u.by !== w.c) throw new HttpError(404, 'Upload not found. Start again.');
  uploads.delete(token);
  const fail = async (msg: string) => { await unlink(u.tmp).catch(() => {}); throw new HttpError(400, msg); };
  if (u.got !== u.size || (await stat(u.tmp)).size !== u.size) return fail('The upload was incomplete. Try again.');
  const p = await probeMedia(u.tmp);
  if (!p) return fail('That file is not a JPEG, PNG, WebP, MP4 or WebM.');
  if (p.kind !== u.kind) return fail(u.kind === 'image' ? 'That file is a video, not a picture.' : 'That file is a picture, not a video.');
  let dur = p.duration;
  if (u.kind === 'video') {
    if (dur == null && p.type === 'video/webm' && u.dur) dur = u.dur; // MediaRecorder WebM often has no duration header; fall back to the browser's reading
    if (dur == null) return fail("Couldn't read the video's length. Export it again as MP4 (H.264) and retry.");
    const mmss = (t: number) => `${Math.floor(t / 60)} min ${Math.round(t % 60)} s`;
    if (dur > MEDIA_LIMITS.video.seconds + 0.5) return fail(`Videos can be up to ${MEDIA_LIMITS.video.seconds / 60} minutes; this one is ${mmss(dur)}.`);
  }
  const file = `q${u.qid}-${randomBytes(6).toString('hex')}.${p.ext}`;
  await rename(u.tmp, path.join(MEDIA, file));
  const media = { kind: u.kind, file, type: p.type, size: u.size, ...(dur != null ? { duration: Math.round(dur * 10) / 10 } : {}), ...(u.w && u.h ? { w: u.w, h: u.h } : {}), ...(u.alt ? { alt: u.alt } : {}) };
  const { rows: [old] } = await q('SELECT media, video FROM questions WHERE id=$1', [u.qid]);
  if (!old) { await unlink(path.join(MEDIA, file)).catch(() => {}); throw new HttpError(404, 'No such question'); }
  // One picture or video per question: an upload replaces an earlier upload or a YouTube/Vimeo embed.
  await q('UPDATE questions SET media=$2, video=NULL, updated_at=now(), updated_by=$3 WHERE id=$1', [u.qid, JSON.stringify(media), w.c]);
  await dropMedia(old.media);
  await audit(w.c, 'question media added', { id: u.qid, kind: u.kind, size: u.size, replaced: old.media ? 'upload' : old.video ? 'embed' : null });
  return media;
});
app.delete('/api/admin/questions/:id/media', async (req) => {
  const w = need(req, 'admin');
  const id = +(req.params as any).id;
  const { rows: [cur] } = await q('SELECT media FROM questions WHERE id=$1', [id]);
  if (!cur) throw new HttpError(404, 'No such question');
  if (!cur.media) return { ok: true };
  await q('UPDATE questions SET media=NULL, updated_at=now(), updated_by=$2 WHERE id=$1', [id, w.c]);
  await dropMedia(cur.media);
  await audit(w.c, 'question media removed', { id, kind: cur.media.kind });
  return { ok: true };
});
// ---------- 1.9 part 2 observations: a guest seen, not spoken to ----------
const OBS_REF = /^OBS-([A-Z]{4})-\d{8}-\d{6}(-[0-9A-Z]{2,8})?$/;
const REPORTERS = ['me', 'safety', 'other_dept', 'guest'];
const FTS_CATEGORY = 'Failure to stop when requested';
// Watch for shows today's observations: the day runs from 03:00 Vancouver time.
const DAY_START_SQL = `(CASE WHEN (now() AT TIME ZONE 'America/Vancouver')::time < '03:00' THEN (date_trunc('day', now() AT TIME ZONE 'America/Vancouver') - interval '21 hours') ELSE (date_trunc('day', now() AT TIME ZONE 'America/Vancouver') + interval '3 hours') END) AT TIME ZONE 'America/Vancouver'`;
const obsOut = (o: any) => ({ ref: o.ref, staff: o.staff_code, mountain: o.mountain, seenAt: o.seen_at, categories: o.categories, observed: o.observed, desc: o.guest_desc,
  reportedBy: o.reported_by, notes: o.notes, priority: o.priority, exit: o.exit_route, groupId: o.group_id, passes: o.passes, fts: o.fts_tags,
  eventRef: o.event_ref, eventBy: o.event_by, test: o.test });
async function saveObservation(o: any, staff: string) {
  const m = OBS_REF.exec(o?.ref || '');
  if (!m) throw new Error('Bad reference');
  if (m[1] !== staff) throw new Error('Reference belongs to another staff code');
  const cats = (Array.isArray(o.categories) ? o.categories : []).map((c: unknown) => str(c, 200).trim()).filter(Boolean).slice(0, 10);
  if (!cats.length) throw new Error('Choose at least one category');
  const ll = (v: any, lo: number, hi: number) => typeof v === 'number' && isFinite(v) && v >= lo && v <= hi;
  const observed = o.observed && (o.observed.zone ? { zone: str(o.observed.zone, 60) } : ll(o.observed.lat, -90, 90) && ll(o.observed.lng, -180, 180) ? { lat: o.observed.lat, lng: o.observed.lng } : null);
  const lg = o.logged && ll(o.logged.lat, -90, 90) && ll(o.logged.lng, -180, 180) ? { lat: o.logged.lat, lng: o.logged.lng, acc: ll(o.logged.acc, 0, 100000) ? o.logged.acc : null } : null;
  if (!observed) throw new Error('Choose a zone or drop a pin');
  // A phone clock running fast must not pin an observation to the top of Watch for.
  const seen = isNaN(Date.parse(o.seenAt)) || Date.parse(o.seenAt) > Date.now() + 60_000 ? new Date() : new Date(o.seenAt);
  const r = await q(`INSERT INTO observations(ref,staff_code,mountain,seen_at,categories,observed,guest_desc,reported_by,notes,logged,priority,exit_route,group_id,map_missing,test)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) ON CONFLICT (ref) DO NOTHING`,
    [o.ref, staff, o.mountain === 'W' ? 'W' : 'B', seen, cats, JSON.stringify(observed), o.desc ? JSON.stringify(cleanDesc(o.desc)) : null,
     REPORTERS.includes(o.reportedBy) ? o.reportedBy : 'me', str(o.notes, 200).trim() || null, lg ? JSON.stringify(lg) : null,
     o.priority === true, o.exit ? str(o.exit, 40) : null, o.groupId ? str(o.groupId, 60) : null, o.map === false, o.test === true]);
  // Ski out '+1 with last': the group id is the first observation's ref; tag that first row too.
  if (r.rowCount && o.groupId && OBS_REF.test(String(o.groupId))) await q('UPDATE observations SET group_id=$1 WHERE ref=$1 AND group_id IS NULL', [str(o.groupId, 60)]);
  // An event started from this observation may have synced first: link it now (earliest event wins).
  if (r.rowCount) await q(`UPDATE observations o SET event_ref=e.ref, event_by=e.staff_code
    FROM (SELECT ref, staff_code FROM events WHERE observation_ref=$1 ORDER BY started_at LIMIT 1) e WHERE o.ref=$1 AND o.event_ref IS NULL`, [o.ref]);
  return r.rowCount ? 'saved' : 'already saved';
}
// Idempotent on ref, batched like event sync, so phones can queue observations offline.
app.post('/api/observations', async (req) => {
  const w = need(req);
  const list = ((req.body as any)?.observations || []) as any[];
  const saved: string[] = [], errors: { ref: string; error: string }[] = [];
  for (const o of list.slice(0, 200)) {
    try { await saveObservation(o, w.c); saved.push(o.ref); } catch (err: any) { errors.push({ ref: o?.ref, error: err.message }); }
  }
  return { saved, errors };
});
// Watch for: today's observations on this mountain that no event has started from, minus the viewer's 'Not this run'.
app.get('/api/observations', async (req) => {
  const w = need(req);
  const qs = (req.query as any) || {}, mtn = qs.mountain === 'W' ? 'W' : 'B';
  const { rows } = await q(`SELECT * FROM observations WHERE mountain=$1 AND seen_at >= ${DAY_START_SQL} AND event_ref IS NULL AND NOT ($2 = ANY(hidden_by)) AND test = $3 AND NOT demo
    ORDER BY GREATEST(seen_at, COALESCE((SELECT max((p->>'at')::timestamptz) FROM jsonb_array_elements(passes) p), seen_at)) DESC LIMIT 200`, [mtn, w.c, qs.test === '1']);
  return { observations: rows.map(obsOut), dayStart: (await q(`SELECT ${DAY_START_SQL} t`)).rows[0].t };
});
app.get('/api/observations/:ref', async (req) => {
  need(req);
  const { rows: [o] } = await q('SELECT * FROM observations WHERE ref=$1', [(req.params as any).ref]);
  if (!o) throw new HttpError(404, 'No such observation');
  return obsOut(o);
});
const obsOr404 = async (ref: string) => { const { rows: [o] } = await q('SELECT * FROM observations WHERE ref=$1', [ref]); if (!o) throw new HttpError(404, 'No such observation'); return o; };
// A repeat sighting (merge confirmed on the phone; automatic matching comes in part 3). Clears everyone's 'Not this run'.
app.post('/api/observations/:ref/pass', async (req) => {
  const w = need(req); const ref = (req.params as any).ref, b = (req.body as any) || {};
  await obsOr404(ref);
  const pass = { at: isNaN(Date.parse(b.at)) ? new Date().toISOString() : new Date(b.at).toISOString(), zone: b.zone ? str(b.zone, 60) : null, staff: w.c };
  const { rows: [o] } = await q("UPDATE observations SET passes = passes || $2::jsonb, hidden_by='{}' WHERE ref=$1 RETURNING *", [ref, JSON.stringify([pass])]);
  return obsOut(o);
});
// Failure to stop: anyone may tag, every tag counts; the category is added once.
app.post('/api/observations/:ref/fts', async (req) => {
  const w = need(req); const ref = (req.params as any).ref;
  await obsOr404(ref);
  const { rows: [o] } = await q(`UPDATE observations SET fts_tags = fts_tags || $2::jsonb,
    categories = CASE WHEN $3 = ANY(categories) THEN categories ELSE array_append(categories, $3) END WHERE ref=$1 RETURNING *`,
    [ref, JSON.stringify([{ at: new Date().toISOString(), staff: w.c }]), FTS_CATEGORY]);
  return obsOut(o);
});
app.post('/api/observations/:ref/hide', async (req) => {
  const w = need(req); const ref = (req.params as any).ref;
  await obsOr404(ref);
  await q('UPDATE observations SET hidden_by = array_append(hidden_by, $2) WHERE ref=$1 AND NOT ($2 = ANY(hidden_by))', [ref, w.c]);
  return { ok: true };
});
// Cancel (user, 21 Nov): the observer removes their own observation completely, with no audit line, while it has no
// Failure to stop tag and no event. Only test mode's own log records cancels (part 3).
app.delete('/api/observations/:ref', async (req) => {
  const w = need(req); const ref = (req.params as any).ref;
  const o = await obsOr404(ref);
  if (o.staff_code !== w.c) throw new HttpError(403, 'Only the staff member who saved it can cancel it');
  // One conditional statement, so a tag, a repeat sighting or an event link landing meanwhile can't be deleted with it.
  const d = await q("DELETE FROM observations WHERE ref=$1 AND staff_code=$2 AND fts_tags='[]'::jsonb AND passes='[]'::jsonb AND event_ref IS NULL RETURNING ref", [ref, w.c]);
  if (!d.rowCount) throw new HttpError(409, 'Others have added to it or started an event from it, so it can no longer be cancelled');
  return { ok: true };
});
// Admin list (Events page, 'Observations · not spoken to' tab).
app.get('/api/admin/observations', async (req) => {
  need(req, 'admin');
  const qs = (req.query as any) || {}, where: string[] = ['true'], p: unknown[] = [];
  if (qs.mountain === 'B' || qs.mountain === 'W') { p.push(qs.mountain); where.push(`mountain=$${p.length}`); }
  if (qs.from && !isNaN(Date.parse(qs.from))) { p.push(qs.from); where.push(`seen_at >= ($${p.length}::date AT TIME ZONE 'America/Vancouver')`); }
  if (qs.to && !isNaN(Date.parse(qs.to))) { p.push(qs.to); where.push(`seen_at < (($${p.length}::date + 1) AT TIME ZONE 'America/Vancouver')`); }
  if (/^[A-Za-z]{4}$/.test(qs.staff || '')) { p.push(String(qs.staff).toUpperCase()); where.push(`staff_code=$${p.length}`); }
  const { rows } = await q(`SELECT * FROM observations WHERE ${where.join(' AND ')} AND NOT test ORDER BY seen_at DESC LIMIT 1000`, p);
  const { rows: [{ n }] } = await q(`SELECT count(*)::int n FROM observations WHERE ${where.join(' AND ')} AND NOT test`, p);
  return { total: n, rows: rows.map(obsOut) };
});
// ---------- 1.9 part 3 test log ----------
app.post('/api/testlog', async (req) => {
  const w = need(req);
  const b = (req.body as any) || {}, phone = str(b.phone, 40), session = str(b.session, 40);
  if (!/^[A-Za-z0-9-]{6,40}$/.test(phone)) throw new HttpError(400, 'Bad phone id');
  const rows = (Array.isArray(b.entries) ? b.entries : []).slice(0, 500);
  const n = (v: any) => (v !== null && v !== '' && Number.isFinite(+v) ? Math.round(+v) : null);
  for (const e of rows) {
    if (!e || isNaN(Date.parse(e.at))) continue;
    await q('INSERT INTO testlog(phone,session,staff,at,screen,action,target,value,ms_prev,ms_guest,guest_seq,extra) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
      [phone, session || null, w.c, new Date(e.at), str(e.screen, 40), str(e.action, 60), str(e.target, 120), str(e.value, 400), n(e.msPrev), n(e.msGuest), n(e.guestSeq),
       e.extra && typeof e.extra === 'object' ? JSON.stringify(e.extra).slice(0, 4000) : null]);
  }
  return { ok: true, n: rows.length };
});
app.get('/api/admin/testlog', async (req) => {
  need(req, 'admin');
  const qs = (req.query as any) || {}, where: string[] = ['true'], p: unknown[] = [];
  if (qs.phone) { p.push(String(qs.phone)); where.push(`phone=$${p.length}`); }
  if (qs.session) { p.push(String(qs.session)); where.push(`session=$${p.length}`); }
  const { rows } = await q(`SELECT * FROM testlog WHERE ${where.join(' AND ')} ORDER BY at DESC, id DESC LIMIT 2000`, p);
  const { rows: phones } = await q('SELECT phone, staff, count(*)::int n, min(at) first, max(at) last, count(DISTINCT session)::int sessions FROM testlog GROUP BY phone, staff ORDER BY max(at) DESC');
  const { rows: [c] } = await q('SELECT (SELECT count(*) FROM observations WHERE test)::int observations, (SELECT count(*) FROM events WHERE test)::int events, (SELECT count(*) FROM testlog)::int log');
  return { rows, phones, counts: c };
});
app.delete('/api/admin/testdata', async (req) => {
  const w = need(req, 'admin');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const o = await client.query('DELETE FROM observations WHERE test');
    const e = await client.query('DELETE FROM events WHERE test');
    const l = await client.query('DELETE FROM testlog');
    await client.query('COMMIT');
    const n = { observations: o.rowCount, events: e.rowCount, log: l.rowCount };
    await audit(w.c, 'test data cleared', n);
    return n;
  } catch (err) { await client.query('ROLLBACK'); throw err; } finally { client.release(); }
});
// ---------- 1.11 map data manifest: what a phone must hold before any workflow ----------
// Every pack named in tiles/index.json, the index itself and the elevation grid, with size and sha256, so phones can
// verify their cached copy without the network and re-download only what changed. Rebuilt only when a file changes.
let mapManifest: { key: string; body: any } | null = null;
function buildMapManifest() {
  const staff = path.join(WEB, 'staff');
  const idxPath = path.join(staff, 'tiles', 'index.json');
  if (!existsSync(idxPath)) return null;
  const idx = JSON.parse(readFileSync(idxPath, 'utf8'));
  const packs = [...new Set(Object.values(idx.tiles || {}).map((t: any) => t[0]))].sort();
  const files = ['tiles/index.json', ...packs.map(p => `tiles/${p}.jpg`), 'dem/blackcomb-dem.json', 'dem/blackcomb-dem.bin'].filter(f => existsSync(path.join(staff, f)));
  const st = files.map(f => statSync(path.join(staff, f)));
  const key = files.map((f, i) => f + ':' + st[i].size + ':' + st[i].mtimeMs).join('|');
  if (mapManifest && mapManifest.key === key) return mapManifest.body;
  const items = files.map((f, i) => ({ file: f, size: st[i].size, sha256: createHash('sha256').update(readFileSync(path.join(staff, f))).digest('hex'),
    kind: f.startsWith('tiles/p') ? 'pack' : f.startsWith('dem/') ? 'dem' : 'index' }));
  const newest = new Date(Math.max(...st.map(x => x.mtimeMs)));
  // The version depends only on the contents: deploys re-extract files with new dates but must not make phones re-check the map.
  const version = createHash('sha256').update(items.map(x => x.file + x.sha256).join('|')).digest('hex').slice(0, 12);
  const packDate = new Date(Math.max(...st.filter((_, i) => items[i].kind === 'pack').map(x => x.mtimeMs)));
  const body = { version, date: (isFinite(+packDate) ? packDate : newest).toISOString().slice(0, 10), total: items.reduce((a, x) => a + x.size, 0), items };
  mapManifest = { key, body };
  return body;
}
app.get('/api/map/manifest', async (_req, reply) => {
  reply.header('cache-control', 'no-store');
  const m = buildMapManifest();
  if (!m) throw new HttpError(404, 'Map data is not installed on the server');
  return m;
});
// 1.21 per-tile map imagery: one tile is read straight out of its pack (no whole-pack reads), at a versioned, immutable URL.
let tileState: { key: string; idx: any; handles: Map<string, Promise<any>> } | null = null;
function tileIndexState() {
  const m = buildMapManifest(); if (!m || !mapManifest) return null;
  if (tileState && tileState.key === mapManifest.key) return { st: tileState, ver: m.version as string };
  if (tileState) for (const h of tileState.handles.values()) h.then(fh => fh.close()).catch(() => {});
  const idx = JSON.parse(readFileSync(path.join(WEB, 'staff', 'tiles', 'index.json'), 'utf8'));
  tileState = { key: mapManifest.key, idx, handles: new Map() };
  return { st: tileState, ver: m.version as string };
}
app.get('/api/map/tiles', async (_req, reply) => {
  reply.header('cache-control', 'no-cache');
  const t = tileIndexState();
  if (!t) throw new HttpError(404, 'Map data is not installed on the server');
  const i = t.st.idx;
  return { ver: t.ver, bounds: i.bounds, minZoom: i.minZoom, maxNativeZoom: i.maxNativeZoom, attribution: i.attribution, url: `/tiles/${t.ver}/{z}/{x}/{y}.jpg` };
});
app.get('/tiles/:ver/:z/:x/:y', async (req, reply) => {
  const { ver, z, x, y } = req.params as Record<string, string>;
  const ym = /^(\d{1,6})\.jpg$/.exec(y);
  if (!ym || !/^\d{1,2}$/.test(z) || !/^\d{1,7}$/.test(x) || !/^[0-9a-f]{1,32}$/.test(ver)) { reply.code(400); return { error: 'Bad tile address' }; }
  const t = tileIndexState();
  const hit = t && t.st.idx.tiles[`${+z}/${+x}/${+ym[1]}`];
  if (!t || !hit || typeof hit[0] !== 'string' || !/^[\w-]+$/.test(hit[0])) { reply.code(404).header('cache-control', 'public, max-age=3600'); return { error: 'No such tile' }; }
  const [pack, off, len] = hit as [string, number, number];
  let hp = t.st.handles.get(pack);
  if (!hp) { hp = fopen(path.join(WEB, 'staff', 'tiles', pack + '.jpg'), 'r'); t.st.handles.set(pack, hp); hp.catch(() => t.st.handles.delete(pack)); }
  const buf = Buffer.allocUnsafe(len);
  const fh = await hp; const r = await fh.read(buf, 0, len, off);
  if (r.bytesRead !== len) throw new HttpError(500, 'Tile read failed');
  reply.header('cache-control', ver === t.ver ? 'public, max-age=31536000, immutable' : 'no-cache').type('image/jpeg');
  return reply.send(buf);
});
// Map download failures reported by phones, with the server's view of the reported file (so the phone can say where the problem is).
const mapFileCheck = (file: string): 'ok' | 'missing' | 'size' => {
  const m = buildMapManifest(); const it = m && m.items.find((x: any) => x.file === file);
  if (!it) return 'ok'; // not a manifest file: nothing to check
  const f = path.join(WEB, 'staff', it.file);
  if (!existsSync(f)) return 'missing';
  return statSync(f).size === it.size ? 'ok' : 'size';
};
app.post('/api/map/report', async (req) => {
  limit(req, 20);
  const b = (req.body && typeof req.body === 'object' ? req.body : {}) as any;
  const n = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null;
  const bool = (v: unknown) => typeof v === 'boolean' ? v : null;
  const stage = ['manifest', 'part', 'save', 'verify'].includes(b.stage) ? b.stage : 'part';
  const file = b.file == null ? null : str(b.file, 120);
  const data = { stage, file, have: n(b.have), size: n(b.size), tries: n(b.tries), errName: b.errName == null ? null : str(b.errName, 60), errMsg: b.errMsg == null ? null : str(b.errMsg, 300),
    status: n(b.status), net: b.net == null ? null : str(b.net, 20), online: bool(b.online), visible: bool(b.visible), appVer: b.appVer == null ? null : str(b.appVer, 20),
    usageMB: n(b.usageMB), quotaMB: n(b.quotaMB), persisted: bool(b.persisted) };
  const phone = b.phone == null ? null : str(b.phone, 40), who = readToken(req);
  await q('INSERT INTO map_reports(staff_code, phone, data) VALUES($1,$2,$3)', [who ? who.c : null, phone, JSON.stringify(data)]);
  app.log.warn({ mapReport: data, staff: who ? who.c : null, phone }, 'map download problem reported by a phone');
  const server = file ? mapFileCheck(file) : 'ok';
  const message = server === 'ok' ? 'The map files on the server are fine; the problem is between the server and this phone.'
    : `The map file ${file} is ${server === 'missing' ? 'missing' : 'damaged'} on the server. Tell an admin.`;
  return { ok: true, server, message };
});
app.all('/api/*', async (_req, reply) => reply.code(404).send({ error: 'Not found' }));

// ---------- static apps ----------
const setHeaders = (res: any, file: string) => {
  if (/\.(html|webmanifest)$/.test(file) || file.includes(`${path.sep}shared${path.sep}`) || file.endsWith('sw.js') || file.endsWith('index.json')) res.setHeader('cache-control', 'no-cache');
  else if (file.includes(`${path.sep}tiles${path.sep}`)) res.setHeader('cache-control', 'public, max-age=2592000, immutable');
  else res.setHeader('cache-control', 'public, max-age=3600');
};
app.register(fastifyStatic, { root: path.join(WEB, 'refresher'), prefix: '/', setHeaders });
// 4.3: one page, three entry points: / (chooser), /exam/ (Safety Refresher) and /quiz/ (Mountain safety quiz).
for (const p of ['exam', 'quiz']) {
  app.get(`/${p}/`, async (_r, reply: FastifyReply) => reply.header('cache-control', 'no-cache').sendFile('index.html', { cacheControl: false }));
  app.get(`/${p}`, async (_r, reply: FastifyReply) => reply.redirect(`/${p}/`, 301));
}
app.register(fastifyStatic, { root: path.join(WEB, 'staff'), prefix: '/staff/', decorateReply: false, setHeaders });
app.register(fastifyStatic, { root: path.join(WEB, 'admin'), prefix: '/admin/', decorateReply: false, setHeaders });
app.register(fastifyStatic, { root: path.join(WEB, 'shared'), prefix: '/shared/', decorateReply: false, setHeaders });
// Uploaded question media: file names are random and never reused, so they can be cached for good. tmp/ is never served.
app.register(fastifyStatic, { root: MEDIA, prefix: '/media/', decorateReply: false, index: false, allowedPath: (p: string) => !/(^|\/)tmp(\/|$)/.test(p),
  maxAge: '365d', immutable: true, setHeaders: (res: any) => res.setHeader('x-content-type-options', 'nosniff') });
app.get('/staff', async (_r, reply: FastifyReply) => reply.redirect('/staff/'));
app.get('/admin', async (_r, reply: FastifyReply) => reply.redirect('/admin/'));

async function start() {
  for (let i = 0; ; i++) {
    try { await migrate(); break; }
    catch (err: any) { if (i > 30) throw err; console.log('Waiting for the database…', err.code || err.message); await new Promise(r => setTimeout(r, 2000)); }
  }
  await retention();
  setInterval(() => retention().catch(e => app.log.error(e)), 6 * 3600e3);
  await promotePending().catch(e => app.log.error(e));
  setInterval(() => promotePending().catch(e => app.log.error(e)), 30_000); // 1.10: holds start at 00:00
  await app.listen({ port: PORT, host: '0.0.0.0' });
}
start().catch(err => { console.error(err); process.exit(1); });
