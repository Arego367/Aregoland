// Support #98 (Forgejo): Im Gruppen-Chat stand als Absender eine rohe
// GERÄTE-ID statt eines Namens — in der Nachrichten-Blase, in der Chat-Vorschau
// und im flüchtigen Hinweis.
//
// Ursache: Der Empfang nahm `msg.senderName || msg.senderDeviceId`. Der
// mitgereiste `senderName` ist aber nicht verlässlich: bei namenloser
// Konto-Erstellung fällt `identity.displayName` selbst auf die Geräte-ID zurück
// (`auth/identity.ts`) und reist so über die Gruppen-Leitung mit. Kam gar kein
// Name, zeigte der Fallback die Kennung sowieso.
//
// Regel (439k/711, Forgejo #23/#59 — jetzt auch für Gruppen): Die rohe
// Geräte-ID erscheint NIE als Anzeigename. Reihenfolge: eigener Name → lokal
// bekannter Name (Kind/Kontakt/geteiltes Profil/Chat) → mitgereister Name →
// Gruppen-Mitglieder-Profil → AL-ID → „Unbekannt“.
//
// Zweiter Teil desselben Tickets: „in Kreis selbst könnte ich nicht erkennen ob
// da was gekommen oder nicht. Auch nichts auf Kachel selbst." Dafür zählt
// `getGroupUnread` die Ungelesenen der GRUPPEN-Chats (Kreis-Kachel), während
// `getTotalUnread` weiter alles zählt (Menschen-Kachel) — und die Chat-Liste
// meldet jede Änderung als Ereignis, damit ein offener Kreis-Bildschirm
// nachzieht.
//
// Läuft als:  npx tsx tests/group-sender-name.smoke.mjs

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
const dispatched = [];
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = (e) => { dispatched.push(e?.type); return true; };
globalThis.CustomEvent = class { constructor(type) { this.type = type; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

// Echte 12-stellige Hex-Geräte-IDs — genau die Form, die `isDeviceId` erkennt.
const ME = "aa11bb22cc33";
const CONTACT = "dd44ee55ff66";      // 1:1-Kontakt mit echtem Namen
const GROUP_ONLY = "99aa88bb77cc";   // nur Gruppen-Mitglied, kein Kontakt
const NAMELESS = "1122334455aa";     // schickt seine Geräte-ID als „Name"
const AL_ONLY = "beef00112233";      // Kontakt ohne Namen, aber mit AL-ID
const GROUP_ID = "group-abc";
const OTHER_GROUP = "group-xyz";

localStorage.setItem("aregoland_identity", JSON.stringify({
  deviceId: ME,
  displayName: "Aras",
  publicKeyJwk: {},
}));
localStorage.setItem("aregoland_al_id", "AL-MEIN");
localStorage.setItem("aregoland_contacts", JSON.stringify([
  { deviceId: CONTACT, displayName: "Frau Schmidt", publicKeyJwk: {}, addedAt: "2026-01-01T00:00:00.000Z" },
  // Kontakt ohne echten Namen, aber mit lesbarer AL-ID.
  { deviceId: AL_ONLY, displayName: AL_ONLY, publicKeyJwk: {}, addedAt: "2026-01-01T00:00:00.000Z", alId: "AL-XY7Q" },
]));
// Mitglieder-Spiegel der Gruppe: Namen, die NUR hier stehen.
localStorage.setItem("aregoland_group_members", JSON.stringify({
  [GROUP_ID]: [
    { deviceId: ME, displayName: "Aras", role: "owner" },
    { deviceId: CONTACT, displayName: "Schmidt, F.", role: "member" },
    { deviceId: GROUP_ONLY, displayName: "Onkel Ben", role: "member" },
    // Der Spiegel kann die Kennung genauso tragen wie die Leitung.
    { deviceId: NAMELESS, displayName: NAMELESS, role: "member" },
  ],
  [OTHER_GROUP]: [{ deviceId: GROUP_ONLY, displayName: "Ben aus der anderen Gruppe", role: "member" }],
}));

const { resolveGroupSenderName } = await import("../src/app/lib/app-helpers.ts");
// 3642x: the Kreis tile count is card 11's, in the core's cards module — load it once.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const chats = await import("../src/app/lib/chats.ts");
const { default: i18n } = await import("../src/i18n/i18n.ts");
// Seit Card 0.30 wird die Sprache NACHGELADEN, und ohne gemerkte Wahl startet
// die App in der Sprachwahl (Card 0.31) — ganz ohne Sprachdatei. Der Test misst
// deutsche Texte, also fordert er Deutsch auch an; sonst stünde in UNKNOWN der
// Notbehelf aus dem Schlüsselnamen und der Test vergliche zwei Platzhalter.
await i18n.changeLanguage("de");

const UNKNOWN = i18n.t("menschen.unknownLabel");

let failed = 0;
function ok(cond, msg) {
  if (cond) { console.log(`✓ ${msg}`); }
  else { failed++; console.error(`✗ ${msg}`); }
}
const resolve = (senderDeviceId, wireName, groupId = GROUP_ID) =>
  resolveGroupSenderName({ groupId, senderDeviceId, wireName, myDeviceId: ME });

console.log("── Absender-Name: nie die rohe Kennung ──");
{
  ok(resolve(NAMELESS, NAMELESS) === UNKNOWN,
    "namenloses Konto (Kennung als `senderName`, Kennung auch im Spiegel) → „Unbekannt“, nicht die Kennung");
  ok(resolve(GROUP_ONLY, GROUP_ONLY) === "Onkel Ben",
    "Kennung auf der Leitung, aber Name im Gruppen-Mitglieder-Profil → der Name");
  ok(resolve(GROUP_ONLY, "") === "Onkel Ben",
    "gar kein Name auf der Leitung → Gruppen-Mitglieder-Profil");
  ok(resolve("77dd88ee99ff", "") === UNKNOWN,
    "wildfremder Absender ohne jede Quelle → „Unbekannt“");
  for (const [id, wire] of [[NAMELESS, NAMELESS], [GROUP_ONLY, GROUP_ONLY], ["77dd88ee99ff", "77dd88ee99ff"]]) {
    ok(resolve(id, wire) !== id, `Ergebnis für ${id} ist nie die Kennung selbst`);
  }
}

console.log("\n── Reihenfolge der Quellen ──");
{
  ok(resolve(CONTACT, "Frau S. (Handy)") === "Frau Schmidt",
    "lokaler Kontakt-Name schlägt den mitgereisten Namen (mein Schnappschuss gewinnt)");
  ok(resolve(GROUP_ONLY, "Ben Meier") === "Ben Meier",
    "mitgereister ECHTER Name schlägt das Gruppen-Mitglieder-Profil (frischer)");
  ok(resolve(AL_ONLY, "") === "AL-XY7Q",
    "kein Name nirgends, aber AL-ID → die lesbare AL-ID statt der Kennung");
  ok(resolve(AL_ONLY, "Herr Kern") === "Herr Kern",
    "ein echter Name auf der Leitung schlägt die AL-ID");
  ok(resolve(ME, ME) === "Aras",
    "eigenes Gerät → der eigene Name (den kennt die Kontakt-Kaskade nicht)");
}

console.log("\n── Gruppen-Grenze ──");
{
  ok(resolve(GROUP_ONLY, "", OTHER_GROUP) === "Ben aus der anderen Gruppe",
    "der Mitglieder-Name kommt aus GENAU der Gruppe, in der die Nachricht ankam");
  ok(resolve(GROUP_ONLY, "", "group-leer") === UNKNOWN,
    "unbekannte Gruppe ohne Spiegel → „Unbekannt“, keine Kennung");
}

console.log("\n── Ungelesen: Kreis-Kachel zählt nur Gruppen ──");
{
  localStorage.setItem("aregoland_chats", JSON.stringify([
    { id: CONTACT, name: "Frau Schmidt", avatarUrl: "", isGroup: false, lastMessage: "hi", time: "10:00", sortKey: 3, unreadCount: 2, roomId: `${ME}:${CONTACT}` },
    { id: GROUP_ID, name: "Kegelclub", avatarUrl: "", isGroup: true, lastMessage: "", time: "10:01", sortKey: 2, unreadCount: 3, roomId: GROUP_ID },
    { id: "fg-1", name: "Familie", avatarUrl: "", isGroup: true, lastMessage: "", time: "10:02", sortKey: 1, unreadCount: 1, roomId: "fg-1" },
  ]));
  // 1039h: trennscharf — Menschen zählt 1:1, Kreis zählt Gruppen. Vorher summierte
  // die Menschen-Kachel alles, obwohl die Gruppen dort gar nicht mehr stehen.
  ok(chats.getTotalUnread() === 2, "Menschen-Kachel zählt nur die 1:1-Chats (2)");
  ok(chats.getGroupUnread() === 4, "Kreis-Kachel zählt nur die Gruppen-Chats (3 + 1)");

  dispatched.length = 0;
  chats.incrementChatUnread(GROUP_ID);
  ok(chats.getGroupUnread() === 5, "eine neue Gruppen-Nachricht hebt den Kreis-Stand");
  ok(dispatched.includes(chats.CHATS_CHANGED_EVENT),
    "Hochzählen meldet sich — ein offener Kreis-Bildschirm zieht nach (vorher blieb er stumm)");

  dispatched.length = 0;
  chats.clearChatUnread(GROUP_ID);
  ok(chats.getGroupUnread() === 1, "Gruppe geöffnet → nur ihr Stand fällt weg, die Familie bleibt");
  ok(dispatched.includes(chats.CHATS_CHANGED_EVENT), "Leeren meldet sich ebenfalls");

  dispatched.length = 0;
  chats.updateChatLastMessage(GROUP_ID, "Onkel Ben: Hallo");
  ok(dispatched.includes(chats.CHATS_CHANGED_EVENT), "auch eine neue Vorschau meldet sich (Sortierung ändert sich)");
  ok(chats.getGroupUnread() === 1, "die Vorschau fasst den Zähler nicht an (859a)");
}

console.log(failed === 0 ? "\nAlle Prüfungen grün." : `\n${failed} Prüfung(en) ROT.`);
process.exit(failed === 0 ? 0 : 1);
