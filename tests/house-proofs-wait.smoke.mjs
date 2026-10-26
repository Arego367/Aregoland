// 3835cp — the house cloud's signed forms are the core's (cards module); every
// asynchronous way in waits for the module instead of failing while it loads.
//
// Proofs and policies come in with the house sync right at start, before the
// cards module stands (it loads after the first paint). A check that threw
// `CoreNotReady` there would drop a good record or policy for that round. Each
// check below is called while the module is NOT loaded — all at once, so each
// one has to wait by itself — and must give the answer the web app gave before
// 3835cp (house-proofs.json).
//
//   1 the cards module is not loaded when the checks are asked
//   2 verifySpaceIndexWriteProof answers every write case
//   3 verifySpaceIndexCreateProof answers every creation case
//   4 verifySpaceIndexDeleteProof answers every delete case
//   5 verifyDelegationGrant answers every grant case
//   6 verifySignedFolderSharePolicy answers every policy case
//   7 verifyIncomingFolderSharePolicies answers every incoming list
//
// MUTANT (tests/mutants/tests/house-proofs-wait.smoke.mjs.patch):
// verifySignedFolderSharePolicy asks the core without waiting → ✗ 6.
//
// Lauf: npx tsx tests/house-proofs-wait.smoke.mjs

import { readFileSync } from 'node:fs';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

const v = JSON.parse(readFileSync(new URL('../native/shared/generated/vectors/house-proofs.json', import.meta.url), 'utf8'));
const core = await import('../src/app/lib/core/app-core.ts');
const w = await import('../src/app/lib/space-cloud-index-write-signature.ts');
const d = await import('../src/app/lib/space-cloud-index-delete-signature.ts');
const g = await import('../src/app/lib/space-cloud-delegation.ts');
const s = await import('../src/app/lib/space-cloud-folder-share-policy.ts');

let failed = 0;
const ok = (label, cond) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) failed++; };
const settle = (p) => p.then((value) => ({ value }), (e) => ({ error: String(e?.message ?? e) }));
const parse = (t) => (t === null ? undefined : JSON.parse(t));
const shown = (r) => (r.error ? ` (threw ${r.error})` : '');

ok('1 the cards module is not loaded', !core.cardsReady());

// Every call starts before the module stands.
const calls = [
  ...v.write.map((c) => ['2', c.name, settle(w.verifySpaceIndexWriteProof(parse(c.record), { spaceId: c.spaceId, kind: c.kind, now: c.now })),
    (r) => JSON.stringify(r.value ?? null) === c.ret]),
  ...v.create.map((c) => ['3', c.name, settle(w.verifySpaceIndexCreateProof(parse(c.record), { spaceId: c.spaceId, kind: c.kind })),
    (r) => r.value === c.ret]),
  ...v.deletes.map((c) => ['4', c.name, settle(d.verifySpaceIndexDeleteProof(parse(c.proof), c.expected)), (r) => r.value === c.ret]),
  ...v.grantVerify.map((c) => ['5', c.name, settle(g.verifyDelegationGrant(parse(c.grant), c.founder)), (r) => r.value === c.ret]),
  ...v.shareVerify.map((c) => ['6', c.name, settle(s.verifySignedFolderSharePolicy(parse(c.policy), parse(c.expected))), (r) => r.value === c.ret]),
  ...v.incoming.map((c) => ['7', c.name, settle(s.verifyIncomingFolderSharePolicies({
    spaceId: v.space, founderId: c.founderId ?? undefined, local: parse(c.local), incoming: parse(c.incoming), now: v.now,
  })), (r) => JSON.stringify(r.value) === c.ret]),
];
ok('1 still not loaded once every check is asked', !core.cardsReady());
for (const [n, name, p, right] of calls) {
  const r = await p;
  ok(`${n} ${name}${shown(r)}`, !r.error && right(r));
}

console.log(failed ? `\n${failed} failed` : '\nhouse-proofs-wait: all green');
process.exit(failed ? 1 : 0);
