// 3372i — the unlock secret (unlock-secret.ts, 1061a; touched by 3301u).
//
// The door every lock asks: with no own secret the legacy eudi_hash still
// opens (nobody is locked out); once a secret lies here ONLY the secret opens
// and the eudi_hash — which the server knows — no longer does. Generating
// writes nothing (a cancelled dialog leaves nothing behind); setting takes only
// a non-empty string, normalises it and announces the change; a full store
// keeps the value in memory for the session. `hasNoUnlockValue` is exactly the
// negation of "verifyUnlockInput can say yes here".
//
// Runs as:  npx tsx tests/unlock-secret-door.smoke.mjs

let failed = 0;
const ok = (cond, label) => { console.log((cond ? "  ok  " : "  XX  ") + label); if (!cond) failed++; };

const store = new Map();
let full = false;
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    if (full) { const e = new Error("quota"); e.name = "QuotaExceededError"; throw e; }
    store.set(k, String(v));
  },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
const events = [];
globalThis.window = { dispatchEvent: (e) => { events.push(e.type); return true; }, addEventListener() {}, removeEventListener() {} };

const u = await import("../src/app/auth/unlock-secret.ts");
const ANCHOR = "eudi-anchor-4711";

// No anchor, no secret: a dead end.
ok(u.hasNoUnlockValue() === true, "nothing stored → no unlock value");
ok(u.verifyUnlockInput("anything") === false, "nothing stored → nothing opens");
store.set("aregoland_eudi_hash", "   ");
ok(u.hasNoUnlockValue() === true && u.verifyUnlockInput("   ") === false, "a blank anchor is no anchor");

// Legacy device: the anchor opens.
store.set("aregoland_eudi_hash", ANCHOR);
ok(u.isUnlockOnLegacyAnchor() === true, "no own secret → on the legacy anchor");
ok(u.hasNoUnlockValue() === false, "an anchor is an unlock value");
ok(u.verifyUnlockInput(` ${ANCHOR} `) === true, "the anchor opens a legacy device");
ok(u.verifyUnlockInput("wrong") === false && u.verifyUnlockInput("") === false, "wrong or empty input does not");

// Generating writes nothing.
const proposal = u.generateUnlockSecret();
ok(/^[A-HJ-NP-Z2-9]{24}$/.test(proposal), "a proposal is 24 readable characters");
ok(u.getUnlockSecret() === null && u.isUnlockOnLegacyAnchor(), "generating alone stores nothing");

// Setting: ignored junk, then the real value.
u.setUnlockSecret(42);
u.setUnlockSecret("  - ");
ok(u.getUnlockSecret() === null && events.length === 0, "a non-string or empty value is ignored");

const pretty = u.formatUnlockSecret(proposal).toLowerCase();
u.setUnlockSecret(pretty);
ok(u.getUnlockSecret() === proposal, "set normalises case and dashes");
ok(events.filter((e) => e === u.UNLOCK_SECRET_EVENT).length === 1, "set announces the change once");
u.setUnlockSecret(proposal);
ok(events.filter((e) => e === u.UNLOCK_SECRET_EVENT).length === 1, "the same value again announces nothing");

// The door closes on the anchor.
ok(u.isUnlockOnLegacyAnchor() === false, "with a secret the device is off the legacy anchor");
ok(u.verifyUnlockInput(ANCHOR) === false, "the server-known anchor no longer opens");
ok(u.verifyUnlockInput(pretty) === true, "the secret opens, typed in any grouping");
ok(u.verifyUnlockInput(proposal.slice(0, 23)) === false, "a near miss does not");
store.delete("aregoland_eudi_hash");
ok(u.hasNoUnlockValue() === false, "a secret alone is an unlock value");

// Full store: the session keeps the value, a later working write drops the copy.
full = true;
const second = u.generateUnlockSecret();
u.setUnlockSecret(second);
ok(u.getUnlockSecret() === second && u.verifyUnlockInput(second), "a full store keeps the new secret for the session");
full = false;
const third = u.generateUnlockSecret();
u.setUnlockSecret(third);
store.clear();
ok(u.getUnlockSecret() === null, "after a working write a cleared store leaves no memory copy behind");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nunlock-secret-door: all checks green");
