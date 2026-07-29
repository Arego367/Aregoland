// Smoke-Test für „Zustand überlebt Neustart" (Support #91).
//
// Deckt die beiden reinen Speicher-Module ab, auf denen der Fix steht:
//   src/app/lib/drafts.ts     — angefangener Text
//   src/app/lib/ui-restore.ts — die Stelle, an der der Nutzer war
//
// Abgesichert:
//   • Entwurf wird geschrieben und beim nächsten Lesen zurückgegeben.
//   • Leerer Wert LÖSCHT den Entwurf — abgeschickt und verworfen sehen gleich
//     aus, keine Aufrufstelle muss ans Aufräumen denken.
//   • Entwürfe sind je Schlüssel getrennt (Chat A stört Chat B nicht).
//   • Kaputter Eintrag liest sich als „kein Entwurf", nicht als Absturz.
//   • Liegengebliebene Entwürfe verfallen nach der Frist; frische bleiben.
//   • Uhr zurückgestellt (Zeitstempel in der Zukunft) räumt NICHT weg.
//   • Die Stelle wird gemerkt und frisch zurückgegeben.
//   • Zu alte Stelle → null (der eingestellte Startbildschirm greift wieder)
//     und der Eintrag ist weg.
//   • Der Kamera-Bildschirm (qrcode) wird nie wiederhergestellt.
//   • Chat-Stelle ohne Chat-Daten → null (kein leerer Bildschirm).
//   • Der Ort im Haus hängt am Haus-Bildschirm und verfällt beim Wechsel woanders hin.
//
// Läuft als:  npx tsx tests/drafts-and-spot.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};

const {
  readDraft, writeDraft, clearDraft, pruneDrafts, DRAFT_MAX_AGE_MS,
} = await import("../src/app/lib/drafts.ts");
const {
  rememberScreen, rememberSpacePlace, readSpot, forgetSpot, SPOT_MAX_AGE_MS,
} = await import("../src/app/lib/ui-restore.ts");

let pass = 0, fail = 0;
function check(name, ok) {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}`); }
}

// ── Entwürfe ─────────────────────────────────────────────────────────────────
console.log("Entwürfe:");

writeDraft("chat:room-a", "halb getippter Satz");
check("geschriebener Entwurf kommt zurück", readDraft("chat:room-a") === "halb getippter Satz");

writeDraft("chat:room-b", "anderer Chat");
check("Entwürfe sind je Schlüssel getrennt",
  readDraft("chat:room-a") === "halb getippter Satz" && readDraft("chat:room-b") === "anderer Chat");

check("unbekannter Schlüssel liefert leeren Text", readDraft("chat:gibts-nicht") === "");

// Abschicken = Feld wird leer = Entwurf weg.
writeDraft("chat:room-a", "");
check("leerer Wert löscht den Entwurf", readDraft("chat:room-a") === "");
check("gelöschter Entwurf belegt keinen Speicher", !store.has("aregoland_draft:chat:room-a"));

clearDraft("chat:room-b");
check("clearDraft entfernt ebenfalls", readDraft("chat:room-b") === "");

store.set("aregoland_draft:kaputt", "{das ist kein json");
check("kaputter Eintrag liest sich als leer", readDraft("kaputt") === "");

// Aufräumen: ein alter und ein frischer Entwurf.
store.clear();
const now = 1_800_000_000_000;
store.set("aregoland_draft:alt", JSON.stringify({ v: "uralt", at: now - DRAFT_MAX_AGE_MS - 1 }));
store.set("aregoland_draft:frisch", JSON.stringify({ v: "neu", at: now - 1000 }));
store.set("fremder_schluessel", "nicht anfassen");
pruneDrafts(now);
check("alter Entwurf wird weggeräumt", readDraft("alt") === "");
check("frischer Entwurf bleibt", readDraft("frisch") === "neu");
check("fremde Schlüssel bleiben unangetastet", store.get("fremder_schluessel") === "nicht anfassen");

// Uhr zurückgestellt: Zeitstempel in der Zukunft darf nicht als „uralt" gelten.
store.set("aregoland_draft:zukunft", JSON.stringify({ v: "morgen", at: now + 60_000 }));
pruneDrafts(now);
check("Zeitstempel in der Zukunft überlebt das Aufräumen", readDraft("zukunft") === "morgen");

// ── Die Stelle ───────────────────────────────────────────────────────────────
console.log("Stelle:");

store.clear();
rememberScreen({ screen: "menschen", returnTo: "dashboard" });
let spot = readSpot();
check("gemerkte Stelle kommt frisch zurück", spot?.screen === "menschen");

rememberScreen({
  screen: "chatConversation",
  chat: { id: "c1", name: "Mia", avatarUrl: "", isGroup: false, roomId: "r1" },
  returnTo: "menschen",
});
spot = readSpot();
check("offener Chat wird mitgemerkt",
  spot?.screen === "chatConversation" && spot?.chat?.roomId === "r1" && spot?.returnTo === "menschen");

// Der Kamera-Sucher ist kein Ort, an den man zurückkehrt.
rememberScreen({ screen: "qrcode" });
check("Kamera-Bildschirm wird nicht gemerkt", readSpot() === null);

// Zu alte Stelle → Startbildschirm übernimmt wieder.
store.clear();
const oldSpot = { screen: "spaces", at: now - SPOT_MAX_AGE_MS - 1 };
store.set("aregoland_last_spot", JSON.stringify(oldSpot));
check("zu alte Stelle wird verworfen", readSpot(now) === null);
check("zu alte Stelle wird auch weggeräumt", !store.has("aregoland_last_spot"));

// Frisch genug → wird wiederhergestellt.
store.set("aregoland_last_spot", JSON.stringify({ screen: "spaces", at: now - SPOT_MAX_AGE_MS + 1000 }));
check("gerade noch frische Stelle wird genommen", readSpot(now)?.screen === "spaces");

// Uhr zurückgestellt: Stelle „aus der Zukunft" gilt als frisch, nicht als alt.
store.set("aregoland_last_spot", JSON.stringify({ screen: "cloud", at: now + 60_000 }));
check("Stelle mit Zeitstempel in der Zukunft bleibt gültig", readSpot(now)?.screen === "cloud");

// Chat-Stelle ohne Chat-Daten ist nicht darstellbar.
store.set("aregoland_last_spot", JSON.stringify({ screen: "chatConversation", at: now }));
check("Chat-Stelle ohne Chat-Daten wird verworfen", readSpot(now) === null);

// Unlesbarer Eintrag stürzt nicht ab.
store.set("aregoland_last_spot", "{kein json");
check("kaputte Stelle liest sich als keine", readSpot(now) === null);

// ── Ort im Haus ──────────────────────────────────────────────────────────────
console.log("Ort im Haus:");

store.clear();
rememberScreen({ screen: "spaces" });
rememberSpacePlace({ spaceId: "haus-1", tab: "chats", channelId: "kanal-7" });
spot = readSpot();
check("Haus, Reiter und Kanal werden gemerkt",
  spot?.space?.spaceId === "haus-1" && spot?.space?.tab === "chats" && spot?.space?.channelId === "kanal-7");

// Zurück auf die Häuser-Liste: der Ort im Haus fällt weg, der Bildschirm bleibt.
rememberSpacePlace(null);
spot = readSpot();
check("Häuser-Liste löscht den Ort im Haus", spot?.screen === "spaces" && !spot?.space);

// Woanders hin: ein Haus-Ort darf nicht am fremden Bildschirm kleben bleiben.
rememberSpacePlace({ spaceId: "haus-1", tab: "chats" });
rememberScreen({ screen: "dashboard" });
spot = readSpot();
check("Wechsel weg vom Haus löscht den Ort im Haus", spot?.screen === "dashboard" && !spot?.space);

// Eine Meldung aus dem Haus-Modul, während ein anderer Bildschirm steht, darf
// den Merker nicht umbiegen (SpacesScreen läuft beim Verlassen noch kurz nach).
rememberSpacePlace({ spaceId: "haus-2" });
check("Haus-Meldung auf fremdem Bildschirm wird ignoriert", readSpot()?.space == null);

forgetSpot();
check("forgetSpot räumt auf", readSpot() === null);

console.log(`\ndrafts+spot: ${pass} bestanden, ${fail} fehlgeschlagen`);
process.exit(fail === 0 ? 0 : 1);
