// Account key writes: pair probe, write queue, chained lineage (3041j, review 3040 T4).
//
// Regression test for commit e5326ba3 (task 2943bp, E MED 3 / E LOW 13) in
// src/app/lib/account-key.ts. Runs against the REAL module; only browser
// globals (localStorage, window, document, navigator) are faked. Keys and
// signatures are real (src/app/auth/crypto.ts). Incoming records go through
// the real sync engine (`applySyncState` -> pot `account_key` -> merge).
//
// Covered:
//   1. Pair probe (`privateMatchesPublic`): a record whose private half does
//      not belong to its public half is NOT taken — neither from the sync pot
//      (merge) nor from the rotation handshake (`adoptAccountKeyFromIssuer`).
//      Positive controls: the same paths take an honest pair.
//   2. Write queue (`serialisedKeyWrite` + `storedStillIs`): overlapping
//      writers run one after another. Made deterministic by holding one
//      writer at a gate inside WebCrypto (a wrapped `crypto.subtle` method):
//      2a. a merge of an older key (held at its pair probe) and ensureAccountKey
//          started meanwhile -> the older key ends up stored, ensure returns it;
//      2b. a rotation (held at key generation) and a same-key merge that
//          extends the lineage -> the rotation still lands (new key stored).
//   3. Same-key merge (`chainedLineage`): only successions that chain back to
//      OUR key are taken; unrelated self-made pairs are dropped; 16+ unrelated
//      pairs cannot evict the own chain K1->K2 (MAX_CARRIED_SUCCESSIONS).
//
// Runs as:  npx tsx tests/account-key-writes.smoke.mjs

const worlds = new Map();
let cur = new Map();
const useWorld = (name) => {
  if (!worlds.has(name)) worlds.set(name, new Map());
  cur = worlds.get(name);
};
globalThis.localStorage = {
  getItem: (k) => (cur.has(k) ? cur.get(k) : null),
  setItem: (k, v) => cur.set(k, String(v)),
  removeItem: (k) => cur.delete(k),
  clear: () => cur.clear(),
  key: (i) => Array.from(cur.keys())[i] ?? null,
  get length() { return cur.size; },
};
const bus = new EventTarget();
globalThis.window = globalThis;
globalThis.addEventListener = (t, fn) => bus.addEventListener(t, fn);
globalThis.removeEventListener = (t, fn) => bus.removeEventListener(t, fn);
globalThis.dispatchEvent = (e) => bus.dispatchEvent(e);
globalThis.CustomEvent = class extends Event { constructor(type, init) { super(type); this.detail = init?.detail; } };
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: false }, configurable: true }); } catch { /* already set */ }
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

// ── Gates inside WebCrypto (browser global) ─────────────────────────────────
// A gate holds ONE writer at a known await so a second writer can start in
// between — the overlap the write queue is there for, without timing luck.
const subtle = globalThis.crypto.subtle;
const origSign = subtle.sign.bind(subtle);
const origGenerateKey = subtle.generateKey.bind(subtle);
const PROBE_PREFIX = "aregoland-account-key-probe:";
const gates = { probe: null, keygen: null };
function armGate(name) {
  let release;
  const p = new Promise((r) => { release = r; });
  gates[name] = { p, hit: false, release: () => { gates[name] = null; release(); } };
  return gates[name];
}
subtle.sign = async (alg, key, data) => {
  const g = gates.probe;
  if (g && new TextDecoder().decode(data).startsWith(PROBE_PREFIX)) { g.hit = true; await g.p; }
  return origSign(alg, key, data);
};
subtle.generateKey = async (...args) => {
  const g = gates.keygen;
  if (g) { g.hit = true; await g.p; }
  return origGenerateKey(...args);
};

const { generateIdentityKeyPair, exportKeyPairAsJWK } = await import("../src/app/auth/crypto.ts");
const lineage = await import("../src/app/lib/account-key-lineage.ts");
const accountKey = await import("../src/app/lib/account-key.ts");
const syncEngine = await import("../src/app/lib/sync-engine.ts");

let failed = 0;
let passed = 0;
function ok(cond, label) {
  if (cond) { passed++; console.log(`  ok: ${label}`); }
  else { failed++; console.error(`FAIL: ${label}`); }
}

const canonicalPub = (jwk) => JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
const same = (a, b) => !!a && !!b && canonicalPub(a) === canonicalPub(b);
const newPair = async () => exportKeyPairAsJWK(await generateIdentityKeyPair());
const hoursAgo = (h) => new Date(Date.now() - h * 3_600_000).toISOString();
const rec = (pair, createdAt, lin) => ({ publicKeyJwk: pair.publicKeyJwk, privateKeyJwk: pair.privateKeyJwk, createdAt, ...(lin ? { lineage: lin } : {}) });
const stored = () => JSON.parse(localStorage.getItem("aregoland_account_key") ?? "null");
const sigKey = (r) => `${r.prevSig}|${r.nextSig}`;
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
/** Waits for `cond` with a deadline; if it never holds, the check after it goes red. */
const until = async (cond, ms = 5000) => {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await delay(5);
};
/** Settled within `ms`? (does not throw) */
const settlesWithin = (p, ms) => Promise.race([p.then(() => true, () => true), delay(ms).then(() => false)]);

/** A fresh device: own storage, fresh session state of the lineage store. */
function freshWorld(name) {
  useWorld(name);
  cur.clear();
  lineage.resetAccountKeyLineageForTests();
}
/** Offer a record over the real sync pot (-> mergeAccountKey). */
function offer(record) {
  return syncEngine.applySyncState({ type: "sync_state", full: true, maxSeq: 0, pots: { account_key: [record] }, ts: new Date().toISOString() }, "geschwister");
}

// Wire the pot. initAccountKeySync also runs ensureAccountKey once — let it
// land in a scratch world so it does not touch the cases below.
freshWorld("scratch");
accountKey.initAccountKeySync();
await until(() => !!stored());
await delay(20);

// ── 1. Pair probe ───────────────────────────────────────────────────────────
{
  const KA = await newPair();
  const KB = await newPair();
  const K0 = await newPair();

  // 1a. Sync pot (merge), no local key: real public KA + private of KB.
  freshWorld("probe-merge");
  await offer({ publicKeyJwk: KA.publicKeyJwk, privateKeyJwk: KB.privateKeyJwk, createdAt: hoursAgo(5) });
  await delay(10);
  ok(stored() === null, "1a: merge — public KA with the private half of KB is not stored");
  ok(accountKey.getAccountPublicKeyJwk() === null, "1a: merge — no account key is reported afterwards");

  // 1b. Same, private half = KA's public coordinates with KB's scalar.
  freshWorld("probe-merge-d");
  await offer({ publicKeyJwk: KA.publicKeyJwk, privateKeyJwk: { ...KA.privateKeyJwk, d: KB.privateKeyJwk.d }, createdAt: hoursAgo(5) });
  await delay(10);
  ok(stored() === null, "1b: merge — KA with a foreign private scalar d is not stored");

  // 1c. Positive control: the honest pair over the same path is taken.
  freshWorld("probe-merge-ok");
  await offer(rec(KA, hoursAgo(5)));
  await delay(10);
  ok(same(stored()?.publicKeyJwk, KA.publicKeyJwk), "1c: control — the honest pair KA is stored over the same pot");

  // 1d. Rotation handshake (adopt): lineage K0->KA is real and ends on KA,
  //     but the private half is KB's.
  const s0A = await lineage.createAccountKeySuccession("rotate", K0, KA);
  freshWorld("probe-adopt");
  const adopted = await accountKey.adoptAccountKeyFromIssuer({ publicKeyJwk: KA.publicKeyJwk, privateKeyJwk: KB.privateKeyJwk, createdAt: hoursAgo(1), lineage: [s0A] });
  ok(adopted === false, "1d: adopt — a record with a non-matching private half is refused (false)");
  ok(stored() === null, "1d: adopt — nothing is stored");

  // 1e. Positive control for adopt.
  freshWorld("probe-adopt-ok");
  const adoptedOk = await accountKey.adoptAccountKeyFromIssuer({ ...rec(KA, hoursAgo(1)), lineage: [s0A] });
  ok(adoptedOk === true && same(stored()?.publicKeyJwk, KA.publicKeyJwk), "1e: control — adopt takes the honest pair KA");
}

// ── 2. Write queue ──────────────────────────────────────────────────────────
{
  // 2a. merge(older K_old) held at its pair probe; ensureAccountKey starts meanwhile.
  freshWorld("queue-ensure");
  const Kold = await newPair();
  const gate = armGate("probe");
  const merging = offer(rec(Kold, hoursAgo(48)));
  await until(() => gate.hit);
  ok(gate.hit, "2a: setup — the merge is held at its pair probe (store still empty)");
  const ensuring = accountKey.ensureAccountKey();
  // With the queue, ensure waits for the merge; without, it would create and
  // store its own key now. Give it time either way, then let the merge go on.
  await settlesWithin(ensuring, 500);
  gate.release();
  const [, ensured] = await Promise.all([merging, ensuring]);
  await delay(10);
  ok(same(stored()?.publicKeyJwk, Kold.publicKeyJwk), "2a: the older incoming key is the stored record (not a key created meanwhile)");
  ok(same(ensured?.publicKeyJwk, Kold.publicKeyJwk), "2a: ensureAccountKey returns the stored key, not one it created in between");

  // 2b. rotate held at key generation; a same-key merge extending the lineage
  //     is offered meanwhile. The rotation must still land.
  freshWorld("queue-rotate");
  const K0 = await newPair();
  const K1 = await newPair();
  localStorage.setItem("aregoland_account_key", JSON.stringify(rec(K1, hoursAgo(24 * 30))));
  const s01 = await lineage.createAccountKeySuccession("rotate", K0, K1);
  const kg = armGate("keygen");
  const rotating = accountKey.rotateAccountKeyForRemoval();
  await until(() => kg.hit);
  ok(kg.hit, "2b: setup — the rotation is held at key generation");
  const merging2 = offer(rec(K1, hoursAgo(24 * 30), [s01]));
  await settlesWithin(merging2, 500);
  kg.release();
  const [rotated] = await Promise.all([rotating, merging2]);
  await delay(10);
  const after = stored();
  ok(!!rotated && !same(rotated.publicKeyJwk, K1.publicKeyJwk), "2b: the rotation succeeds (returns a new record)");
  ok(!!after && !!rotated && same(after.publicKeyJwk, rotated.publicKeyJwk), "2b: the rotated key is the stored record (not overwritten, not abandoned)");
  ok(!!after && (after.lineage ?? []).some((r) => same(r.prev, K1.publicKeyJwk) && same(r.next, rotated?.publicKeyJwk)), "2b: the stored lineage carries K1 -> new key");
}

// ── 3. Same-key merge: only the chain back to our key ───────────────────────
{
  const K0 = await newPair();
  const K1 = await newPair();
  const K2 = await newPair();
  const s01 = await lineage.createAccountKeySuccession("rotate", K0, K1);
  const s12 = await lineage.createAccountKeySuccession("rotate", K1, K2);
  const junk = [];
  for (let i = 0; i < 17; i++) {
    const X = await newPair();
    const Y = await newPair();
    junk.push(await lineage.createAccountKeySuccession("merge", X, Y));
  }
  ok(!!s01 && !!s12 && junk.every(Boolean), "3: setup — all successions are validly signed");
  const local = rec(K2, hoursAgo(24 * 30), [s12]);
  const install = () => localStorage.setItem("aregoland_account_key", JSON.stringify(local));

  // 3a. 16 unrelated self-made pairs on a same-key record.
  freshWorld("chain-junk");
  install();
  await offer(rec(K2, local.createdAt, junk.slice(0, 16)));
  await delay(10);
  const a = stored();
  const aKeys = (a?.lineage ?? []).map(sigKey);
  ok(aKeys.includes(sigKey(s12)), "3a: 16 unrelated pairs do not evict the own chain K1 -> K2");
  ok(!junk.some((j) => aKeys.includes(sigKey(j))), "3a: none of the unrelated pairs is taken");
  ok(aKeys.length === 1, `3a: stored lineage is unchanged (length ${aKeys.length}, expected 1)`);

  // 3b. Unrelated pairs plus K0 -> K1 (chains back to K2 via the own K1 -> K2).
  freshWorld("chain-mixed");
  install();
  await offer(rec(K2, local.createdAt, [...junk.slice(0, 15), s01]));
  await delay(10);
  const b = stored();
  const bKeys = (b?.lineage ?? []).map(sigKey);
  ok(same(b?.publicKeyJwk, K2.publicKeyJwk), "3b: the key stays K2");
  ok(bKeys.includes(sigKey(s01)), "3b: K0 -> K1 (chains to our key) is taken");
  ok(bKeys.includes(sigKey(s12)), "3b: the own K1 -> K2 stays");
  ok(!junk.some((j) => bKeys.includes(sigKey(j))), "3b: the unrelated pairs are dropped");
  ok(JSON.stringify(bKeys) === JSON.stringify([sigKey(s01), sigKey(s12)]), "3b: order oldest first: [K0->K1, K1->K2]");
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
