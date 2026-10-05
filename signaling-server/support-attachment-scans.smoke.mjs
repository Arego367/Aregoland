// Smoke-Test 2941i — the JPEG metadata walk of the support attachments
// (support-attachment.js, `anhangPruefen`) covers EVERY scan, not only the
// first, and cuts whatever trails the end of image.
//
// Run: node signaling-server/support-attachment-scans.smoke.mjs

import { anhangPruefen } from './support-attachment.js';

let failed = 0;
function check(name, ok) {
  if (!ok) failed++;
  console.log(`${ok ? '✓' : '✗'} ${name}`);
}

const seg = (marker, body) => { const b = Buffer.from(body); const h = Buffer.from([0xff, marker, 0, 0]); h.writeUInt16BE(b.length + 2, 2); return Buffer.concat([h, b]); };
const sos = (data) => Buffer.concat([Buffer.from([0xff, 0xda, 0, 4, 1, 2]), Buffer.from(data)]);

// Progressive: two scans, between them a comment and an APP1 — plus a stuffed
// 0xFF 0x00 and a restart marker inside the coded data, and a tail after EOI.
const PROGRESSIVE = Buffer.concat([
  Buffer.from([0xff, 0xd8]),
  seg(0xe0, 'JFIF\0\x01\x01'),
  seg(0xdb, 'QQ'),
  sos('SCAN1'), Buffer.from([0xff, 0x00]), Buffer.from('MEHR'), Buffer.from([0xff, 0xd0]), Buffer.from('NACHRST'),
  seg(0xfe, 'Kommentar zwischen den Scans'),
  seg(0xe1, 'Exif\0\0GPS 52.52 13.40'),
  seg(0xc4, 'HUFF'),
  sos('SCAN2'),
  Buffer.from([0xff, 0xd9]),
  Buffer.from('ANGEHAENGT GPS 48.13 11.57 Bewegungsbild'),
]);

const r = anhangPruefen(PROGRESSIVE);
check('progressive JPEG is accepted', r.ok);
const out = r.ok ? r.buf : Buffer.alloc(0);
check('comment between scans is gone', !out.includes('Kommentar'));
check('APP1 between scans is gone', !out.includes('Exif'));
check('tail after end of image is gone', !out.includes('ANGEHAENGT'));
check('no GPS left anywhere', !out.includes('GPS'));
check('both scans kept, with stuffing and restart', out.includes('SCAN1') && out.includes(Buffer.from([0xff, 0x00])) && out.includes('MEHR')
  && out.includes(Buffer.from([0xff, 0xd0])) && out.includes('NACHRST') && out.includes('SCAN2'));
check('Huffman table between the scans kept', out.includes('HUFF'));
check('ends with end of image', out.subarray(-2).equals(Buffer.from([0xff, 0xd9])));

// A baseline file without EOI (cut while saving) keeps its picture data.
const OHNE_EOI = Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe0, 'JFIF\0\x01\x01'), sos('BILDDATEN')]);
const r2 = anhangPruefen(OHNE_EOI);
check('JPEG without end of image keeps its data', r2.ok && r2.buf.includes('BILDDATEN'));

if (failed) { console.error(`\n${failed} check(s) failed.`); process.exit(1); }
console.log('\nall checks passed.');
