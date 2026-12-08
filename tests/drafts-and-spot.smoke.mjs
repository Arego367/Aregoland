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
//   • 4872: Stelle aus einem früheren Lauf (Neustart: anderes Lauf-Zeichen
//     oder keins) → null (der eingestellte Startbildschirm greift) und der
//     Eintrag ist weg; dieselbe Stelle im selben Lauf (Neuladen) kommt zurück.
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
// 4872: `sessionStorage` trägt das Lauf-Zeichen — es überlebt ein Neuladen,
// keinen Neustart.
const session = new Map();
globalThis.sessionStorage = {
  getItem: (k) => (session.has(k) ? session.get(k) : null),
  setItem: (k, v) => session.set(k, String(v)),
  removeItem: (k) => session.delete(k),
};

const {
  readDraft, writeDraft, clearDraft, pruneDrafts, DRAFT_MAX_AGE_MS,
} = await import("../src/app/lib/drafts.ts");
const {
  rememberScreen, rememberSpacePlace, readSpot, forgetSpot, SPOT_KEY,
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
rememberScreen({ screen: "menschen" });
let spot = readSpot();
check("gemerkte Stelle kommt frisch zurück", spot?.screen === "menschen");

rememberScreen({
  screen: "chatConversation",
  chat: { id: "c1", name: "Mia", avatarUrl: "", isGroup: false, roomId: "r1" },
  trail: [{ screen: "kreis", spot: { groupId: "g1" } }, { screen: "menschen" }, { screen: "chatConversation" }],
});
spot = readSpot();
check("offener Chat wird mitgemerkt",
  spot?.screen === "chatConversation" && spot?.chat?.roomId === "r1");
// 6050e: der Weg zurück kommt mit — eine Stufe nach der anderen, auch nach dem Neuladen.
check("Weg zurück wird mitgemerkt",
  JSON.stringify(spot?.trail) === JSON.stringify([{ screen: "kreis", spot: { groupId: "g1" } }, { screen: "menschen" }, { screen: "chatConversation" }]));
// Ein verfälschter Weg: unbekannte Bildschirme, Kamera-Sucher und Müll fallen heraus.
store.set(SPOT_KEY, JSON.stringify({ ...JSON.parse(store.get(SPOT_KEY)), trail: [{ screen: "qrcode" }, { screen: "nirgendwo" }, 7, null, { screen: "menschen", spot: { groupId: 5 } }, { screen: "chatConversation" }] }));
spot = readSpot();
check("verfälschter Weg wird bereinigt",
  JSON.stringify(spot?.trail) === JSON.stringify([{ screen: "menschen" }, { screen: "chatConversation" }]));

// Der Kamera-Sucher ist kein Ort, an den man zurückkehrt.
rememberScreen({ screen: "qrcode" });
check("Kamera-Bildschirm wird nicht gemerkt", readSpot() === null);

// 4872: Neustart → die Einstellung, nie die letzte Stelle.
const RUN = session.get("aregoland_run_mark");
check("das Lauf-Zeichen liegt im sessionStorage", typeof RUN === "string" && RUN.length > 8);
rememberScreen({ screen: "calendar" });
check("die Stelle trägt das Zeichen ihres Laufs",
  JSON.parse(store.get("aregoland_last_spot") ?? "{}").run === RUN);

store.clear();
store.set("aregoland_last_spot", JSON.stringify({ screen: "spaces", at: now, run: "frueherer-lauf" }));
check("Stelle aus einem früheren Lauf wird verworfen", readSpot() === null);
check("Stelle aus einem früheren Lauf wird auch weggeräumt", !store.has("aregoland_last_spot"));

store.set("aregoland_last_spot", JSON.stringify({ screen: "spaces", at: now }));
check("Stelle ohne Lauf-Zeichen (gemerkt vor 4872) wird verworfen", readSpot() === null);

// Derselbe Lauf, egal wie alt: das Neuladen bringt sie zurück.
store.set("aregoland_last_spot", JSON.stringify({ screen: "cloud", at: now - 3 * 24 * 60 * 60 * 1000, run: RUN }));
check("Stelle aus demselben Lauf wird genommen", readSpot()?.screen === "cloud");

// Chat-Stelle ohne Chat-Daten ist nicht darstellbar.
store.set("aregoland_last_spot", JSON.stringify({ screen: "chatConversation", at: now, run: RUN }));
check("Chat-Stelle ohne Chat-Daten wird verworfen", readSpot() === null);

// Unlesbarer Eintrag stürzt nicht ab.
store.set("aregoland_last_spot", "{kein json");
check("kaputte Stelle liest sich als keine", readSpot() === null);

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
