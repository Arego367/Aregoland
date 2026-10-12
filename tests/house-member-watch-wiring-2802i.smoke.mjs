// 2802i — the two wirings that put a house member who is no contact on the
// presence watch list. W15 in `contact-outbox-answer.smoke.mjs` holds the list
// module itself (`house-member-watch.ts`); this holds the two users that name
// members into it — they are the actual fix for „Der Schlüssel dieses
// Mitglieds ist noch nicht bekannt" and for a held copy that never woke:
//
//   A) cross-owner outbox (src/app/lib/cross-owner-delivery.ts): a copy queued
//      for a member puts that member on the list with its house as the reason,
//      and fires the change event so `update_presence` goes out again; the
//      member stays while the copy waits (no_cloud included) and is gone once
//      the copy is acknowledged. Driven end to end through `sendCrossOwnerCopy`.
//   B) house cloud (src/app/components/SpaceCloudTab.tsx, the 2802i effect),
//      cut out of the file and run against the real list and the real learned
//      key store: every recipient whose key is still missing stands on the list
//      with this house; one whose key is learned does not; no house → nothing
//      named; the effect's cleanup takes them off again.
//   C) „An ein Mitglied senden" asks again (`handleSendToMemberClick` fires the
//      change event) — the member may have opened the house since.
//
// Mutant (tests/mutants/tests/house-member-watch-wiring-2802i.smoke.mjs.patch):
// upsertOutbox no longer fires the change event → A goes red.
//
// Run:  npx tsx tests/house-member-watch-wiring-2802i.smoke.mjs

import { cut, drive, importsFor, spy, ts } from "./harness/source-reader.mjs";

// ── Environment ─────────────────────────────────────────────────────────────
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
const events = [];
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = (e) => { events.push(e.type); return true; };
globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

let failed = 0;
let n = 0;
const ok = (label, cond) => {
  n++;
  if (cond) console.log(`  ok ${n} - ${label}`);
  else { failed++; console.log(`  FAIL ${n} - ${label}`); }
};

const ME = "devHouse";
const SPACE = "space-2802";
const ts0 = "2026-01-01T00:00:00.000Z";

async function keyPair() {
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  return {
    publicKeyJwk: await crypto.subtle.exportKey("jwk", kp.publicKey),
    privateKeyJwk: await crypto.subtle.exportKey("jwk", kp.privateKey),
  };
}
const me = await keyPair();
store.set("aregoland_identity", JSON.stringify({
  deviceId: ME, publicKeyJwk: me.publicKeyJwk, privateKeyJwk: me.privateKeyJwk,
  keyType: "jwk", displayName: "Haus", createdAt: ts0,
}));
store.set("aregoland_spaces", JSON.stringify([
  { id: SPACE, name: "Praxis", founderId: ME, members: [{ deviceId: ME }, { deviceId: "devPatient" }] },
]));

const watch = await import("../src/app/lib/house-member-watch.ts");
const { sendCrossOwnerCopy, applyIncomingCrossOwnerDelivery, listCrossOwnerOutbox } = await import("../src/app/lib/cross-owner-delivery.ts");
const { storeLearnedIdentityKey } = await import("../src/app/lib/learned-identity-keys.ts");
const changed = () => events.filter((t) => t === watch.HOUSE_MEMBER_WATCH_CHANGED).length;

// ── A) cross-owner outbox ───────────────────────────────────────────────────
const patient = await keyPair();
async function waitForOutbox(min = 1, limitMs = 4000) {
  const until = Date.now() + limitMs;
  while (Date.now() < until && listCrossOwnerOutbox().length < min) await new Promise((r) => setTimeout(r, 10));
  return listCrossOwnerOutbox();
}
function send() {
  return sendCrossOwnerCopy({
    recipientDeviceId: "devPatient", recipientName: "Patient",
    recipientPublicKeyJwk: patient.publicKeyJwk,
    spaceId: SPACE, spaceName: "Praxis", sourceSpaceFileId: "hausdatei-1", fileName: "befund.pdf",
    mimeType: "application/pdf", plaintext: new TextEncoder().encode("BEFUND").buffer,
  });
}

store.set("aregoland_cross_owner_outbox", "[]");
ok("A anchor: with no copy waiting the member is not on the list", !watch.houseMemberWatch().devPatient);
{
  const before = changed();
  const run = send();
  const queued = await waitForOutbox();
  ok("A a queued copy puts its recipient on the list with its house as the reason",
    queued.length === 1 && watch.houseMemberWatch().devPatient === SPACE);
  ok(`A … and fires the change event, so update_presence goes out again (${changed() - before}×)`, changed() > before);
  await applyIncomingCrossOwnerDelivery(
    { kind: "cross-owner-delivery", space_id: SPACE, deliveryId: queued[0].deliveryId, op: "reject", reason: "no_cloud" }, "devPatient",
  );
  ok("A (stage) the copy came back no_cloud", (await run) === "no_cloud");
  ok("A a copy still held (no_cloud) keeps its recipient on the list", watch.houseMemberWatch().devPatient === SPACE);
}
{
  store.set("aregoland_cross_owner_outbox", "[]");
  const run = send();
  const queued = await waitForOutbox();
  await applyIncomingCrossOwnerDelivery(
    { kind: "cross-owner-delivery", space_id: SPACE, deliveryId: queued[0].deliveryId, op: "ack" }, "devPatient",
  );
  ok("A (stage) the copy was acknowledged", (await run) === "sent" && listCrossOwnerOutbox().length === 0);
  ok("A counter-check: once delivered, the recipient is off the list again", !watch.houseMemberWatch().devPatient);
}

// ── B) the house cloud effect in SpaceCloudTab ──────────────────────────────
const TAB = "src/app/components/SpaceCloudTab.tsx";
const isHookArg = (hook, marker) => (node) =>
  (ts.isArrowFunction(node) || ts.isFunctionExpression(node))
  && ts.isCallExpression(node.parent) && node.parent.expression.getText() === hook
  && node.parent.arguments[0] === node && node.getText().includes(marker);
const effect = cut(TAB, isHookArg("useEffect", "setHouseMemberWatch"));
ok("B (stage) the house-cloud effect is found in SpaceCloudTab", effect.text !== "");
const real = await importsFor(TAB, ["setHouseMemberWatch", "getLearnedIdentityKey"]);
const known = await keyPair();
storeLearnedIdentityKey("devKnown", known.publicKeyJwk);
const members = [{ deviceId: "devStranger", displayName: "Fremd" }, { deviceId: "devKnown", displayName: "Bekannt" }];
{
  const before = changed();
  const cleanup = drive(effect.text, { ...real, spaceId: SPACE, recipientOptions: members }, { strict: true }).value();
  const list = watch.houseMemberWatch();
  ok("B a member whose key is missing stands on the list with this house", list.devStranger === SPACE);
  ok("B … and the list change fires the event", changed() > before);
  ok("B a member whose key is learned is not named", !list.devKnown);
  ok("B the effect hands back a cleanup", typeof cleanup === "function");
  cleanup?.();
  ok("B counter-check: the cleanup takes the members off again", !watch.houseMemberWatch().devStranger);
}
{
  const cleanup = drive(effect.text, { ...real, spaceId: "", recipientOptions: members }, { strict: true }).value();
  ok("B no house → nobody named", !watch.houseMemberWatch().devStranger);
  cleanup?.();
}

// ── C) „An ein Mitglied senden" asks again ──────────────────────────────────
const click = cut(TAB, isHookArg("useCallback", "setPickRecipientOpen(true)"));
ok("C (stage) the send-to-member handler is found", click.text !== "");
{
  const log = [];
  const scope = {
    currentParentId: "ordner-1", t: (k) => k, setError: () => {}, setPickRecipientOpen: () => {},
    houseMemberWatchChanged: spy("houseMemberWatchChanged", () => {}, log),
  };
  drive(click.text, scope, { strict: true, log }).value();
  ok("C opening the member picker asks the server again",
    log.some((e) => e.name === "houseMemberWatchChanged" && e.call));
}

console.log(failed === 0 ? `\nAll ${n} checks green` : `\n${failed} of ${n} checks red`);
process.exit(failed === 0 ? 0 : 1);
