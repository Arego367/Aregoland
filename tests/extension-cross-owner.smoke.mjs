// 3835an — the extension's stand-in for `cross-owner-crypto.ts`
// (`extension/src/stand-ins/cross-owner-crypto.ts`) against the core's vectors
// (native/shared/generated/vectors/cross-owner-crypto.json).
//
// Since 3835an the app's module asks the app core for the PWv1 key part; the
// extension carries no core and opens the names its devices seal for it with
// its own WebCrypto copy. Two ways of opening the same format may never part:
// this run holds the stand-in to the vectors the web wrote before the move and
// the core gives byte for byte.
//
//   1 every sealed name opens to its text for the device it was sealed for
//   2 the same name under another device id does not open (the key is bound to it)
//   3 old plain names come back as they are; only `enc:pw1:` counts as sealed
//   4 every sealed blob of the vectors opens to its plaintext as a name would
//
// MUTANT (tests/mutants/tests/extension-cross-owner.smoke.mjs.patch): the
// stand-in derives its key without the device id → ✗ 1.
//
// Lauf: npx tsx tests/extension-cross-owner.smoke.mjs

import { readFileSync } from 'node:fs';

const v = JSON.parse(readFileSync(new URL('../native/shared/generated/vectors/cross-owner-crypto.json', import.meta.url), 'utf8'));
const standIn = await import('../extension/src/stand-ins/cross-owner-crypto.ts');

let failed = 0;
const ok = (label, cond) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) failed++; };
const open = async (key, id, stored) => {
  try { return { text: await standIn.decryptStringFromSender(key, id, stored) }; } catch (e) { return { error: e }; }
};

// The recipient B's own key, as the vectors recorded it.
const bKey = JSON.parse(v.seals.find((s) => s.recipient === 'AC-DEV-B').myKey);

for (const n of v.names) {
  const r = await open(bKey, 'AC-DEV-B', n.stored);
  ok(`1 „${n.text}" opens for its device`, r.text === n.text);
  const other = await open(bKey, 'AC-DEV-BX', n.stored);
  ok(`2 „${n.text}" does not open under another device id`, 'error' in other);
}
for (const p of v.plainNames) ok(`3 „${p.stored}" counts as sealed: ${p.isEncrypted}`, standIn.isEncryptedRecipientName(p.stored) === p.isEncrypted);
for (const p of v.plainRead) {
  const r = await open(bKey, 'AC-DEV-B', p.stored);
  ok(`3 plain „${p.stored}" comes back as it is`, r.text === p.stored);
}
for (const s of v.seals) {
  const stored = 'enc:pw1:' + Buffer.from(s.blob, 'hex').toString('base64');
  const r = await open(JSON.parse(s.myKey), s.recipient, stored);
  const want = Buffer.from(s.plain, 'hex').toString('utf8');
  ok(`4 blob of ${s.plain.length / 2} bytes for ${s.recipient} opens`, r.text === want);
}

console.log(failed ? `\n${failed} failed` : '\nextension-cross-owner: all green');
process.exit(failed ? 1 : 0);
