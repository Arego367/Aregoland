// 2958lw / 2958ly / 2958lx — the contact request card in the guardian's
// „Anfragen für deine Kinder", measured on dev (2958lv, 4:P75):
//   lw  „Annehmen" removed the card at once; the line „Antwort in Zustellung"
//       never stood there, so a yes the child had not taken in was invisible.
//   ly  answered on A2, the same request kept „Annehmen" / „Ablehnen" on A1 —
//       also after a reload, six minutes later.
//   lx  a 429 said „versuche es gleich noch einmal" for five minutes.
//
// Assurances:
//   1) accepting keeps the card, answered, while the yes is held; the receipt
//      sweeps it; a repeat frame while held stays answered.
//   2) the answer travels as a mark: a sister device drops the open card of the
//      same request (same relay_id), keeps a different request of the same
//      sender, and a later copy of the answered frame does not come back.
//   3) a rejection travels too; a card this device answered itself is left.
//   4) an answer for someone else's child is refused by the pot.
//   5) ApprovalRateLimited names whole minutes, at least 1.
//
// Counter-checks (each reverted): put `removePendingChildRequest(id)` back in
// acceptPendingChildRequest → 1 red; drop the relay_id compare in
// dropRequestsAnsweredElsewhere → 2 red (the second request goes too).
//
// Run:  npx tsx tests/guardian-contact-request-answer.smoke.mjs

import { webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { warnPoint } from "./gate-warn-point.mjs";
// source reads report through warnPoint (A28).
if (!globalThis.crypto) globalThis.crypto = webcrypto;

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
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) });

const { sendGuardianDelivery, removeGuardianDelivery, contactDeliveryKey } =
  await import("../src/app/lib/guardian-delivery-outbox.ts");
const inbox = await import("../src/app/lib/parent-inbox.ts");
const { ApprovalRateLimited } = await import("../src/app/lib/contact-grants.ts");

let failed = 0;
function ok(cond, msg) {
  if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg);
}

const KIND = "kind-device-0001";
const B = "bbbb-requester-01";
const F = "ffff-requester-02";
const reset = () => {
  for (const k of ["aregoland_parent_inbox", "aregoland_parent_inbox_answered", "aregoland_parent_inbox_answers", "aregoland_pending_guardian_deliveries"]) localStorage.removeItem(k);
};
const add = (from, relayId) => inbox.addPendingChildRequest({ childId: KIND, fromDeviceId: from, fromDisplayName: "X", kind: "connect", relayId });

// ── 1) accepted: answered card until the receipt ────────────────────────────
{
  reset();
  const req = add(B, "relay-1");
  sendGuardianDelivery(KIND, contactDeliveryKey(B), { type: "child_contact_approved" });
  inbox.acceptPendingChildRequest(req.id);
  const after = inbox.loadPendingChildRequests();
  ok(after.length === 1 && after[0].answeredAt > 0, "accepted: the card stays, answered (no buttons, the delivery line)");
  ok(inbox.dropAnsweredChildRequests([KIND]) === 0 && inbox.loadPendingChildRequests().length === 1, "while the yes is held the sweep leaves it");
  const repeat = add(B, "relay-1b");
  ok(repeat?.id === req.id && inbox.loadPendingChildRequests().length === 1, "a repeat frame while held stays the answered card");
  removeGuardianDelivery(KIND, contactDeliveryKey(B));
  ok(inbox.dropAnsweredChildRequests([KIND]) === 1 && inbox.loadPendingChildRequests().length === 0, "the receipt sweeps it");
}

// ── 2) a sister device's answer drops the open card of the same request ─────
{
  reset();
  add(B, "relay-B");
  add(F, "relay-F");
  const answer = { id: `${KIND}|${B}`, childId: KIND, fromDeviceId: B, relayId: "relay-B", answeredAt: new Date().toISOString() };
  ok(inbox.dropRequestsAnsweredElsewhere(answer) === true, "the answered request's card goes on the sister device");
  const rest = inbox.loadPendingChildRequests();
  ok(rest.length === 1 && rest[0].fromDeviceId === F, "another sender's request stays");
  // the mark lies in the pot store the sync writes into
  localStorage.setItem("aregoland_parent_inbox_answers", JSON.stringify([answer]));
  ok(add(B, "relay-B") === null, "a later copy of the answered frame does not come back");
  add(B, "relay-B2");
  ok(inbox.dropRequestsAnsweredElsewhere(answer) === false && inbox.loadPendingChildRequests().some((r) => r.relayId === "relay-B2"),
    "a NEW request of the same sender (other relay_id) stays");
}

// ── 3) rejection travels; own answered card is left ─────────────────────────
{
  reset();
  const a = add(B, "relay-R");
  inbox.rejectPendingChildRequest(a.id);
  const marks = JSON.parse(localStorage.getItem("aregoland_parent_inbox_answers") ?? "[]");
  ok(marks.some((m) => m.relayId === "relay-R" && m.fromDeviceId === B), "a rejection is noted as an answer for the sister devices");
  reset();
  const own = add(B, "relay-O");
  sendGuardianDelivery(KIND, contactDeliveryKey(B), { type: "x" });
  inbox.acceptPendingChildRequest(own.id);
  const back = { id: `${KIND}|${B}`, childId: KIND, fromDeviceId: B, relayId: "relay-O", answeredAt: new Date().toISOString() };
  ok(inbox.dropRequestsAnsweredElsewhere(back) === false && inbox.loadPendingChildRequests()[0]?.answeredAt > 0,
    "the echo of its own answer leaves this device's answered card with its delivery line");
}

// ── 4) the pot takes answers only for own children ──────────────────────────
{
  // 4456i: the pot is wired in the adapter of the core's part `parentInbox`.
  const src = readFileSync(new URL("../src/app/lib/parent-inbox-requests.ts", import.meta.url), "utf8");
  const start = src.indexOf("export function initChildRequestAnswerSync(");
  warnPoint(start > 0 && /accept:[^]*isMyChild\(a\.childId\)/.test(src.slice(start, start + 1200)), "the pot accepts only this account's own children");
}

// ── 5) the wait is named in whole minutes ───────────────────────────────────
ok(new ApprovalRateLimited(30).minutes === 1, "30 s → 1 Minute");
ok(new ApprovalRateLimited(301).minutes === 6, "301 s → 6 Minuten");
ok(new ApprovalRateLimited(null).minutes === null, "unknown stays unknown (the generic sentence)");

console.log(failed ? `\n${failed} failed` : "\nALL PASS");
process.exit(failed ? 1 : 0);
