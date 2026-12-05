// 5932 — a fresh member's first absence report was lost.
//
// The founder's device did not list the new member yet (the roster reached it
// a moment later), refused the report as „no member" — and receipted it. The
// sender's queue cleared on the receipt; the board stayed „0 abwesend" while
// the sender was told it went (card 6.11, P16).
//
//   1. A report from a sender not (yet) in the founder's member list answers
//      `not-yet` — no receipt — and stores nothing yet.
//   2. When the Haus record names the member (`saveSpaces` → spaces-changed),
//      the held report runs again: it stands on the founder's board and the
//      founder distributes it.
//   3. A report from a known member is filed at once; a withdrawal takes a
//      report still waiting for its roster with it.
//   4. Booking: an action from a sender not yet a member waits the same way.
//   5. The receiving branches return the handler's verdict, not a blanket FILED.
//
// Runs as:  npx tsx tests/house-member-wait.smoke.mjs

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
// A real event target: the spaces-changed event must reach the waiting messages.
const bus = new EventTarget();
const dispatched = [];
globalThis.addEventListener = (t, f) => bus.addEventListener(t, f);
globalThis.removeEventListener = (t, f) => bus.removeEventListener(t, f);
globalThis.dispatchEvent = (e) => { dispatched.push(e); return bus.dispatchEvent(e); };
globalThis.CustomEvent = class extends Event { constructor(type, init) { super(type); this.detail = init?.detail; } };
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const settle = () => new Promise((r) => setTimeout(r, 50));

await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { deriveDeviceIdFromJwk, exportKeyPairAsJWK } = await import("../src/app/auth/crypto.ts");
const absence = await import("../src/app/lib/absence-sync.ts");
const booking = await import("../src/app/lib/booking-sync.ts");
const store = await import("../src/app/lib/member-absence.ts");
const spaces = await import("../src/app/lib/spaces-domain.ts");
const wait = await import("../src/app/lib/house-member-wait.ts");
const { receiptIsDue } = await import("../src/app/lib/receipt-verdict.ts");

async function makeKeys() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}
// F = the founder (this device), B = the member who just joined, C = a member already listed.
const F = await makeKeys(), B = await makeKeys(), C = await makeKeys();
ls.set("aregoland_identity", JSON.stringify({ deviceId: F.deviceId, displayName: "Aras", publicKeyJwk: F.publicKeyJwk, privateKeyJwk: F.privateKeyJwk, keyType: "jwk", createdAt: "2026-12-05T00:00:00Z" }));
const T0 = "2026-12-05T08:00:00.000Z";
const house = (members) => [{ id: "space-H", name: "Prüfhaus", founderId: F.deviceId, createdAt: T0,
  members: members.map(([d, role]) => ({ deviceId: d, role, name: role, joinedAt: T0 })) }];
ls.set("aregoland_spaces", JSON.stringify(house([[F.deviceId, "founder"], [C.deviceId, "member"]])));

const today = new Date().toISOString().slice(0, 10);
const report = (who, id) => ({ kind: "report", spaceId: "space-H", absence: {
  id, memberId: who, reportedBy: who, spaceId: "space-H", type: "sick", sickConsentAt: T0, startDate: today, reportedAt: T0 } });
const onBoard = (id) => store.loadAbsenceStatuses().some((a) => a.id === id);
const relays = () => dispatched.filter((e) => e.type === "aregoland-send-absence-relay");

// ── 1. ───────────────────────────────────────────────────────────────────────
const v1 = await absence.handleAbsenceRelay(report(B.deviceId, "abs-B1"), F.deviceId);
ok(v1.filed === "not-yet" && !receiptIsDue(v1), "1: a report from a member the roster does not name yet gets no receipt");
ok(!onBoard("abs-B1") && wait.houseMemberWaitCount() === 1, "1: nothing stands yet, the report waits");

// ── 2. ───────────────────────────────────────────────────────────────────────
dispatched.length = 0;
spaces.saveSpaces(JSON.parse(JSON.stringify(house([[F.deviceId, "founder"], [C.deviceId, "member"], [B.deviceId, "member"]]))));
await settle(); await wait.recheckHouseMemberWaits(); await settle();
ok(onBoard("abs-B1"), "2: once the roster names the member, the held report stands on the founder's board");
ok(relays().some((e) => e.detail.targetUserId === B.deviceId && e.detail.message.kind === "sync"), "2: and the founder distributes it");
ok(wait.houseMemberWaitCount() === 0, "2: nothing waits any more");

// ── 3. ───────────────────────────────────────────────────────────────────────
const v3 = await absence.handleAbsenceRelay(report(C.deviceId, "abs-C1"), F.deviceId);
ok(v3.filed === "yes" && onBoard("abs-C1"), "3: a known member's report is filed at once");
const D = await makeKeys();
await absence.handleAbsenceRelay(report(D.deviceId, "abs-D1"), F.deviceId);
const vw = await absence.handleAbsenceRelay({ kind: "withdraw", spaceId: "space-H", absenceId: "abs-D1", reportedBy: D.deviceId }, F.deviceId);
ok(vw.filed === "not-yet", "3: a withdrawal from a member not listed yet waits too");
spaces.saveSpaces(JSON.parse(JSON.stringify(house([[F.deviceId, "founder"], [C.deviceId, "member"], [B.deviceId, "member"], [D.deviceId, "member"]]))));
await settle(); await wait.recheckHouseMemberWaits(); await settle();
ok(!onBoard("abs-D1") && wait.houseMemberWaitCount() === 0, "3: report then withdrawal, replayed in order: nothing stands");
const wrongLine = await absence.handleAbsenceRelay(report(C.deviceId, "abs-C2"), "someone-else");
ok(wrongLine.filed === "never", "3: over another identity's line: receipted, never answered");

// ── 4. ───────────────────────────────────────────────────────────────────────
const E = await makeKeys();
const vb = await booking.handleBookingRelay({ kind: "request_sync", spaceId: "space-H", requesterId: E.deviceId }, F.deviceId);
ok(vb.filed === "not-yet" && wait.houseMemberWaitCount() === 1, "4: a booking pull from a member not listed yet waits, no receipt");
const vbOk = await booking.handleBookingRelay({ kind: "request_sync", spaceId: "space-H", requesterId: C.deviceId }, F.deviceId);
ok(vbOk.filed === "yes", "4: from a listed member it is filed");

// ── 5. ───────────────────────────────────────────────────────────────────────
const { readFileSync } = await import("node:fs");
const handlers = readFileSync("src/app/hooks/use-p2p-handlers.ts", "utf8");
const seg = (start) => handlers.slice(handlers.indexOf(start), handlers.indexOf("});", handlers.indexOf(start)));
for (const [name, fn] of [["manager.onAbsenceRelay(", "handleAbsenceRelay"], ["manager.onBookingRelay(", "handleBookingRelay"]]) {
  const s = seg(name);
  ok(new RegExp(`return ${fn}\\(`).test(s) && !/return FILED;/.test(s.slice(s.indexOf(fn))), `5: ${name.slice(8, -1)} returns the handler's verdict`);
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
