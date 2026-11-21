// 4.2: identify an uploaded picture or video from its bytes and read a video's length from its headers.
// No ffmpeg or sharp on the VM, so this parses the containers directly: MP4 (moov/mvhd) and WebM (EBML Segment/Info/Duration).
import { open } from 'node:fs/promises';

// Video length: 10 minutes (user, 21 Nov; was 90 s).
export const MEDIA_LIMITS = { image: { bytes: 5 * 1024 * 1024 }, video: { bytes: 50 * 1024 * 1024, seconds: 600 } } as const;
export type Probe = { kind: 'image' | 'video'; type: string; ext: string; duration?: number };

async function readAt(fh: any, pos: number, len: number): Promise<Buffer> {
  const b = Buffer.alloc(len);
  const { bytesRead } = await fh.read(b, 0, len, pos);
  return b.subarray(0, bytesRead);
}

export async function probeMedia(file: string): Promise<Probe | null> {
  const fh = await open(file, 'r');
  try {
    const size = (await fh.stat()).size;
    const h = await readAt(fh, 0, 64);
    if (h.length < 12) return null;
    if (h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff) return { kind: 'image', type: 'image/jpeg', ext: 'jpg' };
    if (h.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { kind: 'image', type: 'image/png', ext: 'png' };
    if (h.toString('latin1', 0, 4) === 'RIFF' && h.toString('latin1', 8, 12) === 'WEBP') return { kind: 'image', type: 'image/webp', ext: 'webp' };
    if (h.toString('latin1', 4, 8) === 'ftyp') return { kind: 'video', type: 'video/mp4', ext: 'mp4', duration: await mp4Duration(fh, size) };
    if (h.readUInt32BE(0) === 0x1a45dfa3 && h.toString('latin1').includes('webm')) return { kind: 'video', type: 'video/webm', ext: 'webm', duration: await webmDuration(fh, size) };
    return null;
  } finally { await fh.close(); }
}

// Walk boxes in [start, end); return the first child of the given type.
async function findBox(fh: any, start: number, end: number, type: string): Promise<{ pos: number; size: number; hdr: number } | null> {
  let pos = start;
  while (pos + 8 <= end) {
    const b = await readAt(fh, pos, 16);
    if (b.length < 8) return null;
    let sz = b.readUInt32BE(0), hdr = 8;
    if (sz === 1) { if (b.length < 16) return null; sz = Number(b.readBigUInt64BE(8)); hdr = 16; }
    else if (sz === 0) sz = end - pos;
    if (sz < hdr) return null;
    if (b.toString('latin1', 4, 8) === type) return { pos, size: sz, hdr };
    pos += sz;
  }
  return null;
}
async function mp4Duration(fh: any, size: number): Promise<number | undefined> {
  const moov = await findBox(fh, 0, size, 'moov');
  if (!moov) return undefined;
  const mvhd = await findBox(fh, moov.pos + moov.hdr, moov.pos + moov.size, 'mvhd');
  if (!mvhd) return undefined;
  const b = await readAt(fh, mvhd.pos + mvhd.hdr, 32);
  const v1 = b[0] === 1;
  const scale = v1 ? b.readUInt32BE(20) : b.readUInt32BE(12);
  const dur = v1 ? Number(b.readBigUInt64BE(24)) : b.readUInt32BE(16);
  return scale > 0 && dur > 0 && dur !== 0xffffffff ? dur / scale : undefined;
}

// EBML variable-length integers.
function vint(b: Buffer, i: number, keepMarker: boolean): { v: number; len: number; unknown: boolean } | null {
  const first = b[i]; if (first === undefined || first === 0) return null;
  let len = 1; while (len <= 8 && !(first & (0x80 >> (len - 1)))) len++;
  if (len > 8 || i + len > b.length) return null;
  let v = keepMarker ? first : first & (0xff >> len), allOnes = (first & (0xff >> len)) === (0xff >> len);
  for (let k = 1; k < len; k++) { v = v * 256 + b[i + k]; if (b[i + k] !== 0xff) allOnes = false; }
  return { v, len, unknown: !keepMarker && allOnes };
}
async function webmDuration(fh: any, size: number): Promise<number | undefined> {
  // The Info element sits near the start of the Segment; 1 MB is plenty.
  const b = await readAt(fh, 0, Math.min(size, 1 << 20));
  let i = 0;
  const elem = (at: number) => { const id = vint(b, at, true); if (!id) return null; const sz = vint(b, at + id.len, false); if (!sz) return null; return { id: id.v, start: at + id.len + sz.len, size: sz.unknown ? Infinity : sz.v }; };
  const ebml = elem(0); if (!ebml || ebml.id !== 0x1a45dfa3) return undefined;
  i = ebml.start + ebml.size;
  const seg = elem(i); if (!seg || seg.id !== 0x18538067) return undefined;
  i = seg.start;
  let scale = 1e6, dur: number | undefined;
  while (i < b.length) {
    const e = elem(i); if (!e) break;
    if (e.id === 0x1549a966) { // Info
      const end = Math.min(e.start + e.size, b.length);
      let j = e.start;
      while (j < end) {
        const c = elem(j); if (!c || !isFinite(c.size)) break;
        if (c.id === 0x2ad7b1) { let v = 0; for (let k = 0; k < c.size; k++) v = v * 256 + b[c.start + k]; scale = v; }
        if (c.id === 0x4489) dur = c.size === 4 ? b.readFloatBE(c.start) : c.size === 8 ? b.readDoubleBE(c.start) : undefined;
        j = c.start + c.size;
      }
      break;
    }
    if (e.id === 0x1f43b675 || !isFinite(e.size)) break; // reached a Cluster without Info
    i = e.start + e.size;
  }
  return dur && dur > 0 ? (dur * scale) / 1e9 : undefined;
}
