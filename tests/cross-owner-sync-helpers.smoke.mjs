// 3835cd — the three synchronous checks of `cross-owner-crypto.ts` answer
// while the app core's cards module is NOT loaded.
//
// Their callers run before the module stands (guardian relay and settings,
// child state, device hold, soft blocks, the cloud list render): a yes/no or a
// size cannot wait and has no „while loading" value. The checks stay pure on
// the web; the core gives the same answers for the native apps, and both are
// held to the vectors the web wrote (cross-owner-crypto.json).
//
//   1 the cards module is not loaded when the checks are asked
//   2 isPwcv1Blob answers every magic case of the vectors
//   3 plaintextSizeFromPwcv1 answers every size case
//   4 isEncryptedRecipientName answers every name case (sealed and plain)
//
// MUTANT (tests/mutants/tests/cross-owner-sync-helpers.smoke.mjs.patch):
// isPwcv1Blob asks the core unguarded again → ✗ 2.
//
// Lauf: npx tsx tests/cross-owner-sync-helpers.smoke.mjs

import { readFileSync } from 'node:fs';

const v = JSON.parse(readFileSync(new URL('../native/shared/generated/vectors/cross-owner-crypto.json', import.meta.url), 'utf8'));
const core = await import('../src/app/lib/core/app-core.ts');
const c = await import('../src/app/lib/cross-owner-crypto.ts');

let failed = 0;
const ok = (label, cond) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) failed++; };
const answer = (f) => { try { return { value: f() }; } catch (e) { return { error: String(e) }; } };

ok('1 the cards module is not loaded', !core.cardsReady());
for (const m of v.magic) {
  const r = answer(() => c.isPwcv1Blob(Uint8Array.from(Buffer.from(m.bytes, 'hex'))));
  ok(`2 magic ${m.bytes || '(empty)'} → ${m.ret}${r.error ? ` (threw ${r.error})` : ''}`, r.value === m.ret);
}
for (const s of v.sizes) {
  const r = answer(() => c.plaintextSizeFromPwcv1(s.n));
  ok(`3 size ${s.n} → ${s.ret}${r.error ? ` (threw ${r.error})` : ''}`, r.value === s.ret);
}
for (const n of [...v.plainNames.map((p) => [p.stored, p.isEncrypted]), ...v.names.map((n) => [n.stored, true])]) {
  const r = answer(() => c.isEncryptedRecipientName(n[0]));
  ok(`4 name „${n[0].slice(0, 20)}" sealed: ${n[1]}${r.error ? ` (threw ${r.error})` : ''}`, r.value === n[1]);
}

console.log(failed ? `\n${failed} failed` : '\ncross-owner-sync-helpers: all green');
process.exit(failed ? 1 : 0);
