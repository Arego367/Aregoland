// Smoke 3505s — a stale „Gehört auf dem Server jemand anderem" on the
// founder's other device is asked again and goes.
//
// Aras' PC showed his own house „Test" as belonging to someone else: the note
// was written once, and only the device ACTING for the founder (the phone,
// while it is there) anchors and retries — the PC never cleared it.
//
// Checked: a founder device that is not acting asks the server again for each
// house it holds a note for, as the founder's device (`founderOf`); a good
// answer clears the note; the acting device, a non-founder device, a closed
// house and a house without a note are not asked.
//
// CROSS-CHECKED: with the `founderOf` line taken out, the call carries no
// founder and the check „as the founder's device" goes red.
//
// Run: npx tsx tests/space-anchor-recheck.smoke.mjs

let store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log(`✓ ${msg}`); } else { fail++; console.error(`✗ ${msg}`); } };

const PHONE = "AC-PHON-1111-2222-3333-4444-0001";
const PC = "AC-PCPC-1111-2222-3333-4444-0001";
const { webcrypto } = await import("node:crypto");
const pair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const jwk = await webcrypto.subtle.exportKey("jwk", pair.privateKey);
const pub = await webcrypto.subtle.exportKey("jwk", pair.publicKey);
store.set("aregoland_identity", JSON.stringify({ deviceId: PC, displayName: "Aras", publicKeyJwk: pub, privateKeyJwk: jwk, keyType: "jwk", keyMaterial: "software", createdAt: "" }));
const house = (id, extra = {}) => ({ id, name: id, founderId: PHONE, members: [{ deviceId: PHONE, role: "founder", displayName: "A" }], channels: [], rooms: [], ...extra });
store.set("aregoland_spaces", JSON.stringify([house("test-house", { alId: "AL-H-1" }), house("acting-house"), house("other-house"), house("closed-house"), house("fine-house")]));

const failures = await import("../src/app/lib/space-anchor-failure.ts");
const deaths = await import("../src/app/lib/space-death.ts");
const recheck = await import("../src/app/lib/space-anchor-recheck.ts");
for (const id of ["test-house", "acting-house", "other-house", "closed-house"]) failures.noteSpaceAnchorFailure(id, id, "fremd", 200);
deaths.recordSpaceDeath({ v: 1, space_id: "closed-house", founder_id: PHONE, died_at: 1, founder_identity_public_key_jwk: { kty: "EC" }, founder_account_key_jwk: { kty: "EC" }, founder_account_key_cert: "c", account_signature: "s" });

const calls = [];
recheck.anchorRecheckHooks.isFounderDevice = (space) => space.id !== "other-house";
recheck.anchorRecheckHooks.actsForFounder = (space) => space.id === "acting-house";
recheck.anchorRecheckHooks.anchor = async (spaceId, gruenderId, auth, name, opts) => {
  calls.push({ spaceId, gruenderId, opts, signs: !!auth?.signingKey });
  failures.clearSpaceAnchorFailure(spaceId); // what a good answer does inside initSpaceSubscription
  return { ok: true };
};

const asked = await recheck.recheckSiblingAnchorFailures();
const ids = calls.map((c) => c.spaceId);
ok(asked === 1 && ids.length === 1 && ids[0] === "test-house", `only the stale note of a non-acting founder device is asked (${ids.join(",") || "none"})`);
ok(calls[0]?.gruenderId === PC && calls[0]?.signs, "asked as this device, signed");
ok(calls[0]?.opts?.founderOf === PHONE, "asked as the founder's device (founderOf = the founder)");
ok(calls[0]?.opts?.anchoredBefore === true, "a house with its AL-H id asks as a renewal");
ok(!failures.loadSpaceAnchorFailure("test-house"), "a good answer clears the note");
ok(!!failures.loadSpaceAnchorFailure("acting-house") && !!failures.loadSpaceAnchorFailure("other-house"),
  "the acting device's and a non-founder's notes are left alone");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
