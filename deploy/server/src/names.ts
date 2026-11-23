// Pre-UAT display names: Blackcomb/Whistler are shown as Blackloam/Whisker until MISTY_NAMES=real.
// The database always keeps the real names; outbound text is rewritten, inbound JSON/query is mapped back.
import type { FastifyInstance } from 'fastify';

export type NamesMode = 'preuat' | 'real';
export const namesMode = (v: string | undefined): NamesMode => (String(v || '').trim().toLowerCase() === 'real' ? 'real' : 'preuat');

const FWD: Record<string, string> = { blackcomb: 'blackloam', whistler: 'whisker' };
const REV: Record<string, string> = { blackloam: 'blackcomb', whisker: 'whistler' };
const RE_FWD = /blackcomb|whistler/gi;
const RE_REV = /blackloam|whisker/gi;

function caseLike(src: string, out: string): string {
  if (src === src.toUpperCase()) return out.toUpperCase();
  if (src === src.toLowerCase()) return out;
  if (src[0] === src[0].toUpperCase() && src.slice(1) === src.slice(1).toLowerCase()) return out[0].toUpperCase() + out.slice(1);
  return out;
}

// Standalone words only: not part of a longer word, hostname, email, URL path segment or %-escape.
function standalone(s: string, i: number, len: number): boolean {
  const b = i > 0 ? s[i - 1] : '', b2 = i > 1 ? s[i - 2] : '';
  const a = s[i + len] || '', a2 = s[i + len + 1] || '';
  const isW = (c: string) => /\w/.test(c);
  if (isW(b) || b === '@' || b === '%' || isW(a) || a === '@' || a === '%') return false;
  if ((b === '.' || b === '/' || b === '-') && isW(b2)) return false;           // www.whistler, a/whistler
  if (b === '/' && (i === 1 || /[\s"'(=>]/.test(b2))) return false;             // /whistler-... path start
  if ((a === '.' || a === '/') && isW(a2)) return false;                         // whistler.com, whistler/x
  if (a === '-' && isW(a2)) {                                                    // whistler-xyz (slug/host) but "Whistler-based" prose is rewritten
    const w = s.slice(i, i + len);
    if (w === w.toLowerCase()) return false;
  }
  if (b === '-' && isW(b2)) return false;
  return true;
}

// Canvas 56: links to the real resort's site would name it, so outbound they become an opaque, reversible placeholder
// (pages show 'resort source (hidden pre-UAT)' as plain text) and inbound they turn back into the URL, so saves keep it.
// Matches with or without a scheme, and JSON/JS-escaped slashes (https:\/\/...).
const RESORT_URL = /(?:https?:(?:\\?\/){2})?(?:[a-z0-9-]+\.)*whistlerblackcomb\.com(?:(?:\\?\/|[?#])[^\s"'<>\\`)]*)?/gi;
export const HIDDEN = 'pre-uat-hidden:';
const RE_HIDDEN = /pre-uat-hidden:([A-Za-z0-9_-]+)/g;
export const hideResortUrls = (s: string) => s.replace(RESORT_URL, m => HIDDEN + Buffer.from(m, 'utf8').toString('base64url'));
export const showResortUrls = (s: string) => s.replace(RE_HIDDEN, (m, b: string) => {
  const u = Buffer.from(b, 'base64url').toString('utf8'); RESORT_URL.lastIndex = 0;
  const hit = RESORT_URL.exec(u); RESORT_URL.lastIndex = 0;
  return hit && hit[0] === u ? u : m;   // only restore what hideResortUrls made
});

export function mapText(s: string, dir: 'fwd' | 'rev' = 'fwd'): string {
  if (!s) return s;
  if (dir === 'fwd') s = hideResortUrls(s);
  const re = dir === 'fwd' ? RE_FWD : RE_REV, tbl = dir === 'fwd' ? FWD : REV;
  re.lastIndex = 0;
  const out = s.replace(re, (m, off: number, whole: string) => standalone(whole, off, m.length) ? caseLike(m, tbl[m.toLowerCase()]) : m);
  return dir === 'rev' ? showResortUrls(out) : out;
}

// Deep map string values (not keys) in place.
export function mapDeep(v: any, dir: 'fwd' | 'rev'): any {
  if (typeof v === 'string') return mapText(v, dir);
  if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) v[i] = mapDeep(v[i], dir); return v; }
  if (v && typeof v === 'object' && !Buffer.isBuffer(v)) { for (const k of Object.keys(v)) v[k] = mapDeep(v[k], dir); }
  return v;
}

const TEXT_TYPE = /^(text\/|application\/(json|javascript|x-javascript|ecmascript|xml|manifest\+json|ld\+json|x-ndjson|csv)|image\/svg\+xml)|\+json|\+xml/i;
export const isTextType = (ct: unknown) => typeof ct === 'string' && TEXT_TYPE.test(ct.trim());

async function toBuffer(p: any): Promise<Buffer> {
  if (Buffer.isBuffer(p)) return p;
  if (typeof p === 'string') return Buffer.from(p);
  const chunks: Buffer[] = [];
  for await (const c of p) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
  return Buffer.concat(chunks);
}

function mapBody(text: string, ct: string): string {
  if (/json/i.test(ct)) {
    try { return JSON.stringify(mapDeep(JSON.parse(text), 'fwd')); } catch { /* fall through to plain text */ }
  }
  return mapText(text, 'fwd');
}

// Map data (tile index, packs, elevation grid) is served byte-exact: phones verify it against the sha256 in the map manifest.
const RAW = /^\/staff\/(tiles|dem)\//;
export function installNames(app: FastifyInstance, mode: NamesMode) {
  if (mode !== 'preuat') return;
  // Never answer 304 from a cached real-name copy: drop validators on non-media requests.
  app.addHook('onRequest', async (req) => {
    if (RAW.test(req.url) || /^\/media\//.test(req.url) || /\.(jpe?g|png|webp|gif|bin|mp4|webm|mp3|m4a|ogg|woff2?|ttf|otf|ico)(\?|$)/i.test(req.url)) return;
    delete req.headers['if-none-match']; delete req.headers['if-modified-since']; delete req.headers['if-range'];
  });
  // Inbound: map JSON bodies and query strings back to the real names (Buffer uploads are left alone).
  app.addHook('preHandler', async (req) => {
    if (req.query && typeof req.query === 'object') mapDeep(req.query, 'rev');
    const b: any = req.body;
    if (b && typeof b === 'object' && !Buffer.isBuffer(b)) mapDeep(b, 'rev');
    else if (typeof b === 'string') (req as any).body = mapText(b, 'rev');
  });
  // Outbound: rewrite text responses (string, Buffer or stream payloads).
  app.addHook('onSend', async (req, reply, payload: any) => {
    const ct = reply.getHeader('content-type');
    if (payload == null || RAW.test(req.url) || !isTextType(ct) || reply.statusCode === 206 || reply.statusCode === 304) return payload;
    const buf = await toBuffer(payload);
    const out = Buffer.from(mapBody(buf.toString('utf8'), String(ct)), 'utf8');
    reply.removeHeader('etag'); reply.removeHeader('last-modified'); reply.removeHeader('accept-ranges');
    reply.header('content-length', out.length);
    return out;
  });
}
