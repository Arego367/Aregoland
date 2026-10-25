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
// 3642x: the Kreis tile count is card 11's, in the core's cards module — load it once.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { getTotalUnread, getGroupUnread } = await import("../src/app/lib/chats.ts");
// Seit Card 0.30 wird die Sprache NACHGELADEN, und ohne gemerkte Wahl startet
// die App in der Sprachwahl (Card 0.31) — ganz ohne Sprachdatei. Der Test misst
// deutsche Texte, also fordert er Deutsch auch an; sonst stünden dort die
// Notbehelfe aus den Schlüsselnamen („Deleted account" statt „Gelöschtes Konto").
await (await import("../src/i18n/i18n.ts")).default.changeLanguage("de");
// 732: derselbe Namens-Vorrang muss auch im zentralen Auflöser greifen (er
// bedient Anruf-Banner, Verwalter-Posteingang und die Kontakt-Picker).
const { resolveSenderDisplayName, resolveShareableSenderName } = await import("../src/app/lib/app-helpers.ts");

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
  notes: "aregoland_contact_notes",
  linkedChildren: "aregoland_linked_children",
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

// ── 4c. 732 (Forgejo #70): eigener lokaler Spitzname schlägt alles ───────────
console.log("\n── Überlagerung: eigener lokaler Spitzname (732) ──");
{
  // Aras: „mein Eintrag soll angezeigt werden, nicht was der Kontakt bei sich
  // hat." Der lokale Spitzname steht über dem geteilten Profil UND über dem
  // Verwalter-Namen eines verknüpften Kindes.
  seed({
    [K.chats]: [
      { id: "kim", name: "Schnappschuss", avatarUrl: "", isGroup: false, lastMessage: "x", time: "09:00", sortKey: 1000, unreadCount: 0, roomId: "" },
    ],
    [K.contacts]: [{ deviceId: "kim", displayName: "Kim Kontakt", alId: "AL-KIM" }],
    [K.shared]: { kim: { displayName: "So nennt Kim sich selbst", updatedAt: "2026-01-01T00:00:00.000Z" } },
    [K.notes]: { kim: { nickname: "Kimmy" } },
  });
  const kim = byId(buildMenschenEntries(), "kim");
  eq(kim.name, "Kimmy", "lokaler Spitzname schlägt den vom Kontakt geteilten Namen");

  seed({
    [K.contacts]: [{ deviceId: "lena", displayName: "Lena Kontakt" }],
    [K.linkedChildren]: [{ childId: "lena", displayName: "Lena (vom Verwalter)", alId: "AL-LENA" }],
    [K.notes]: { lena: { nickname: "Lenchen" } },
  });
  const lena = byId(buildMenschenEntries(), "lena");
  eq(lena.name, "Lenchen", "lokaler Spitzname schlägt auch den Verwalter-Namen des verknüpften Kindes");

  // Ein „Spitzname", der selbst eine rohe Geräte-ID ist, wird nie angezeigt.
  const rawId = "aabbccddeeff001122334455"; // 24 Hex → isDeviceId === true
  seed({
    [K.contacts]: [{ deviceId: "milo", displayName: "Milo Kontakt" }],
    [K.notes]: { milo: { nickname: rawId } },
  });
  const milo = byId(buildMenschenEntries(), "milo");
  eq(milo.name, "Milo Kontakt", "Spitzname = rohe Geräte-ID wird ignoriert (439k/711)");

  // Nur eine andere Notiz (kein Spitzname) ändert den Namen nicht.
  seed({
    [K.contacts]: [{ deviceId: "nora", displayName: "Nora Kontakt" }],
    [K.notes]: { nora: { phone: "0123", note: "Turnverein" } },
  });
  const nora = byId(buildMenschenEntries(), "nora");
  eq(nora.name, "Nora Kontakt", "Notiz ohne Spitzname lässt den Namen unberührt");

  // Gelöschtes Konto bleibt stärker als der Spitzname.
  seed({
    [K.contacts]: [{ deviceId: "olaf", displayName: "Olaf Kontakt" }],
    [K.notes]: { olaf: { nickname: "Olli" } },
    [K.deleted]: ["olaf"],
  });
  const olaf = byId(buildMenschenEntries(), "olaf");
  eq(olaf.name, "Gelöschtes Konto", "gelöschtes Konto schlägt auch den lokalen Spitznamen");

  // Zentraler Auflöser (Anruf-Banner, Verwalter-Posteingang, Freigabe-Picker):
  // der Spitzname steht dort als OBERSTE Stufe.
  seed({
    [K.contacts]: [{ deviceId: "pia", displayName: "Pia Kontakt", alId: "AL-PIA" }],
    [K.shared]: { pia: { displayName: "Pia selbst", updatedAt: "2026-01-01T00:00:00.000Z" } },
    [K.notes]: { pia: { nickname: "Pialein" } },
  });
  eq(resolveSenderDisplayName("pia"), "Pialein", "resolveSenderDisplayName: Spitzname vor allen anderen Quellen");
  seed({
    [K.contacts]: [{ deviceId: "pia", displayName: "Pia Kontakt", alId: "AL-PIA" }],
    [K.shared]: { pia: { displayName: "Pia selbst", updatedAt: "2026-01-01T00:00:00.000Z" } },
  });
  eq(resolveSenderDisplayName("pia"), "Pia Kontakt", "ohne Spitzname bleibt die bisherige Reihenfolge unverändert");

  // Eine offene Kontakt-Anfrage baut ihren Eintrag direkt (ohne die Überlagerung
  // oben) — auch dort gewinnt mein eigener Spitzname vor dem mitgeschickten Namen.
  seed({
    [K.requests]: [{ deviceId: "quinn", displayName: "So nennt Quinn sich", receivedAt: 9000 }],
    [K.notes]: { quinn: { nickname: "Quinnie" } },
  });
  const quinn = byId(buildMenschenEntries(), "quinn");
  eq(quinn.name, "Quinnie", "Kontakt-Anfrage zeigt meinen Spitznamen statt des mitgeschickten Namens");
}

// ── 4d. 732: der Spitzname bleibt LOKAL — nichts davon auf die Leitung ───────
console.log("\n── Spitzname verlässt das Gerät nicht (732) ──");
{
  // Namen, die in eine Gruppen-Mitgliederliste, einen Roster oder eine
  // Einladung geschrieben und damit VERSCHICKT werden, laufen über
  // resolveShareableSenderName — dort darf der Spitzname nie auftauchen
  // (contact-notes.ts: „wird NICHT an den Kontakt geteilt und NICHT über P2P
  // verschickt"). Sonst erführe der Kontakt, wie ich ihn bei mir nenne.
  seed({
    [K.contacts]: [{ deviceId: "rex", displayName: "Rex Kontakt", alId: "AL-REX" }],
    [K.shared]: { rex: { displayName: "Rex selbst", updatedAt: "2026-01-01T00:00:00.000Z" } },
    [K.notes]: { rex: { nickname: "Rexi" } },
  });
  // Ohne Spitzname greift die normale Reihenfolge: Kontakt-Eintrag vor geteiltem Profil.
  eq(resolveShareableSenderName("rex"), "Rex Kontakt", "versendbarer Name enthält den Spitznamen NICHT");
  eq(resolveSenderDisplayName("rex"), "Rexi", "die Anzeige daneben zeigt ihn weiterhin");

  // Ohne Spitzname sind beide Wege identisch — die versendbare Fassung ändert
  // sonst nichts an der bisherigen Reihenfolge.
  seed({
    [K.contacts]: [{ deviceId: "rex", displayName: "Rex Kontakt", alId: "AL-REX" }],
    [K.shared]: { rex: { displayName: "Rex selbst", updatedAt: "2026-01-01T00:00:00.000Z" } },
  });
  eq(resolveShareableSenderName("rex"), resolveSenderDisplayName("rex"), "ohne Spitzname sind beide Wege gleich");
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

// ── Gruppen gehören NICHT in die Menschen-Liste (1039h) ─────────────────────
// Aras 1039e: „Ich habe im Kreis ein Test gruppe erstellt und wenn ich dort in
// Chat was schreibe, sehe ich es auch unter Menschen. Das sollte nicht sein."
// Unter Menschen stehen nur direkte Kontakte; Gruppen leben im Kreis, samt Chat.
// Der Ungelesen-Zähler der Menschen-Kachel muss mitziehen — sonst meldet er
// Nachrichten, die dort gar nicht auffindbar sind.
console.log("\n── Gruppen bleiben im Kreis ──");
{
  seed({
    [K.chats]: [
      { id: "nora", name: "Nora", avatarUrl: "", isGroup: false, lastMessage: "hi", time: "10:00", sortKey: 1000, unreadCount: 3, roomId: "nora:me" },
      { id: "group-aabbccddeeff001122334455", name: "Grillfest", avatarUrl: "", isGroup: true, lastMessage: "wer bringt Salat?", time: "10:01", sortKey: 1001, unreadCount: 5, roomId: "group-aabbccddeeff001122334455" },
      { id: "fg-aabbccddeeff001122334455", name: "Familie von Mama", avatarUrl: "", isGroup: true, lastMessage: "hallo", time: "10:02", sortKey: 1002, unreadCount: 2, roomId: "fg-aabbccddeeff001122334455" },
    ],
  });
  const entries = buildMenschenEntries();
  eq(entries.length, 1, "nur der direkte Kontakt steht in der Menschen-Liste");
  ok(!!byId(entries, "nora"), "1:1-Kontakt bleibt");
  ok(!byId(entries, "group-aabbccddeeff001122334455"), "normale Gruppe ist raus");
  ok(!byId(entries, "fg-aabbccddeeff001122334455"), "auch die zur Gruppe gewordene Familie ist raus");

  // Die zwei Zähler sind trennscharf: Menschen zählt 1:1, Kreis zählt Gruppen.
  eq(getTotalUnread(), 3, "Menschen-Kachel zählt nur die 1:1-Chats");
  eq(getGroupUnread(), 7, "Kreis-Kachel zählt die Gruppen (5 + 2)");
}

// ── Ergebnis ─────────────────────────────────────────────────────────────────
console.log(`\n${failed === 0 ? "✓ alle Checks bestanden" : `✗ ${failed} Check(s) fehlgeschlagen`}`);
process.exit(failed === 0 ? 0 : 1);
