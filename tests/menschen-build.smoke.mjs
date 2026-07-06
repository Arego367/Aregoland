// Aufgabe 360k — Unit-Tests für buildMenschenEntries() (src/app/lib/menschen.ts).
//
// Hintergrund (Audit 30.05., Befund 4.1/[114]): buildMenschenEntries() führt
// die Menschen-Liste aus mehreren Quellen zusammen (Chats + Anruf-Log +
// Kontakte + Kontakt-Anfragen/-Empfehlungen) und überlagert sie anschließend
// in einer festen Reihenfolge. Diese Aggregations- und Überlagerungs-Logik war
// bis dato ohne Test. Hier abgesichert:
//
//   • Zusammenführung: Chat + Anruf für dieselbe ID ergeben EINEN Eintrag,
//     nicht zwei; Anruf-only und Kontakt-only legen je einen Eintrag an.
//   • Verpasste Anrufe zählen nur, wenn jünger als der Gesehen-Zeitstempel.
//   • Überlagerungs-Reihenfolge: geteiltes Profil schlägt den Schnappschuss;
//     gelöschtes Konto schlägt ALLES (auch das geteilte Profil).
//   • Kontakt-Anfrage markiert vorhandenen Eintrag bzw. legt neuen an.
//   • Blockierte IDs fallen am Ende komplett aus der Liste.
//
// buildMenschenEntries() liest ausschließlich aus localStorage. Der Test setzt
// daher einen localStorage-Ersatz auf und seedet pro Szenario die Roh-Daten,
// genau wie der echte Code sie erwartet. Ein paar Browser-Globals (window,
// location, document, navigator) sind nötig, weil der Import-Baum sie auf
// Modul-Ebene anfasst — sie werden hier nur als leere Hüllen gestellt.
//
// Läuft als:  npx tsx tests/menschen-build.smoke.mjs

// ── localStorage-Ersatz + Browser-Globals (vor dem Import setzen) ────────────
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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { buildMenschenEntries } = await import("../src/app/lib/menschen.ts");

// ── Test-Helfer ──────────────────────────────────────────────────────────────
let failed = 0;
function ok(cond, msg) {
  if (cond) { console.log(`✓ ${msg}`); }
  else { failed++; console.error(`✗ ${msg}`); }
}
function eq(a, b, msg) {
  ok(JSON.stringify(a) === JSON.stringify(b), `${msg}  (erwartet ${JSON.stringify(b)}, war ${JSON.stringify(a)})`);
}

/** localStorage leeren und die übergebenen Schlüssel als JSON seeden. */
function seed(data) {
  store.clear();
  for (const [k, v] of Object.entries(data)) {
    localStorage.setItem(k, JSON.stringify(v));
  }
}
const byId = (entries, id) => entries.find((e) => e.id === id);

// Storage-Schlüssel (Spiegel der jeweiligen lib-Module).
const K = {
  chats: "aregoland_chats",
  callLog: "aregoland_call_log",
  callsSeen: "aregoland_calls_seen",
  contacts: "aregoland_contacts",
  blocked: "aregoland_blocked",
  shared: "aregoland_shared_contact_profiles",
  deleted: "aregoland_deleted_account_contacts",
  requests: "aregoland_contact_requests",
  shares: "aregoland_contact_shares",
  categories: "aregoland_contact_categories",
  identity: "aregoland_identity",
  accountDevices: "aregoland_account_devices",
};

// ── 1. Zusammenführung: Chat + Anruf für dieselbe ID = EIN Eintrag ───────────
console.log("\n── Zusammenführung Chat + Anruf ──");
{
  seed({
    [K.chats]: [
      { id: "alice", name: "Alice", avatarUrl: "", isGroup: false, lastMessage: "hi", time: "10:00", sortKey: 1000, unreadCount: 2, roomId: "" },
    ],
    [K.callLog]: [
      { id: "c1", contactId: "alice", contactName: "Alice", contactAvatar: "", callType: "audio", direction: "missed", timestamp: 2000, durationSeconds: null },
    ],
  });
  const entries = buildMenschenEntries();
  eq(entries.length, 1, "Chat + Anruf für dieselbe ID ergeben genau einen Eintrag");
  const a = byId(entries, "alice");
  ok(!!a, "Eintrag 'alice' existiert");
  eq(a.unreadCount, 2, "unreadCount kommt aus dem Chat");
  eq(a.missedCallCount, 1, "verpasster Anruf (ungesehen) wird gezählt");
  eq(a.lastCallAt, 2000, "lastCallAt ist der Anruf-Zeitstempel");
  eq(a.lastActivity?.type, "call", "jüngere Aktivität (Anruf 2000 > Nachricht 1000) gewinnt");
}

// ── 2. Anruf-only und Kontakt-only legen je einen Eintrag an ─────────────────
console.log("\n── Anruf-only + Kontakt-only ──");
{
  seed({
    [K.callLog]: [
      { id: "c2", contactId: "bob", contactName: "Bob", contactAvatar: "", callType: "audio", direction: "outgoing", timestamp: 5000, durationSeconds: 42 },
    ],
    [K.contacts]: [{ deviceId: "carol", displayName: "Carol" }],
  });
  const entries = buildMenschenEntries();
  const bob = byId(entries, "bob");
  const carol = byId(entries, "carol");
  ok(!!bob && bob.kind === "person" && bob.name === "Bob", "Anruf-only legt Person 'Bob' an");
  eq(bob.missedCallCount, 0, "ausgehender Anruf zählt nicht als verpasst");
  ok(!!carol && carol.name === "Carol", "Kontakt-only legt Person 'Carol' an");
  eq(carol.categories, ["friends"], "bekannter Kontakt bekommt Default-Kategorie 'friends'");
  eq(bob.categories, [], "Nicht-Kontakt (nur Anruf) bekommt keine Kategorie");
}

// ── 3. Verpasster Anruf wird nicht gezählt, wenn bereits gesehen ─────────────
console.log("\n── Verpasste Anrufe vs. Gesehen-Zeitstempel ──");
{
  seed({
    [K.callLog]: [
      { id: "c3", contactId: "dan", contactName: "Dan", contactAvatar: "", callType: "audio", direction: "missed", timestamp: 3000, durationSeconds: null },
    ],
    [K.callsSeen]: { dan: 4000 },
  });
  const dan = byId(buildMenschenEntries(), "dan");
  eq(dan.missedCallCount, 0, "verpasster Anruf älter als Gesehen-Zeitstempel zählt nicht");
}

// ── 4. Überlagerung: geteiltes Profil schlägt den Schnappschuss ──────────────
console.log("\n── Überlagerung: geteiltes Profil ──");
{
  seed({
    [K.chats]: [
      { id: "eve", name: "Alter Name", avatarUrl: "alt.png", isGroup: false, lastMessage: "x", time: "09:00", sortKey: 1000, unreadCount: 0, roomId: "" },
    ],
    [K.shared]: { eve: { displayName: "Frischer Name", avatarBase64: "frisch", updatedAt: "2026-01-01T00:00:00.000Z" } },
  });
  const eve = byId(buildMenschenEntries(), "eve");
  eq(eve.name, "Frischer Name", "geteilter Anzeigename überlagert den Chat-Schnappschuss");
  eq(eve.avatar, "frisch", "geteiltes Avatar überlagert das Chat-Avatar");
}

// ── 4b. 711 (Forgejo #59): geteilter Name ist selbst die rohe Geräte-ID ───────
console.log("\n── Überlagerung: geteilter Name = Geräte-ID (711) ──");
{
  const rawId = "aabbccddeeff001122334455"; // 24 Hex → isDeviceId === true
  // Kontakt hat einen Spitznamen gesetzt → der Spitzname gewinnt, nie die ID.
  seed({
    [K.chats]: [
      { id: "ivan", name: "Alter Name", avatarUrl: "", isGroup: false, lastMessage: "x", time: "09:00", sortKey: 1000, unreadCount: 0, roomId: "" },
    ],
    [K.shared]: { ivan: { displayName: rawId, nickname: "Iggy", updatedAt: "2026-01-01T00:00:00.000Z" } },
  });
  const ivan = byId(buildMenschenEntries(), "ivan");
  eq(ivan.name, "Iggy", "geteilter displayName = Geräte-ID wird durch den Spitznamen ersetzt");

  // Kein Spitzname, aber AL-ID am Kontakt → AL-ID statt der rohen Geräte-ID.
  seed({
    [K.chats]: [
      { id: "jane", name: "", avatarUrl: "", isGroup: false, lastMessage: "x", time: "09:00", sortKey: 1000, unreadCount: 0, roomId: "" },
    ],
    [K.contacts]: [{ deviceId: "jane", displayName: rawId, alId: "AL-JANE" }],
    [K.shared]: { jane: { displayName: rawId, updatedAt: "2026-01-01T00:00:00.000Z" } },
  });
  const jane = byId(buildMenschenEntries(), "jane");
  eq(jane.name, "AL-JANE", "ohne Spitzname fällt die Anzeige auf die AL-ID, nie auf die Geräte-ID");
}

// ── 5. Überlagerung: gelöschtes Konto schlägt ALLES (auch geteiltes Profil) ──
console.log("\n── Überlagerung: gelöschtes Konto schlägt alles ──");
{
  seed({
    [K.chats]: [
      { id: "frank", name: "Frank", avatarUrl: "frank.png", isGroup: false, lastMessage: "x", time: "09:00", sortKey: 1000, unreadCount: 0, roomId: "" },
    ],
    [K.shared]: { frank: { displayName: "Frischer Frank", avatarBase64: "img", updatedAt: "2026-01-01T00:00:00.000Z" } },
    [K.deleted]: ["frank"],
  });
  const frank = byId(buildMenschenEntries(), "frank");
  eq(frank.name, "Gelöschtes Konto", "gelöschtes Konto überschreibt auch den frischen geteilten Namen");
  eq(frank.avatar, "", "gelöschtes Konto entfernt das Avatar");
}

// ── 6. Kontakt-Anfrage: vorhandenen Eintrag markieren / neuen anlegen ────────
console.log("\n── Kontakt-Anfragen ──");
{
  seed({
    [K.chats]: [
      { id: "gina", name: "Gina", avatarUrl: "", isGroup: false, lastMessage: "hi", time: "08:00", sortKey: 1000, unreadCount: 0, roomId: "" },
    ],
    [K.requests]: [
      { deviceId: "gina", displayName: "Gina", receivedAt: 9000 },
      { deviceId: "hans", displayName: "Hans", receivedAt: 9500 },
    ],
  });
  const entries = buildMenschenEntries();
  const gina = byId(entries, "gina");
  const hans = byId(entries, "hans");
  eq(gina.contactRequest, true, "vorhandener Eintrag wird als Kontakt-Anfrage markiert");
  eq(gina.name, "Gina", "vorhandener Eintrag behält seinen Namen");
  ok(!!hans && hans.contactRequest === true && hans.name === "Hans", "neue Kontakt-Anfrage legt eigenen Eintrag an");
}

// ── 7. Blockierte IDs fallen komplett aus der Liste ──────────────────────────
console.log("\n── Blockierte filtern ──");
{
  seed({
    [K.chats]: [
      { id: "ivan", name: "Ivan", avatarUrl: "", isGroup: false, lastMessage: "x", time: "07:00", sortKey: 1000, unreadCount: 0, roomId: "" },
      { id: "jane", name: "Jane", avatarUrl: "", isGroup: false, lastMessage: "y", time: "07:01", sortKey: 1001, unreadCount: 0, roomId: "" },
    ],
    [K.blocked]: ["ivan"],
  });
  const entries = buildMenschenEntries();
  ok(!byId(entries, "ivan"), "blockierte ID ist nicht in der Liste");
  ok(!!byId(entries, "jane"), "nicht-blockierte ID bleibt in der Liste");
}

// ── 8. Eigenes Konto (Bug 539): nie als Kontakt in der eigenen Liste ─────────
console.log("\n── Eigenes Konto ausblenden ──");
{
  seed({
    [K.chats]: [
      { id: "self-dev", name: "Aras Wilkat", avatarUrl: "", isGroup: false, lastMessage: "x", time: "07:00", sortKey: 1000, unreadCount: 0, roomId: "" },
      { id: "sib-dev", name: "Aras Wilkat", avatarUrl: "", isGroup: false, lastMessage: "y", time: "07:01", sortKey: 1001, unreadCount: 0, roomId: "" },
      { id: "kim", name: "Kim", avatarUrl: "", isGroup: false, lastMessage: "z", time: "07:02", sortKey: 1002, unreadCount: 0, roomId: "" },
    ],
    [K.identity]: { deviceId: "self-dev" },
    [K.accountDevices]: { "sib-dev": { deviceId: "sib-dev", publicKeyJwk: {}, isMain: false, updatedAt: "2026-01-01T00:00:00.000Z" } },
  });
  const entries = buildMenschenEntries();
  ok(!byId(entries, "self-dev"), "eigenes Gerät (Identität) ist nicht in der Liste");
  ok(!byId(entries, "sib-dev"), "eigenes Schwestergerät (Konto-Roster) ist nicht in der Liste");
  ok(!!byId(entries, "kim"), "fremder Kontakt bleibt in der Liste");
}

// ── 9. Geleaktes Steuerpaket (Bug 539): roher device_roster nie als Vorschau ──
console.log("\n── Steuerpaket-Vorschau neutralisieren ──");
{
  const rosterJson = JSON.stringify({ _t: "device_roster", senderDeviceId: "leo", devices: [], updatedAt: "2026-01-01T00:00:00.000Z", signature: "" });
  seed({
    [K.chats]: [
      { id: "leo", name: "Leo", avatarUrl: "", isGroup: false, lastMessage: rosterJson, time: "06:00", sortKey: 1000, unreadCount: 0, roomId: "" },
      { id: "mona", name: "Mona", avatarUrl: "", isGroup: false, lastMessage: "hallo", time: "06:01", sortKey: 1001, unreadCount: 0, roomId: "" },
    ],
  });
  const entries = buildMenschenEntries();
  const leo = byId(entries, "leo");
  const mona = byId(entries, "mona");
  ok(!!leo, "Kontakt mit geleaktem Steuerpaket bleibt in der Liste");
  eq(leo.lastActivity?.preview, undefined, "rohes device_roster-JSON wird nicht als Vorschau gezeigt");
  eq(mona.lastActivity?.preview, "hallo", "echte Nachricht bleibt als Vorschau erhalten");
}

// ── Ergebnis ─────────────────────────────────────────────────────────────────
console.log(`\n${failed === 0 ? "✓ alle Checks bestanden" : `✗ ${failed} Check(s) fehlgeschlagen`}`);
process.exit(failed === 0 ? 0 : 1);
