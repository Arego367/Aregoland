// 3382cg — the default of the busy switch's release list („Nur als „belegt“
// zeigen" → „Wer darf den Inhalt sehen?"). With the switch on and no own
// selection, NOBODY sees the content; a stored selection stays as it is; the
// invitation still reaches everybody invited (only the content is held back).
//
// Runs as:  npx tsx tests/shield-whitelist-default.smoke.mjs

let failed = 0;
const ok = (cond, label) => { console.log((cond ? "  ok  " : "  XX  ") + label); if (!cond) failed++; };

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis.window ?? { dispatchEvent: () => true, addEventListener() {}, removeEventListener() {} };

const { shieldWhitelist, inviteTargets, shieldWithheldDelivery } = await import("../src/app/lib/calendar-invitations.ts");

const J = JSON.stringify;
const ME = "me-dev";
const invitees = ["bea-dev", "cem-dev"];

ok(J(shieldWhitelist(true, invitees, undefined)) === "[]", "switch on, no own selection → nobody sees the content");
ok(J(shieldWhitelist(true, invitees, ["bea-dev"])) === '["bea-dev"]', "a ticked person is kept");
ok(J(shieldWhitelist(true, invitees, [])) === "[]", "an explicit empty selection stays empty");
ok(shieldWhitelist(false, invitees, ["bea-dev"]) === undefined, "switch off → no list is stored");
ok(shieldWhitelist(true, [], undefined) === undefined, "no invitees → no list");

const ev = {
  shielded: true,
  shieldedRecipients: shieldWhitelist(true, invitees, undefined),
  invitees: invitees.map((deviceId) => ({ deviceId, name: deviceId, status: "pending" })),
};
ok(!shieldWithheldDelivery(ev), "the default is not the old withheld state");
ok(J(inviteTargets(ev, ME)) === J(invitees), "everybody invited still gets the appointment");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nshield-whitelist-default: all checks green");
