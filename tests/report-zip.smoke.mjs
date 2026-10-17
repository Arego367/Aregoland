// 3375bi — the stored ZIP of a report's media (src/app/lib/report-zip.ts):
// a standard reader opens it, names and bytes come back unchanged, the CRC is
// the zlib one. Run: npx tsx tests/report-zip.smoke.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32 as zlibCrc } from 'node:zlib';
import { buildZip, crc32 } from '../src/app/lib/report-zip.ts';

let fail = 0;
const check = (cond, label) => { console.log(`${cond ? '✓' : '✗'} ${label}`); if (!cond) fail++; };

const bytes = new Uint8Array(70_000).map((_, i) => (i * 31) % 251);
check(crc32(bytes) === zlibCrc(bytes), 'crc32 equals zlib');
check(crc32(new Uint8Array()) === 0, 'crc32 of nothing is 0');

const entries = [
  { name: 'medien/1.jpg', bytes: new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]), date: new Date(2026, 9, 17, 18, 3, 12) },
  { name: 'medien/2.m4a', bytes },
];
const zip = buildZip(entries);
const dir = mkdtempSync(join(tmpdir(), 'report-zip-'));
const file = join(dir, 'm.zip');
writeFileSync(file, zip);
// Python's zipfile is a strict, independent reader (testzip checks every CRC).
const out = execFileSync('python3', ['-I', '-c', `
import sys, zipfile, hashlib
z = zipfile.ZipFile(sys.argv[1])
print(z.testzip())
for i in z.infolist():
    print(i.filename, i.compress_type, i.file_size, hashlib.sha256(z.read(i.filename)).hexdigest(), i.date_time)
`, file]).toString().trim().split('\n');
check(out[0] === 'None', `every CRC checks (${out[0]})`);
const sha = (b) => execFileSync('python3', ['-I', '-c', 'import sys,hashlib;print(hashlib.sha256(sys.stdin.buffer.read()).hexdigest())'], { input: Buffer.from(b) }).toString().trim();
check(out[1].startsWith(`medien/1.jpg 0 6 ${sha(entries[0].bytes)} (2026, 10, 17, 18, 3, 12)`), `first file, stored, time kept: ${out[1]}`);
check(out[2].startsWith(`medien/2.m4a 0 70000 ${sha(bytes)}`), `second file byte for byte: ${out[2]}`);
check(zip[0] === 0x50 && zip[1] === 0x4b && zip[2] === 3 && zip[3] === 4, 'starts with a local header (what signaling checks)');
console.log(fail ? `${fail} failed` : 'all passed');
process.exit(fail ? 1 : 0);
