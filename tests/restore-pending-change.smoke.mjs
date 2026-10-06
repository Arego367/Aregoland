// 2958bz — „Nichts zurückholen" holds also against the sibling's outbox.
//
// THE FINDING (measured in the code). A device that joins an account starts
// with the restore question open (`beginRestoreChoice`). The state request is
// held back and an unasked full state is dropped — but a single change
// (`sync_change`) went straight through. On the first meeting the sibling
// drains its device-sync outbox to the new device (`drainOutboxTo`), and the
// outbox holds every change no other own device has acknowledged: on an
// account that had ONE device until now, that is every contact and every
// mirrored chat message it ever wrote. They arrived while the question was
// still open — no filter yet — so „Nichts zurückholen" came too late, even
// with the sibling closed before the answer.
//
// This run feeds the REAL engine handler (`initSyncEngine`, events through
// `injectEvent` as from a sibling) and checks:
//   1) Question open: a contact, a chat message and a world entry stay away;
//      a basics entry (own profile) still comes.
//   2) After „Nichts zurückholen": the same old changes again stay away; a NEW
//      change (made after the answer) comes.
//   3) After a choice WITH chats: an old chat change comes, an old contact not.
//   4) Counter-check: a normal device (no question) takes every change.
//
// Run: npx tsx tests/restore-pending-change.smoke.mjs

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
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    console.error(`X ${label}\n  erwartet: ${e}\n  bekommen: ${a}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};

const { registerJsonArrayPot, initSyncEngine } = await import("../src/app/lib/sync-engine.ts");
const { getDeviceSync } = await import("../src/app/lib/device-sync.ts");
const { beginRestoreChoice, saveRestoreChoice, completeRestore, getRestorePhase, widenRestoreChoice, heldBackGroupIds, isRestoreFetchPending, loadRestoreChoice } =
  await import("../src/app/lib/restore-choice.ts");

const POTS = { contact: "smoke_contacts", chat_message: "smoke_chat", world_list: "smoke_world", own_profile: "smoke_profile" };
for (const [pot, storageKey] of Object.entries(POTS)) registerJsonArrayPot({ pot, storageKey });
initSyncEngine();

const ids = (pot) => JSON.parse(localStorage.getItem(POTS[pot]) ?? "[]").map((i) => i.id).sort();
const clearPots = () => { for (const k of Object.values(POTS)) localStorage.removeItem(k); };
const settle = () => new Promise((r) => setTimeout(r, 20));
const MIN = 60 * 1000;
const t0 = Date.now() - 10 * MIN; // the sibling's changes from before the join

/** A change as the sibling's outbox drain delivers it. */
const change = (pot, id, atMs) => ({
  type: "sync_change", pot, op: "upsert", id,
  item: { id, updatedAt: new Date(atMs).toISOString() },
  updatedAt: new Date(atMs).toISOString(), at: atMs, origin: "Prüf-B", ts: new Date().toISOString(),
});
const drain = async (atMs, tag = "") => {
  for (const pot of Object.keys(POTS)) getDeviceSync().injectEvent(change(pot, `${pot}${tag}`, atMs), "peer-b");
  await settle();
};

// ── 1) Question open ────────────────────────────────────────────────────────
beginRestoreChoice();
expect("Frage offen", getRestorePhase(), "pending");
await drain(t0);
expect("1) Kontakt bleibt draußen, solange die Frage offen ist", ids("contact"), []);
expect("1) Chat-Spiegel bleibt draußen", ids("chat_message"), []);
expect("1) Welt bleibt draußen", ids("world_list"), []);
expect("1) Grundlagen (eigenes Profil) kommen trotzdem", ids("own_profile"), ["own_profile"]);

// ── 2) „Nichts zurückholen" ─────────────────────────────────────────────────
saveRestoreChoice([], null);
completeRestore();
await drain(t0);
expect('2) nach „Nichts zurückholen": alter Kontakt bleibt draußen', ids("contact"), []);
expect('2) nach „Nichts zurückholen": alter Chat bleibt draußen', ids("chat_message"), []);
await drain(Date.now() + MIN, "-neu");
expect("2) NEUE Änderung nach der Wahl kommt an", ids("chat_message"), ["chat_message-neu"]);
expect("2) NEUER Kontakt nach der Wahl kommt an", ids("contact"), ["contact-neu"]);

// ── 2b) Way back („Holen") after „Nichts zurückholen" (2943cj) ─────────────
expect("2b) vor dem Holen läuft kein Holen", isRestoreFetchPending(), false);
widenRestoreChoice(heldBackGroupIds(), null);
expect("2b) Holen läuft, bis eine Antwort es beendet (Heiltakt fragt nach)", isRestoreFetchPending(), true);
getDeviceSync().injectEvent({
  type: "sync_state", full: true, maxSeq: 3,
  pots: { contact: [{ id: "contact", updatedAt: new Date(t0).toISOString() }] },
  changedAt: { contact: { contact: t0 } },
  answers: loadRestoreChoice().fetchAsk, ts: new Date().toISOString(),
}, "peer-b");
await settle();
expect("2b) die Antwort auf das Holen bringt den alten Kontakt", ids("contact"), ["contact", "contact-neu"]);
expect("2b) und beendet das Holen", isRestoreFetchPending(), false);

// ── 3) Choice with chats ────────────────────────────────────────────────────
clearPots();
beginRestoreChoice();
await drain(t0);
expect("3) offen: Chat wartet auf die Antwort", ids("chat_message"), []);
saveRestoreChoice(["chats"], null);
await drain(t0);
expect("3) Chats gewählt: alter Chat kommt", ids("chat_message"), ["chat_message"]);
expect("3) Menschen abgewählt: alter Kontakt bleibt draußen", ids("contact"), []);

// ── 4) Counter-check: normal device ─────────────────────────────────────────
clearPots();
localStorage.removeItem("aregoland_restore_phase");
localStorage.removeItem("aregoland_restore_choice");
expect("4) kein Neuverbinden", getRestorePhase(), "none");
await drain(t0);
expect("4) normales Gerät nimmt den Kontakt", ids("contact"), ["contact"]);
expect("4) normales Gerät nimmt den Chat", ids("chat_message"), ["chat_message"]);

if (failed) {
  console.error("\nrestore-pending-change: ROT");
  process.exit(1);
}
console.log("\nrestore-pending-change: alles grün");
process.exit(0);
