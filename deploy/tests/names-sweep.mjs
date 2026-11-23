// Run: node deploy/tests/names-sweep.mjs "$PWD/deploy"  (every served text file through the pre-UAT rewrite; lists any real names left, which should be URLs and file names only)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os';
import { pathToFileURL } from 'node:url';
const root = process.argv[2], server = path.join(root, 'server');
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-'));
execFileSync(path.join(server, 'node_modules/.bin/tsc'), ['-p', server, '--outDir', out, '--noEmit', 'false'], { stdio: 'inherit' });
fs.writeFileSync(path.join(out, 'package.json'), '{"type":"module"}');
const f = fs.readdirSync(out, {recursive: true}).find(p => p.endsWith('names.js'));
const { mapText, mapDeep } = await import(pathToFileURL(path.join(out, f)));
const files = [];
const walk = d => { for (const e of fs.readdirSync(d, {withFileTypes: true})) { const p = path.join(d, e.name); if (e.isDirectory()) { if (!/tiles|dem/.test(e.name)) walk(p); } else if (/\.(html|js|json|webmanifest|css|svg)$/.test(e.name)) files.push(p); } };
walk(path.join(root, 'web')); files.push(path.join(root, 'db/seed-questions.json'));
let changed = 0;
for (const p of files) {
  const s = fs.readFileSync(p, 'utf8');
  const m = p.endsWith('.json') ? JSON.stringify(mapDeep(JSON.parse(s), 'fwd')) : mapText(s);
  const n = (s.match(/blackcomb|whistler/gi) || []).length; if (!n) continue;
  const left = [...m.matchAll(/.{0,30}(blackcomb|whistler).{0,20}/gi)].map(x => x[0]).filter(l => !/(fetch\('dem\/|blackcomb-dem\.)/.test(l));
  console.log(path.relative(root, p), 'had', n, 'left', left.length); left.forEach(l => console.log('   ', l));
  // reverse round-trip
  if (mapText(m, 'rev') !== (p.endsWith('.json') ? JSON.stringify(JSON.parse(s)) : s)) console.log('   ROUND-TRIP DIFF');
}
