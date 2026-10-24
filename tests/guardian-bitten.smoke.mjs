// A child's Bitte to its guardians: its place survives a reload, and its sign
// is folded the way 0.1.74 / 1983 say (cover sheet 2758).
//
// THE ASSURANCES:
//
//  1. **Asking leaves a record at the entry it went out as** — the contact
//     scan — so the place can stand again after a reload (**P16**). (The level
//     Bitte was another until 2990, the calendar Bitte until 3791; an old record
//     of either is not read.)
//  2. **The fold.** Clock while the entry waits with no guardian device having
//     acknowledged it; Haken once one has — and it STAYS a Haken after the queue
//     dropped the entry (every device acknowledged). Reached never turns back.
//  3. **No sign is a state.** An entry gone from the queue without a receipt
//     having reached the record gives no sign at all — never a clock, never an X.
//  4. **A new Bitte starts over**: asking for the same person again replaces
//     the old one, and a late receipt for the replaced entry changes nothing.
//  5. **Withdrawing ends the asking**: the queue drops the entry at its next
//     pass, and the record goes with it. A missing record is NOT withdrawn.
//  6. **Answered goes**: the contact — the thing itself takes the Bitte's
//     place.
//  7. **Not out yet** (3642ap): while no envelope could be built for one guardian
//     device (`unsealedFor` on the queue entry), the sign is `not-out` — the
//     clock under „Bitte noch nicht raus"; it falls back to the clock and to the
//     Haken by itself.
//
// Runs as:  npx tsx tests/guardian-bitten.smoke.mjs
import { webcrypto } from "node:crypto";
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
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}
if (typeof globalThis.Event !== "function") {
  globalThis.Event = class Event { constructor(type) { this.type = type; } };
}

let failed = 0;
const ok = (c, m) => { if (!c) { console.error("FAIL:", m); failed++; } else console.log("ok:", m); };

const KIND = "c1c1c1c1c1c1c1c1c1c1c1c1";
const VERWALTER = "dddddddddddddddddddddddd";
const reset = () => {
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: KIND, keyType: "jwk", guardians: [VERWALTER] }));
  localStorage.setItem("aregoland_fsk", JSON.stringify({ level: 6 }));
};

const relay = await import("../src/app/lib/guardian-relay-outbox.ts");
const bitten = await import("../src/app/lib/guardian-bitten.ts");
const state = await import("../src/app/lib/guardian-bitte-state.ts");

const open = (kind) => state.openGuardianBitten().filter((o) => o.bitte.kind === kind);
/** What a guardian device's receipt does to the queue — without its signature chain. */
const acknowledge = (relayId) => {
  const items = relay.loadGuardianRelays().map((i) => (i.relayId === relayId ? { ...i, deliveredTo: [VERWALTER] } : i));
  localStorage.setItem(relay.GUARDIAN_RELAY_STORE_KEY, JSON.stringify(items));
};
const dropFromQueue = (relayId) => {
  const items = relay.loadGuardianRelays().filter((i) => i.relayId !== relayId);
  localStorage.setItem(relay.GUARDIAN_RELAY_STORE_KEY, JSON.stringify(items));
};

// ── 1/2/3) record and fold ────────────────────────────────────────────────
const LEA = { fromDeviceId: "0f0f0f0f0f0f0f0f0f0f0f0f", fromDisplayName: "Lea" };
{
  reset();
  state.askGuardiansForContact(LEA);
  const [bitte] = open("contact");
  ok(bitte && bitte.bitte.deviceId === LEA.fromDeviceId && bitte.bitte.relayId, "1 the contact Bitte is recorded at its relay entry");
  ok(bitte?.sign === "in-delivery", "2 clock while no guardian device has it");

  acknowledge(bitte.bitte.relayId);
  ok(open("contact")[0]?.sign === "delivered", "2 Haken once one guardian device has it (read off the queue)");

  bitten.noteGuardianBitteReached(bitte.bitte.relayId);
  dropFromQueue(bitte.bitte.relayId);
  ok(open("contact")[0]?.sign === "delivered",
     "2 REACHED NEVER TURNS BACK — the queue dropped the entry, the Haken stays");
}

// ── 7) not out yet (3642ap) ───────────────────────────────────────────────
{
  reset();
  state.askGuardiansForContact(LEA);
  const [bitte] = open("contact");
  const mark = (unsealedFor) => {
    const items = relay.loadGuardianRelays().map((i) => (i.relayId === bitte.bitte.relayId ? { ...i, unsealedFor } : i));
    localStorage.setItem(relay.GUARDIAN_RELAY_STORE_KEY, JSON.stringify(items));
  };
  mark([VERWALTER]);
  ok(open("contact")[0]?.sign === "not-out", "7 a device without an envelope: not out yet");
  mark(undefined);
  ok(open("contact")[0]?.sign === "in-delivery", "7 back to the clock once every device has its envelope");
  mark([VERWALTER]);
  acknowledge(bitte.bitte.relayId);
  ok(open("contact")[0]?.sign === "delivered", "7 a receipt wins over the mark (reached never turns back)");
}

{
  reset();
  state.askGuardiansForContact(LEA);
  const [bitte] = open("contact");
  dropFromQueue(bitte.bitte.relayId);
  const after = open("contact");
  ok(after.length === 1 && after[0].sign === null,
     "3 gone without a receipt — the Bitte stands, without a sign");
}

{
  // 2990: the level Bitte is gone. A record of it written before is not read.
  reset();
  localStorage.setItem("aregoland_child_guardian_bitten",
    JSON.stringify([{ kind: "level", level: 12, relayId: "alt", askedAt: 1 }]));
  ok(bitten.loadGuardianBitten().length === 0, "1 an old level record is not read any more");
}

{
  // 3791: the calendar Bitte is gone. A record of it written before is not read.
  reset();
  localStorage.setItem("aregoland_child_guardian_bitten",
    JSON.stringify([{ kind: "calendar", spaceId: "haus-1", spaceName: "Turnverein", relayId: "alt", askedAt: 1 }]));
  ok(bitten.loadGuardianBitten().length === 0, "1 an old calendar record is not read any more");
}

// ── 4) a new Bitte starts over ────────────────────────────────────────────
{
  reset();
  state.askGuardiansForContact(LEA);
  const first = open("contact")[0].bitte.relayId;
  bitten.noteGuardianBitteReached(first);
  ok(open("contact")[0].sign === "delivered", "4 precondition: the first one has its Haken");
  // Asked again: a new queue entry, so the Bitte starts over at the clock.
  dropFromQueue(first);
  state.askGuardiansForContact(LEA);
  const now = open("contact");
  ok(now.length === 1 && now[0].bitte.relayId !== first, "4 exactly one Bitte for the person stands, the newest");
  ok(now[0].sign === "in-delivery", "4 the new one starts at the clock");
  bitten.noteGuardianBitteReached(first);
  ok(open("contact")[0].sign === "in-delivery", "4 a late receipt for the replaced entry changes nothing");
}

// ── 5) withdrawing ────────────────────────────────────────────────────────
{
  reset();
  state.askGuardiansForContact(LEA);
  state.askGuardiansForContact({ fromDeviceId: "0e0e0e0e0e0e0e0e0e0e0e0e", fromDisplayName: "Ben" });
  const [lea, ben] = open("contact");
  ok(lea?.sign === "in-delivery" && ben?.sign === "in-delivery", "1 two contact Bitten are recorded");

  ok(state.withdrawGuardianBitteAt(lea.bitte) === true, "5 withdrawing one contact Bitte is stored");
  await relay.flushGuardianRelayOutbox();
  ok(!relay.loadGuardianRelays().some((i) => i.payload?.from_device_id === LEA.fromDeviceId),
     "5 THE QUEUE LETS THE WITHDRAWN REQUEST GO");
  ok(!open("contact").some((o) => o.bitte.deviceId === LEA.fromDeviceId), "5 and its row is gone");
  ok(!bitten.loadGuardianBitten().some((b) => b.deviceId === LEA.fromDeviceId), "5 the record went with the entry");
  ok(relay.loadGuardianRelays().some((i) => i.payload?.from_device_id === "0e0e0e0e0e0e0e0e0e0e0e0e"),
     "5 counter-check: the other contact request still waits");

  // A request without any record is kept — „the store did not take it".
  relay.enqueueGuardianRelay({ t: "contact_scan_request", from_device_id: "0d0d0d0d0d0d0d0d0d0d0d0d" });
  await relay.flushGuardianRelayOutbox();
  ok(relay.loadGuardianRelays().some((i) => i.payload?.from_device_id === "0d0d0d0d0d0d0d0d0d0d0d0d"),
     "5 a request WITHOUT a record is kept — in doubt, keep (**P16**)");
}

// ── 6) answered goes ──────────────────────────────────────────────────────
{
  reset();
  state.askGuardiansForContact({ fromDeviceId: "0f0f0f0f0f0f0f0f0f0f0f0f", fromDisplayName: "Lea" });
  localStorage.setItem("aregoland_guardian_approved", JSON.stringify(["0f0f0f0f0f0f0f0f0f0f0f0f"]));
  ok(open("contact").length === 0, "6 an approved contact takes the Bitte's place");
}

// ── 7) what a scanned QR may put into the record (2786e) ───────────────────
// The device id goes into the queue cut to 64 characters, the record keeps the
// whole one, and a withdrawal finds the entry by the record — a longer id would
// miss it. And the AL-ID is shown in the Menschen row: only in AL-ID shape.
{
  reset();
  const long = "a".repeat(65);
  ok(state.askGuardiansForContact({ fromDeviceId: long, fromDisplayName: "Lang" }) === "refused",
     "7 a device id the queue would cut is refused");
  ok(open("contact").length === 0 && !relay.loadGuardianRelays().some((i) => i.payload?.t === "contact_scan_request"),
     "7 … nothing recorded, nothing queued");

  state.askGuardiansForContact({ fromDeviceId: "0f0f0f0f0f0f0f0f0f0f0f0f", fromDisplayName: "Lea", alId: "x".repeat(80) });
  ok(open("contact")[0] && open("contact")[0].bitte.alId === undefined, "7 an over-long AL-ID from the QR is not kept");
  reset();
  state.askGuardiansForContact({ fromDeviceId: "0f0f0f0f0f0f0f0f0f0f0f0f", fromDisplayName: "Lea", alId: "<b>AL</b>" });
  ok(open("contact")[0]?.bitte.alId === undefined, "7 a value that is no AL-ID is not kept");
  reset();
  state.askGuardiansForContact({ fromDeviceId: "0f0f0f0f0f0f0f0f0f0f0f0f", fromDisplayName: "Lea", alId: " AL-LEA-7 " });
  ok(open("contact")[0]?.bitte.alId === "AL-LEA-7", "7 a real AL-ID is kept, trimmed");

  // A record written before this check reads back without the bad value.
  const stored = JSON.parse(localStorage.getItem("aregoland_child_guardian_bitten"));
  stored[0].alId = "y".repeat(80);
  localStorage.setItem("aregoland_child_guardian_bitten", JSON.stringify(stored));
  ok(bitten.loadGuardianBitten()[0]?.alId === undefined, "7 an old record's bad AL-ID is dropped on reading");

  // The withdrawal finds its entry: record id and queue id are the same id.
  reset();
  state.askGuardiansForContact({ fromDeviceId: "e".repeat(64), fromDisplayName: "Grenze" });
  const [edge] = open("contact");
  ok(state.withdrawGuardianBitteAt(edge.bitte) === true, "7 withdrawing a 64-character id is stored");
  await relay.flushGuardianRelayOutbox();
  ok(!relay.loadGuardianRelays().some((i) => i.payload?.t === "contact_scan_request"),
     "7 … and the queue lets exactly that request go");
}

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall passed");
