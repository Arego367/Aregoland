// 2158 — A child's own report to its guardians either waits, or the child
// learns that it did not.
//
// THE FINDING (noticed at 1885): the guardian relay queue is ONE key holding
// ONE array. With the key store full, the shelf catches the queue — up to its
// ceiling per key (`LOCAL_SHELF_MAX_CHARS`). Past it `placeLocal` answers
// `nowhere`, and the child's next own report is really gone. Seven of the nine
// senders in `parent-inbox.ts` threw the answer away, so the screens said
// „your guardians were asked" / „request is out" either way (**P16**), and the
// child waited for an answer to a question nobody got.
//
// IT STARTS IN THE BROKEN STATE (trap 10): the key store is full and the queue
// already stands past the shelf's ceiling, BEFORE the first report is sent.
// Whoever waits for a healthy store first has written the bug out of the test.
//
// What each block holds down:
//   1. past the ceiling every one of the six senders answers `nowhere`, the
//      screens get a reason, the new report is really not there, and nothing
//      that already waited was dropped or cut to make room
//   2. the counter-check at the SAME full store: a small queue answers
//      `shelved`, which WAITS — no reason, the report is in the queue. Without
//      it block 1 could be green for a sender that refuses everything.
//      The two group callers stay strict (`shelved` → false, 2025)
//   3. a BLOCKED browser gets a reason that does not send the child to clear
//      away space — clearing away helps nothing there (**P14**)
//   4. an envelope the report does not fit into: `refused`, and the reason
//      says it is not the child's to resolve
//   5. FSK 16+: nothing is meant to go — `silent`, no reason, nobody told
//   6. the card on the child's side of the family tab stands exactly while the
//      queue is refused, and goes once a write of it goes through again
//   7. the sentences the child reads, from the language file
//
// MEASURED (2158), healthy 83 ok (73 since 2990, the level request gone). Mutants, one at a time, rest healthy,
// each red at its own halt:
//   M1 the root reports `nowhere` as `stored`         → 1 (nowhere, waits, reason) + 3
//   M2 no reason for `nowhere`                         → 1 (the four requests) + 3
//   M3 `shelved` counted as lost                        → 2 (all seven „counts as waiting")
//   M4 full/blocked reasons swapped                     → 1 (reason full) + 3 (reason blocked)
//   M5 the card watches another key                     → 1 (card, all seven) + 3 (card blocked)
//   M6 the group invitation loosened to „waits"        → 2 (the strict group answer), alone
//   M8 FSK 16 reported as a failure                     → 5, alone
//   M9 the envelope refusal reported as storage         → 4 (reason), alone
// The screen half stood in `fsk-guardian-ask.spec.ts` until 2990 (the level
// request is gone; that spec checks the child's own unlock now).
//
// Runs as:  npx tsx tests/guardian-ask-overflow.smoke.mjs

import { readFileSync } from "node:fs";

// ── localStorage with a REAL quota (as in guardian-relay-outbox.smoke.mjs) ───
const store = new Map();
let quota = Infinity;
let blocked = false;
const belegung = () => [...store].reduce((n, [k, v]) => n + k.length + v.length, 0);
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    v = String(v);
    if (blocked) { const e = new Error("SecurityError"); e.name = "SecurityError"; throw e; }
    const alt = store.has(k) ? k.length + store.get(k).length : 0;
    if (belegung() - alt + k.length + v.length > quota) {
      const e = new Error("QuotaExceededError"); e.name = "QuotaExceededError"; throw e;
    }
    store.set(k, v);
  },
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.WebSocket = { OPEN: 1 };
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}
if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log(`✓ ${msg}`); } else { fail++; console.error(`✗ ${msg}`); } };
const buehne = (cond, msg) => { if (!cond) { console.error("STAGE DOES NOT STAND:", msg); process.exit(1); } };

const { LOCAL_SHELF_MAX_CHARS, localWriteFailure, dropLocal } = await import("../src/app/lib/local-store.ts");
const { loadGuardianRelays, resetGuardianRelayOnlineState } = await import("../src/app/lib/guardian-relay-outbox.ts");
const inbox = await import("../src/app/lib/parent-inbox.ts");
const { CHILD_REPORT_STORAGE_KEYS } = await import("../src/app/lib/storage-watch-keys.ts");
const { saveFsk } = await import("../src/app/auth/fsk.ts");

const RELAY = "aregoland_pending_guardian_relays";
const GUARDIAN = "aabbccddeeff001122334455";
const CHILD = "0011223344556677889900aa";

/** Mia, 6, one confirmed guardian. The line is closed: nothing leaves, it waits. */
function alsKind(level = 6) {
  quota = Infinity;
  blocked = false;
  store.clear();
  dropLocal(RELAY); // also clears a shelf entry and a stale refusal mark of the key
  store.set("aregoland_identity", JSON.stringify({
    deviceId: CHILD, publicKeyJwk: { kty: "EC" }, is_child: true, guardians: [GUARDIAN], guardian_confirmed: true,
  }));
  saveFsk({ level, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "parent" });
  globalThis.window.__aregolandWs = { readyState: 3, send() {} };
  resetGuardianRelayOnlineState();
}

/**
 * The state the finding names: the queue holds the child's OWN earlier reports
 * (calendar requests the guardians have not collected), and together they stand
 * past the shelf's ceiling. Written straight into the store — that is how it
 * lies after a restart — and then the store is closed for anything more.
 */
function queueUeberDemDeckel() {
  const eintraege = [];
  for (let i = 0; JSON.stringify(eintraege).length <= LOCAL_SHELF_MAX_CHARS + 4000; i++) {
    eintraege.push({
      key: `calendar_subscription_request:haus-${i}`,
      payload: { t: "calendar_subscription_request", space_id: `haus-${i}`, space_name: "x".repeat(2900) },
      createdAt: 1, relayId: `r${i}`, deliveredTo: [],
    });
  }
  store.set(RELAY, JSON.stringify(eintraege));
  quota = belegung();
  return eintraege;
}

const liegt = (pred) => loadGuardianRelays().some((i) => pred(i.payload));

// The six senders, each with a report of its own kind (the level request was
// the seventh until 2990 — it is gone). `frage` = a request
// the child waits on (the screen shows its reason); the rest are notices.
const SENDER = [
  { name: "requestSpaceJoinApproval", frage: true,
    send: () => inbox.requestSpaceJoinApproval({ spaceId: "neu-haus", spaceName: "Neu", gruenderId: GUARDIAN, sealed: "s" }),
    da: (p) => p.t === "space_join_request" && p.space_id === "neu-haus" },
  { name: "requestContactApproval", frage: true,
    send: () => inbox.requestContactApproval({ fromDeviceId: "0f0f0f0f0f0f0f0f0f0f0f0f", fromDisplayName: "Lea" }),
    da: (p) => p.t === "contact_scan_request" },
  { name: "requestCalendarSubscriptionApproval", frage: true,
    send: () => inbox.requestCalendarSubscriptionApproval({ spaceId: "neu-kal", spaceName: "Kal" }),
    da: (p) => p.t === "calendar_subscription_request" && p.space_id === "neu-kal" },
  { name: "notifyGuardiansIfChildCloudService", frage: false,
    send: () => inbox.notifyGuardiansIfChildCloudService("webdav", "Meine Cloud"),
    da: (p) => p.t === "child_cloud_service_added" },
];

// ── 1) Full store, queue past the ceiling — the state of the finding ────────
for (const s of SENDER) {
  alsKind();
  const vorher = queueUeberDemDeckel();
  buehne(loadGuardianRelays().length === vorher.length, `${s.name}: the queue stands as written`);
  const antwort = s.send();
  const nachher = loadGuardianRelays();
  ok(antwort === "nowhere", `1 ${s.name}: past the ceiling the answer is \`nowhere\` (got ${antwort})`);
  ok(!inbox.guardianRelayWaits(antwort), `1 ${s.name}: …and it does not count as waiting`);
  if (s.frage) {
    ok(inbox.guardianAskReasonKey(antwort) === "childLock.askNotStoredFull",
       `1 ${s.name}: the screen gets the reason for a full device`);
  }
  ok(!nachher.some((i) => s.da(i.payload)), `1 ${s.name}: the new report is really not in the queue (not just counted)`);
  ok(nachher.length === vorher.length && nachher.every((i, n) => i.relayId === vorher[n].relayId && i.payload.space_name === vorher[n].payload.space_name),
     `1 ${s.name}: nothing that already waited was dropped or cut to make room`);
  ok(localWriteFailure(...CHILD_REPORT_STORAGE_KEYS) === "full",
     `1 ${s.name}: the card on the child's family tab stands (its keys are refused)`);
}

// ── 2) Counter-check at the SAME full store: a small queue waits ────────────
for (const s of SENDER) {
  alsKind();
  quota = belegung() + 50; // full — the queue does not fit into the key store
  const antwort = s.send();
  ok(antwort === "shelved", `2 ${s.name}: same full store, small queue → \`shelved\` (got ${antwort})`);
  ok(inbox.guardianRelayWaits(antwort), `2 ${s.name}: …which counts as waiting`);
  ok(inbox.guardianAskReasonKey(antwort) === null, `2 ${s.name}: …so the screen gets NO reason`);
  ok(liegt(s.da), `2 ${s.name}: …and the report really lies in the queue`);
}
{
  // The two group callers stay strict: they write a DURABLE mark from it (2025).
  alsKind();
  quota = belegung() + 50;
  const gefragt = inbox.requestGroupJoinApproval({
    groupId: "g1", groupName: "G", inviterId: GUARDIAN, inviterName: "Papa", members: [],
  });
  ok(gefragt === false && liegt((p) => p.t === "group_join_request"),
     "2 requestGroupJoinApproval: on the shelf it waits, and the answer stays strict (`guardianAsked` is durable)");
}

// ── 3) A blocked browser: the reason does not ask to clear away space ──────
{
  alsKind();
  queueUeberDemDeckel();
  blocked = true;
  const antwort = inbox.requestCalendarSubscriptionApproval({ spaceId: "blockiert-kal", spaceName: "Kal" });
  ok(antwort === "nowhere", "3 blocked + past the ceiling: `nowhere`");
  ok(inbox.guardianAskReasonKey(antwort) === "childLock.askNotStoredBlocked",
     "3 …and the reason is the one for a blocked browser, not „make room\"");
  ok(localWriteFailure(...CHILD_REPORT_STORAGE_KEYS) === "blocked", "3 …and the card says blocked");
}

// ── 4) An envelope the report does not fit into ─────────────────────────────
{
  alsKind();
  const antwort = inbox.requestContactApproval({
    fromDeviceId: "0f0f0f0f0f0f0f0f0f0f0f0f", fromDisplayName: "Lea", fromPublicKeyJwk: { kty: "EC", x: "y".repeat(6000) },
  });
  ok(antwort === "refused", `4 too big for the envelope: \`refused\` (got ${antwort})`);
  ok(inbox.guardianAskReasonKey(antwort) === "childLock.askRefused", "4 …with the reason that it is not the child's to resolve");
  ok(!liegt((p) => p.t === "contact_scan_request"), "4 …and nothing waits");
}

// ── 5) FSK 12+: nothing is meant to go (since 3023 from 12, before from 16) ──
for (const level of [12, 16]) {
  alsKind(level);
  const antwort = inbox.requestContactApproval({ fromDeviceId: "0e0e0e0e0e0e0e0e0e0e0e0e", fromDisplayName: "X" });
  ok(antwort === "silent", `5 FSK ${level}: \`silent\` (got ${antwort})`);
  ok(inbox.guardianAskReasonKey(antwort) === null, `5 FSK ${level}: …no reason, nobody is told anything`);
  ok(inbox.notifyGuardiansIfChildCloudService("webdav", "Meine Cloud") === "silent", `5 FSK ${level}: …nor about an own cloud`);
  ok(loadGuardianRelays().length === 0, `5 FSK ${level}: …and nothing waits`);
}

// ── 5b) The child's OWN ask for a house above its level still goes (2945ak) ──
{
  alsKind(12);
  const antwort = inbox.requestSpaceJoinApproval({ spaceId: "ueber-haus", spaceName: "Ueber", gruenderId: GUARDIAN, sealed: "s", aboveLevel: true });
  ok(antwort === "stored" || antwort === "shelved", `5b FSK 12, house above the level: it waits (got ${antwort})`);
  ok(liegt((p) => p.t === "space_join_request" && p.space_id === "ueber-haus"), "5b …and it really lies in the queue");
}

// ── 6) The card goes when the queue is taken again ──────────────────────────
{
  alsKind();
  queueUeberDemDeckel();
  inbox.requestCalendarSubscriptionApproval({ spaceId: "wieder-kal", spaceName: "Kal" });
  buehne(localWriteFailure(...CHILD_REPORT_STORAGE_KEYS) === "full", "the card stands before the remedy");
  quota = Infinity; // the guardians collected / space was made
  const antwort = inbox.requestCalendarSubscriptionApproval({ spaceId: "wieder-kal", spaceName: "Kal" });
  ok(antwort === "stored", "6 with room again the same request is `stored`");
  ok(localWriteFailure(...CHILD_REPORT_STORAGE_KEYS) === null, "6 …and the card goes (its keys are taken again)");
}

// ── 7) What the child reads ──────────────────────────────────────────────────
{
  const de = JSON.parse(readFileSync(new URL("../src/i18n/locales/de.json", import.meta.url), "utf8"));
  const full = de.childLock?.askNotStoredFull ?? "";
  const blockedText = de.childLock?.askNotStoredBlocked ?? "";
  const refused = de.childLock?.askRefused ?? "";
  ok(/nicht rausgegangen/.test(full) && /Speicher freigibst/.test(full) && /Verwalter abholen/.test(full) && /noch einmal/.test(full),
     "7 full: not out — both who make room (the child, the guardians) — ask again");
  ok(/nicht rausgegangen/.test(blockedText) && !/freigibst|Platz schaffen|schaffe Platz/.test(blockedText) && /Verwalter abholen/.test(blockedText),
     "7 blocked: not out — and it does NOT send the child to clear away space");
  ok(/nicht rausgegangen/.test(refused) && /nicht an dir/.test(refused), "7 refused: not out — and not the child's to resolve");
  ok(!!de.settings?.childReportStorageFullTitle && !!de.settings?.childReportStorageFullBody, "7 the card's title and body stand");
}

console.log(`\n${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
