// 2944c #20 — a guardian takes back a calendar subscription he approved for a
// child under 12.
//
// Real modules, real ECDSA-P-256, one process, the device swapped by storage:
//   A  guardian: the child device's REPORT is the list (guardian-child-calendar-subs.ts);
//      revoke → a signed `child_calendar_sub_revoked` held under `calendar:<space>`,
//      REPLACING a not-yet-delivered approval; the self-check keeps it (own signature valid)
//   B  old peer gets nothing: a child device that never reported (older app) is no
//      target — no held delivery for it, ever
//   C  child: valid revoke → token DELETE at the server (feed refused from then on),
//      subscription + events gone, signed ack goes back
//   D  child: an older approval of the same house after the revoke → replay, refused
//   E  child: foreign signature / not my guardian / changed house → nothing removed
//   F  child from 12 → nothing removed, but acknowledged (no endless delivery)
//   G  guardian: after the ack the row is gone at once (no flash until the next report);
//      a replayed older report does not bring it back; a newer one without it clears it
//
// Lauf:  npx tsx tests/calendar-sub-revoke.smoke.mjs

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
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}

// Every relay socket: opens at once and records what it sends.
const relayed = [];
class FakeWs {
  static OPEN = 1; static CONNECTING = 0;
  constructor() { this.readyState = 1; setTimeout(() => this.onopen?.(), 0); }
  send(s) { const m = JSON.parse(s); if (m.type !== "join") relayed.push(m); }
  close() { this.readyState = 3; }
}
globalThis.WebSocket = FakeWs;

const fetched = [];
globalThis.fetch = async (url, init) => {
  fetched.push({ url: String(url), method: init?.method ?? "GET" });
  return { ok: true, status: 200, json: async () => ({ ok: true }) };
};

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log("OK", msg); } else { fail++; console.error("FAIL:", msg); } };
const settle = () => new Promise((r) => setTimeout(r, 30));

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } = await import("../src/app/auth/crypto.ts");
const { saveFsk } = await import("../src/app/auth/fsk.ts");
const { loadIdentity } = await import("../src/app/auth/identity.ts");
const cal = await import("../src/app/lib/calendar-subscriptions.ts");
const reported = await import("../src/app/lib/guardian-child-calendar-subs.ts");
const outbox = await import("../src/app/lib/guardian-delivery-outbox.ts");
const { calendarRevokeSignedData } = await import("../src/app/lib/guardian-grant-signing.ts");
const { admitGuardianGrant, calendarGrantSubject } = await import("../src/app/lib/guardian-grant-ledger.ts");
const { admitInboxMessage } = await import("../src/app/lib/inbox-sender-proof.ts");
const { createChildActionHandlers } = await import("../src/app/hooks/use-child-actions.ts");

async function device(name) {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const deviceId = await deriveDeviceIdFromJwk(publicKeyJwk);
  return { deviceId, publicKeyJwk, privateKeyJwk, displayName: name, keyType: "jwk" };
}
const MIA = await device("Mia");
const MIA_OLD = await device("Mia altes Tablet");
const PAPA = await device("Papa");
const FREMD = await device("Fremd");
const SPACE = "space-turnverein";

function asGuardian() {
  store.clear();
  store.set("aregoland_identity", JSON.stringify({ ...PAPA }));
  store.set("aregoland_linked_children", JSON.stringify([{ childId: MIA.deviceId, displayName: "Mia", fskLevel: 6 }]));
  saveFsk({ level: 18, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "eudi" });
}

function asChild({ level = 6 } = {}) {
  store.clear();
  store.set("aregoland_identity", JSON.stringify({ ...MIA, is_child: true, guardians: [PAPA.deviceId], guardian_confirmed: true }));
  saveFsk({ level, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "parent" });
  store.set("aregoland_contacts", JSON.stringify([{ deviceId: PAPA.deviceId, displayName: "Papa", publicKeyJwk: PAPA.publicKeyJwk }]));
  store.set("aregoland_calendar_subscriptions", JSON.stringify([{
    spaceId: SPACE, spaceName: "Turnverein", spaceColor: "purple", subToken: "abcd1234",
    subscribedAt: "2026-10-01T10:00:00.000Z", lastSyncedAt: null, visible: true, guardianApproved: true, fskLevel: level,
  }]));
  store.set("aregoland_calendar_subscribed_events", JSON.stringify({ [SPACE]: [{ post_id: "p1", title: "Training" }] }));
}

const handlersFor = () => createChildActionHandlers({
  identity: loadIdentity(), manager: null,
  updateContactStatus: () => {}, setContactsVersion: () => {}, setChatListVersion: () => {},
});

// ── A ───────────────────────────────────────────────────────────────────────
asGuardian();
ok(admitInboxMessage("child_calendar_sub_revoked").pass === true, "A the new kind has its inbox entry (branch-verifies)");
const reportAt = new Date(Date.now() - 60_000).toISOString();
reported.adoptReportedCalendarSubs(MIA.deviceId, { at: reportAt, subs: [{ spaceId: SPACE, spaceName: "Turnverein", at: "2026-10-01T10:00:00.000Z" }] });
let rows = cal.guardianCalendarSubRows([MIA.deviceId, MIA_OLD.deviceId]);
ok(rows.length === 1 && rows[0].spaceName === "Turnverein" && !rows[0].revokeHeld, "A the reported subscription is a row");
ok(rows[0].deviceIds.length === 1 && rows[0].deviceIds[0] === MIA.deviceId, "B only the reporting device is a target");
// a still-held approval of the same house
outbox.enqueueGuardianDelivery(MIA.deviceId, outbox.calendarDeliveryKey(SPACE), { type: "child_calendar_sub_approved", parent_id: PAPA.deviceId, space_id: SPACE, timestamp: new Date(Date.now() - 120_000).toISOString(), signature: "x" });
const sent = await cal.revokeCalendarSubscriptionForChild({ identity: PAPA, childDeviceIds: rows[0].deviceIds, spaceId: SPACE, spaceName: "Turnverein" });
ok(sent === true, "A revoke is held");
let held = outbox.loadGuardianDeliveries().filter((i) => i.key === outbox.calendarDeliveryKey(SPACE));
ok(held.length === 1 && held[0].message.type === "child_calendar_sub_revoked", "A the revoke REPLACED the waiting approval");
ok(outbox.loadGuardianDeliveries().every((i) => i.childId !== MIA_OLD.deviceId), "B old device: nothing held for it");
await outbox.flushGuardianDeliveries();
ok(outbox.loadGuardianDeliveries().some((i) => i.message.type === "child_calendar_sub_revoked"), "A self-check keeps the revoke (own signature still verifies)");
rows = cal.guardianCalendarSubRows([MIA.deviceId]);
ok(rows.length === 1 && rows[0].revokeHeld, "A row shows the revoke as on its way");
const revokeMsg = { ...held[0].message, delivery_at: String(held[0].createdAt) };
const revokeHeldStore = new Map(store);

// ── E (before C, the subscription still lies there) ─────────────────────────
asChild();
let h = handlersFor();
const forged = { ...revokeMsg, signature: await signData({ keyType: "jwk", privateKeyJwk: FREMD.privateKeyJwk }, calendarRevokeSignedData(MIA.deviceId, SPACE, revokeMsg.timestamp)) };
await h.handleChildCalendarSubRevoked(forged);
ok(cal.loadSubscriptions().length === 1, "E foreign signature → subscription stays");
await h.handleChildCalendarSubRevoked({ ...revokeMsg, space_id: "space-anderes" });
ok(cal.loadSubscriptions().length === 1, "E signature over another house → nothing removed");
await h.handleChildCalendarSubRevoked({ ...revokeMsg, parent_id: FREMD.deviceId, parent_public_key_jwk: FREMD.publicKeyJwk });
ok(cal.loadSubscriptions().length === 1, "E not my guardian → nothing removed");
ok(!fetched.some((f) => f.method === "DELETE"), "E no token was cancelled");

// ── C ───────────────────────────────────────────────────────────────────────
relayed.length = 0;
await h.handleChildCalendarSubRevoked(revokeMsg);
await settle();
ok(cal.loadSubscriptions().length === 0, "C subscription gone");
ok(!cal.loadSubscribedEvents()[SPACE], "C its events gone");
ok(fetched.some((f) => f.method === "DELETE" && f.url.endsWith(`/spaces/${SPACE}/subscribe/abcd1234`)), "C token cancelled at the server (feed answers 403 from now on)");
const ack = relayed.find((m) => m.type === "guardian_delivery_ack");
ok(!!ack && ack.key === outbox.calendarDeliveryKey(SPACE) && ack.delivery_at === revokeMsg.delivery_at, "C signed ack for exactly this package");

// ── D ───────────────────────────────────────────────────────────────────────
const older = new Date(Date.parse(revokeMsg.timestamp) - 1000).toISOString();
ok(admitGuardianGrant(calendarGrantSubject(SPACE), older) === false, "D an older approval of this house is a replay now");

// ── F ───────────────────────────────────────────────────────────────────────
asChild({ level: 12 });
h = handlersFor();
relayed.length = 0;
await h.handleChildCalendarSubRevoked(revokeMsg);
await settle();
ok(cal.loadSubscriptions().length === 1, "F from 12 the subscription is the child's — stays");
ok(relayed.some((m) => m.type === "guardian_delivery_ack"), "F … but acknowledged, so the guardian stops delivering");

// ── G ───────────────────────────────────────────────────────────────────────
store.clear();
for (const [k, v] of revokeHeldStore) store.set(k, v);
await outbox.handleGuardianDeliveryAck(ack);
ok(!outbox.loadGuardianDeliveries().some((i) => i.message.type === "child_calendar_sub_revoked"), "G the ack clears the held revoke");
ok(cal.guardianCalendarSubRows([MIA.deviceId]).length === 0, "G the row is gone at once (no flash until the next report)");
reported.adoptReportedCalendarSubs(MIA.deviceId, { at: new Date(Date.now() - 3600_000).toISOString(), subs: [{ spaceId: SPACE, spaceName: "Turnverein", at: "x" }] });
ok(cal.guardianCalendarSubRows([MIA.deviceId]).length === 0, "G a replayed older report does not bring it back");
reported.adoptReportedCalendarSubs(MIA.deviceId, { at: new Date(Date.now() + 1000).toISOString(), subs: [] });
ok(reported.reportedCalendarSubs(MIA.deviceId).length === 0 && cal.guardianCalendarSubRows([MIA.deviceId]).length === 0, "G the newer report without it is the state");
outbox.clearGuardianDeliveriesForChild(MIA.deviceId);
ok(store.get("aregoland_guardian_child_calendar_subs") === "{}", "G unlinking forgets the reported subscriptions");

console.log(`\ncalendar-sub-revoke: ${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
