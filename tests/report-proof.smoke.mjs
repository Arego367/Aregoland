// 3375bk — the fingerprint of a report is the same on the device and on the
// server: the app's canonical form (src/app/lib/report-canonical.ts) against
// signaling's twin (report-intake.js), built from what the app would send —
// awkward words included (line ends, control characters, spaces in names, an
// id of the wrong shape, a medium whose original was missing). A change of
// one byte of a medium or of a word gives another fingerprint.
// Run: npx tsx tests/report-proof.smoke.mjs
import { createHash } from 'node:crypto';
import { reportFingerprint } from '../src/app/lib/report-canonical.ts';
import { buildZip } from '../src/app/lib/report-zip.ts';
import { readReportPayload, zipEntryHashes, reportFingerprint as serverFingerprint } from '../signaling-server/report-intake.js';

let fail = 0;
const check = (cond, label, info = '') => { console.log(`${cond ? '✓' : '✗'} ${label}${cond ? '' : ` ${info}`}`); if (!cond) fail++; };

const photo = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 8, 7, 6]);
const voice = new Uint8Array(5000).map((_, i) => i % 256);
const items = [
  { mine: false, name: '  Bob \n Bauer ', deviceId: 'AC-1111-2222-3333-4444-5555-6666', at: 1792260000123, kind: 'text', text: 'Du bist\r\ndumm\u0007 ', reported: false },
  { mine: true, name: '', deviceId: null, at: 1792260001000, kind: 'text', text: 'Lass mich', reported: false },
  { mine: false, name: 'Bob', deviceId: 'not-an-id', at: 1792260002000, kind: 'photo', text: 'Bild', reported: false, mime: 'image/jpeg', blob: new Blob([photo]) },
  { mine: false, name: 'Bob', deviceId: 'AC-1111-2222-3333-4444-5555-6666', at: 1792260003000, kind: 'voice', text: '', reported: true, mime: 'audio/webm', blob: new Blob([voice]) },
  { mine: false, name: 'Bob', deviceId: 'AC-1111-2222-3333-4444-5555-6666', at: 1792260004000, kind: 'video', text: '', reported: false, blob: null },
];
const target = { kind: 'message', name: 'Bob  Bauer', deviceId: 'AC-1111-2222-3333-4444-5555-6666' };
const reasons = ['threat', 'insult', 'threat'];
const note = '  Jeden\r\nTag ';

const client = await reportFingerprint({ target, reasons, note, items });

// What postReport sends: messages with their file names, the media in one stored zip.
const entries = [];
const messages = items.map((it) => {
  let file;
  if (it.kind !== 'text' && it.blob) {
    file = `medien/${entries.length + 1}.${it.kind === 'photo' ? 'jpg' : 'webm'}`;
    entries.push({ name: file, bytes: it.kind === 'photo' ? photo : voice });
  }
  return { mine: it.mine, name: it.name, deviceId: it.deviceId, at: it.at, kind: it.kind, text: it.text, ...(file ? { file } : {}), reported: it.reported };
});
const payload = { target, reasons, note: note.trim(), messages, media: Buffer.from(buildZip(entries)).toString('base64'), proof: client };
const read = readReportPayload(JSON.parse(JSON.stringify(payload)));
check(read.ok, 'the server reads the payload', JSON.stringify(read));
const server = serverFingerprint(read.value, zipEntryHashes(read.value.media, createHash), createHash);
check(server === client, 'device and server build the same fingerprint', `${client} ≠ ${server}`);
check(read.value.proof === client, 'the fingerprint travels with the report');

const changedMedium = new Uint8Array(photo); changedMedium[7] ^= 1;
const other = await reportFingerprint({ target, reasons, note, items: items.map((it) => (it.kind === 'photo' ? { ...it, blob: new Blob([changedMedium]) } : it)) });
check(other !== client, 'one byte of a medium changes the fingerprint');
const otherWord = await reportFingerprint({ target, reasons, note: 'Jeden Tag!', items });
check(otherWord !== client, 'a changed word changes the fingerprint');
console.log(fail ? `${fail} failed` : 'all passed');
process.exit(fail ? 1 : 0);
