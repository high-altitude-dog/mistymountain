// 6.2 demo data: 210 events (Dec 2025 to Apr 2026) with their Quick Sandbag rows and refresher attempts.
// Deterministic: a fixed-seed PRNG, so every run produces identical rows. All values are demo assumptions,
// not real statistics. Every row is flagged demo=true and every pass number starts with 999.
import type { PoolClient } from 'pg';

const OBS = ['Not controlling speed adequately – Slow Zone', 'Not controlling speed adequately', 'Insufficient separation with other skiers/riders', 'Jumping/hitting signs', 'Failure to stop when requested'];
const ZONES = ['Jackpot', 'C-Landing', '1010', 'Sulphur Alley', 'Blackcomb Base', 'Whistler Base', 'The Office'];
const MAP: [[number, number], [number, number]] = [[50.09327, -122.95624], [50.12234, -122.89581]];
const A32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const PARTS = ['Helmet', 'Goggles', 'Upper clothing', 'Gloves', 'Lower clothing', 'Boots', 'Skis/board'];
const COLS = ['Black', 'White', 'Grey', 'Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Navy', 'Purple', 'Pink', 'Brown'];
const AGES = ['Child', 'Teen', 'Young adult', 'Adult', 'Senior'];
const NOTES = ['Guest was cooperative.', 'Slowed down after a reminder.', 'Group of friends, all spoken to.', 'Busy afternoon at the merge.', 'Guest said they did not see the sign.', 'Second time today for this group.'];
// Origin weights (approximate Whistler guest mix), attempt language, and ~10 first and last names each.
const ORIGINS: [string, number, string, string, string][] = [
  ['Canada', 38, 'en', 'Liam Noah Olivia Emma Ethan Ava Lucas Chloe Owen Maya', 'Smith Brown Tremblay Wilson MacDonald Taylor Campbell Anderson Lee Martin'],
  ['Quebec', 7, 'fr', 'Félix Léa Gabriel Florence Samuel Alice William Rosalie Mathis Juliette', 'Gagnon Roy Côté Bouchard Gauthier Morin Lavoie Fortin Gagné Pelletier'],
  ['USA', 20, 'en', 'James Emily Michael Sophia Benjamin Madison Jacob Abigail Logan Harper', 'Johnson Williams Miller Davis Garcia Rodriguez Moore Jackson White Harris'],
  ['UK', 10, 'en', 'Oliver Amelia George Isla Harry Poppy Jack Freya Charlie Evie', 'Jones Evans Thomas Roberts Walker Wright Hughes Green Hall Clarke'],
  ['Australia', 8, 'en', 'Jack Charlotte Lachlan Mia Cooper Ruby Hunter Zoe Riley Matilda', 'Kelly Nguyen Ryan Walsh Murphy Mitchell King Cooper Ward Bennett'],
  ['Mexico', 4, 'es', 'Santiago Valentina Mateo Ximena Diego Regina Emiliano Camila Leonardo Renata', 'Hernández González López Martínez Pérez Sánchez Ramírez Flores Torres Cruz'],
  ['Japan', 4, 'ja', 'Haruto Yui Sota Hina Yuto Aoi Riku Mei Kaito Sakura', 'Sato Suzuki Takahashi Tanaka Watanabe Ito Yamamoto Nakamura Kobayashi Kato'],
  ['Brazil', 3, 'pt', 'Miguel Helena Arthur Laura Heitor Manuela Davi Valentina Bernardo Sofia', 'Silva Santos Oliveira Souza Lima Pereira Costa Ferreira Almeida Ribeiro'],
  ['Europe', 4, 'en', 'Lukas Anna Jonas Elena Matteo Sara Lars Ingrid Pierre Marta', 'Müller Schmidt Rossi Larsen Jansen Novak Berg Dubois Weber Bianchi'],
  ['Other', 2, 'ru', 'Ivan Anastasia Dmitri Sofia Alexei Maria Nikita Daria Pavel Elena', 'Ivanov Smirnov Kuznetsov Popov Volkov Sokolov Lebedev Kozlov Novikov Morozov'],
];

function mulberry32(seed: number) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

export type DemoCounts = { events: number; sandbag: number; attempts: number; survey?: number; surveyShown?: number };

export async function addDemo(c: PoolClient, staff: string[], admin: string): Promise<DemoCounts> {
  const R = mulberry32(20251201);
  const pick = <T>(a: T[]) => a[Math.floor(R() * a.length)];
  const wpick = <T>(items: [T, number][]) => { let t = items.reduce((s, x) => s + x[1], 0) * R(); for (const [v, w] of items) if ((t -= w) < 0) return v; return items[items.length - 1][0]; };
  const int = (lo: number, hi: number) => lo + Math.floor(R() * (hi - lo + 1));
  const code = (n: number) => Array.from({ length: n }, () => A32[Math.floor(R() * 32)]).join('');

  // Days 1 Dec 2025 to 19 Apr 2026: weekends x2; holidays and spring break x3.
  const days: [string, number][] = [];
  for (let d = new Date(Date.UTC(2025, 11, 1)); d <= new Date(Date.UTC(2026, 3, 19)); d.setUTCDate(d.getUTCDate() + 1)) {
    const iso = d.toISOString().slice(0, 10), wd = d.getUTCDay();
    const peak = (iso >= '2025-12-20' && iso <= '2026-01-04') || (iso >= '2026-02-14' && iso <= '2026-02-16') || (iso >= '2026-03-14' && iso <= '2026-03-29');
    days.push([iso, peak ? 3 : wd === 0 || wd === 6 ? 2 : 1]);
  }
  // Uneven staff load: the first few codes are busier.
  const staffW: [string, number][] = staff.map((s, i) => [s, i < 3 ? 3 : i < 6 ? 2 : 1]);
  const zoneW: [string, number][] = ZONES.map(z => [z, z === 'Jackpot' ? 5 : z === 'C-Landing' ? 4 : z === '1010' ? 4 : 2]);
  const outW: [string, number][] = [['fb', 45], ['inc', 30], ['qs', 18], ['san', 7]];
  const band: Record<string, [number, number]> = { fb: [0, 25], inc: [26, 49], qs: [50, 75], san: [76, 100] }; // 1.13: 'inc' rows are stored as Feedback + quiz
  const counts: DemoCounts = { events: 0, sandbag: 0, attempts: 0 };
  const used = new Set<string>();

  for (let i = 0; i < 210; i++) {
    const day = wpick(days), mtn = R() < 0.85 ? 'B' : 'W', who = wpick(staffW);
    const mins = int(0, 329), hh = 10 + Math.floor(mins / 60), mm = mins % 60, ss = int(0, 59);
    const off = day >= '2026-03-08' ? '-07:00' : '-08:00'; // PST, then PDT from 8 Mar 2026
    const start = new Date(`${day}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}${off}`);
    const [y, mo, dd] = day.split('-'), short = code(8);
    const ref = `${who}-${mtn}-${dd}${mo}${y}-${String(hh).padStart(2, '0')}${String(mm).padStart(2, '0')}${String(ss).padStart(2, '0')}-${short}`;
    const obs = R() < 0.5 ? [OBS[0]] : [pick(OBS.slice(1))];
    if (R() < 0.2) { const o = pick(OBS); if (!obs.includes(o)) obs.push(o); }
    const inMap = (): [number, number] => [MAP[0][0] + R() * (MAP[1][0] - MAP[0][0]), MAP[0][1] + R() * (MAP[1][1] - MAP[0][1])];
    const spot = inMap();
    const observed = R() < 0.8 ? { zone: wpick(zoneW) } : { lat: +spot[0].toFixed(6), lng: +spot[1].toFixed(6) };
    // Logged GPS: within 300 m of the observed spot, a little downhill (south-west on Blackcomb's lower slopes).
    const dist = 50 + R() * 250, ang = Math.PI * (1.1 + R() * 0.5);
    const lat = spot[0] + dist * Math.sin(ang) / 111320, lng = spot[1] + dist * Math.cos(ang) / (111320 * Math.cos(spot[0] * Math.PI / 180));
    const logged = { lat: +lat.toFixed(6), lng: +lng.toFixed(6), acc: int(4, 25), ts: new Date(start.getTime() + int(60, 240) * 1000).toISOString(), sats: int(6, 14), source: 'gps' };
    const pickd = wpick(outW), sev = int(...band[pickd]), out = pickd === 'inc' ? 'fb' : pickd, qi = pickd === 'inc';
    let cred: string; do { cred = '999' + String(int(0, 999999999)).padStart(9, '0'); } while (used.has(cred)); used.add(cred);
    const origin = wpick(ORIGINS.map(o => [o, o[1]] as [typeof o, number]));
    const guest: any = { cred, by: R() < 0.7 ? 'nfc' : 'typed' };
    if (R() < 0.4) guest.name = pick(origin[3].split(' ')) + ' ' + pick(origin[4].split(' ')).charAt(0) + '.';
    else { const d: any = { type: R() < 0.65 ? 'Skier' : 'Snowboarder', age: wpick(AGES.map((a, k) => [a, [1, 2, 4, 5, 1][k]] as [string, number])) }; for (const p of PARTS) if (R() < 0.6) d[p] = pick(COLS); guest.desc = d; }
    const notes = R() < 0.15 ? pick(NOTES) : '';
    await c.query(`INSERT INTO events(ref,short_code,mountain,staff_code,started_at,observations,observed,logged,guest,pass_number,severity,outcome,notes,received_at,demo,quiz_incentive)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,true,$15)`,
      [ref, short, mtn, who, start, obs, observed, logged, guest, cred, sev, out, notes, new Date(start.getTime() + int(2, 30) * 60000), qi]);
    counts.events++;
    if (out !== 'qs') continue;

    // Quick Sandbag row; ~85% cleared (a few by an admin for a wrong pass read), the rest still open.
    const r = R();
    const how = r < 0.80 ? 'passed' : r < 0.85 ? 'admin: wrong pass read' : null;
    const sbRes = await c.query('INSERT INTO sandbag(pass_number,first_ref,listed_at,demo) VALUES($1,$2,$3,true) RETURNING id', [cred, ref, start]);
    const sbId = sbRes.rows[0].id; counts.sandbag++;
    if (!how) continue;
    if (how !== 'passed') { await c.query('UPDATE sandbag SET cleared_at=$1, cleared_how=$2, cleared_by=$3 WHERE id=$4', [new Date(start.getTime() + int(2, 20) * 3600e3), how, admin, sbId]); continue; }
    const tries = R() < 0.75 ? 1 : R() < 0.7 ? 2 : 3;
    let t = start.getTime() + int(24, 72) * 3600e3 - int(1, 12) * 3600e3;
    const lang = origin[2];
    for (let k = 1; k <= tries; k++) {
      const pass = k === tries, score = pass ? int(18, 20) : int(14, 17), dur = int(6, 18) * 60e3;
      const answers = Array.from({ length: 20 }, (_, j) => ({ id: 1 + ((j * 7 + k + i) % 51), ok: j < score }));
      await c.query('INSERT INTO attempts(pass_number,sandbag_id,started_at,finished_at,language,score,total,passed,answers,demo) VALUES($1,$2,$3,$4,$5,$6,20,$7,$8,true)',
        [cred, sbId, new Date(t), new Date(t + dur), lang, score, pass, JSON.stringify(answers)]);
      counts.attempts++;
      if (pass) await c.query("UPDATE sandbag SET cleared_at=$1, cleared_how='passed' WHERE id=$2", [new Date(t + dur), sbId]);
      t += dur + int(1, 20) * 3600e3;
    }
  }
  Object.assign(counts, await addDemoSurvey(c));
  return counts;
}

// 5.3 demo survey: 40 responses (Dec 2025 to Apr 2026) and 60 'shown' counts. Plain, invented demo values; not statistics.
const SV_COMMENTS = ['The staff member was friendly and explained things well.', 'Quick and easy on my phone.', 'I did not know about the slow zones before today.', 'Video would not load for a minute, then it was fine.',
  'Too many questions for a quiz on a chairlift.', 'Thanks, I will slow down near the lift lines.', 'Fair enough. I was going too fast.', 'Would be good to have this in more languages.', 'The text was small on my phone.', 'Good reminder before the weekend.'];
export async function addDemoSurvey(c: PoolClient): Promise<{ survey: number; surveyShown: number }> {
  const R = mulberry32(20260119);
  const pick = <T>(a: T[]) => a[Math.floor(R() * a.length)];
  const int = (lo: number, hi: number) => lo + Math.floor(R() * (hi - lo + 1));
  const val = (lo: number, hi: number) => R() < 0.12 ? null : int(lo, hi);   // some questions left unanswered
  // Exam responses can hang off a demo attempt (so the pass / not-yet filter has something to show); mountain comes from its event.
  const { rows: att } = await c.query(`SELECT a.id, a.finished_at, a.language, a.passed,
    COALESCE((SELECT e.mountain FROM sandbag s JOIN events e ON e.ref = s.first_ref WHERE s.id = a.sandbag_id), (SELECT e.mountain FROM sandbag_pending p JOIN events e ON e.ref = p.first_ref WHERE p.id = a.pending_id)) mountain
    FROM attempts a WHERE a.demo ORDER BY a.id`);
  const shown = new Map<string, number>(), used = new Set<string>();
  const bump = (d: Date, kind: string, mtn: string) => { const k = d.toLocaleDateString('en-CA', { timeZone: 'America/Vancouver' }) + '|' + kind + '|' + mtn; shown.set(k, (shown.get(k) || 0) + 1); };
  const langs = ['en', 'en', 'en', 'en', 'fr', 'es', 'ja', 'pt', 'ru'];
  let n = 0;
  for (let i = 0; i < 40; i++) {
    const kind = i < 22 ? 'exam' : 'quiz', a = kind === 'exam' && i < 12 ? att[i * 3 % Math.max(att.length, 1)] : null, linked = a && !used.has(a.id) ? a : null;
    if (linked) used.add(linked.id);
    const at = linked ? new Date(new Date(linked.finished_at).getTime() + int(1, 4) * 60000) : new Date(Date.UTC(2025, 11, 1) + int(0, 139) * 864e5 + int(17, 23) * 3600e3 + int(0, 59) * 60000);
    const mtn = linked ? (linked.mountain || null) : R() < 0.8 ? 'B' : 'W', met = kind === 'quiz' ? (R() < 0.35 ? true : false) : null;
    const lang = linked ? linked.language : pick(langs);
    const q1 = kind === 'exam' || met ? val(3, 10) : null, q2 = kind === 'exam' ? val(2, 10) : null;
    const comment = R() < 0.3 ? pick(SV_COMMENTS) : null;
    await c.query(`INSERT INTO survey_responses(kind,session_id,attempt_id,created_at,lang,mountain,met_staff,q1,q2,q3,q4,q5,nps,comment,demo)
      VALUES($1,gen_random_uuid(),$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,true)`,
      [kind, linked ? linked.id : null, at, lang, mtn, met, q1, q2, val(3, 10), val(2, 10), val(0, 10), val(0, 10), comment]);
    bump(at, kind, mtn || ''); n++;
  }
  for (let i = 0; i < 20; i++) bump(new Date(Date.UTC(2025, 11, 1) + int(0, 139) * 864e5 + 20 * 3600e3), R() < 0.55 ? 'exam' : 'quiz', R() < 0.8 ? 'B' : 'W');   // shown and skipped
  let total = 0;
  for (const [k, v] of shown) { const [day, kind, mountain] = k.split('|'); await c.query('INSERT INTO survey_shown(day,kind,mountain,demo,n) VALUES($1,$2,$3,true,$4)', [day, kind, mountain, v]); total += v; }
  return { survey: n, surveyShown: total };
}
