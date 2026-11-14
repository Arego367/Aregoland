// Aufgabe 955 — eine Meldung führt an ihr Ziel und meldet sich nur einmal.
//
// Zwei Regeln aus Aras' Test werden hier festgenagelt:
//
//   • „es sollte direkt den Chat öffnen" — der Weckruf ist inhaltsfrei und kann
//     den Chat nicht mitbringen. Wer auf die Meldung tippt, landete darum auf der
//     Menschen-Liste und musste selbst weitertippen. Jetzt wird der Chat REIN
//     LOKAL bestimmt: genau ein Chat mit FRISCHEM Ungelesenem heißt, der war
//     gemeint. Ein alter, nie geöffneter Chat darf dabei nicht dazwischenfunken —
//     sonst öffnete der Tap den falschen und räumte dessen Ungelesen-Zeichen weg.
//   • „das ist wieder unnötig, weil ich die Benachrichtigung auf handy bekommen
//     habe" — eine schon angetippte Meldung darf in der App kein zweites Mal
//     ansagen. Der Tap bleibt kurz vorgemerkt (beim Kaltstart trifft die
//     Nachricht erst Sekunden später ein) und wird von der ersten passenden
//     Nachricht EINMALIG eingelöst.
//
// Vorgemerkt wird NUR ein echter Tap auf eine Handy-Meldung (`noteNotificationTap`
// an den drei Melde-Eingängen), nicht jede Zustellung: Über `deliverNotification-
// Target` laufen auch In-App-Wege (Klick auf ein Hinweis-Törtchen) und die
// Nachreichung des gepufferten Ziels — beide dürfen keine fremde Nachricht
// stummschalten.
//
// Gegenproben (rot ohne den Fix) — seit 4454ay im Kern
// (core/src/transport/delivery/tap.rs, card 0 part `delivery`; nach dem
// Eingriff `pnpm core:wasm`):
//   • In `Taps::claim` das `self.open = None` vor dem Einlösen streichen →
//     „Vormerkung ist einmalig" wird rot.
//   • In `Taps::note` den letzten Zweig (`_ => None`) auf den alten Stand
//     lassen statt abzuräumen → „Termin-Tap räumt ab" wird rot.
//   • In `fresh` die Frisch-Prüfung (`now - sort_key <= …`) entfernen →
//     „alter ungelesener Chat" wird rot.
//   • In `target_chat` den Zweig `messages` auf `(None, …)` setzen →
//     die Auflösungs-Tests werden rot.
//   • `COARSE_TAP_TTL_MS` auf 30_000 setzen → „grober Tap löst nach 60 s noch
//     ein" wird rot (3495be; tests/mutants/tests/notification-open.smoke.mjs.patch).
//
// Lauf:  npx tsx tests/notification-open.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

// ── Browser-Ersatz: chats.ts liest/schreibt localStorage und meldet Änderungen ─
function makeLocalStorage() {
  const t = {};
  return {
    getItem: (k) => (k in t ? t[k] : null),
    setItem: (k, v) => { t[k] = String(v); },
    removeItem: (k) => { delete t[k]; },
    get length() { return Object.keys(t).length; },
  };
}
globalThis.localStorage = makeLocalStorage();
globalThis.window = {
  dispatchEvent: () => true,
  addEventListener: () => {},
  removeEventListener: () => {},
  location: { protocol: "https:", host: "localhost", origin: "https://localhost", hash: "" },
};
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

const {
  deliverNotificationTarget,
  noteNotificationTap,
  claimNotificationTapFor,
  dropNotificationTap,
  peekPendingNotificationTarget,
} = await import("../src/app/lib/notification-tap.ts");
const { resolveTargetChat, screenForTarget, notificationStartState, messageFallbackScreen } =
  await import("../src/app/lib/notification-start.ts");
const { savePersistedChat, incrementChatUnread, updateChatLastMessage } =
  await import("../src/app/lib/chats.ts");

const resetChats = () => localStorage.removeItem("aregoland_chats");
/** Legt einen Chat an. `alter` = wie lange die letzte Nachricht her ist. */
const addChat = (id, unread = 0, alterMs = 0, isGroup = false) => {
  savePersistedChat({
    id, name: id, avatarUrl: "", isGroup,
    lastMessage: "", time: "12:00", sortKey: Date.now() - alterMs, unreadCount: 0, roomId: `r:${id}`,
  });
  for (let i = 0; i < unread; i++) incrementChatUnread(id);
  // savePersistedChat lässt sortKey eines BESTEHENDEN Eintrags stehen; für einen
  // frischen Chat ist er oben gesetzt. Alter simulieren wir über den Zeitgeber.
  if (alterMs === 0) updateChatLastMessage(id, "hallo");
};
/** Setzt sortKey künstlich zurück — „diese Nachricht ist schon älter". */
const ageChat = (id, alterMs) => {
  const all = JSON.parse(localStorage.getItem("aregoland_chats") ?? "[]");
  const hit = all.find((c) => c.id === id);
  if (hit) hit.sortKey = Date.now() - alterMs;
  localStorage.setItem("aregoland_chats", JSON.stringify(all));
};

// ── 0. Der ganz normale Start ───────────────────────────────────────────────
// Zuerst geprüft, weil der Ziel-Puffer danach gefüllt ist: Er wird erst geleert,
// wenn die App ihn abholt (onNotificationTarget), nicht beim Einlösen des Taps.
console.log("\n— Ohne angetippte Meldung bleibt alles wie bisher —");
ok("ohne gepuffertes Ziel kein Sonder-Start", notificationStartState() === null);

// ── 1. Vorgemerkter Melde-Tap ───────────────────────────────────────────────
console.log("\n— Angetippte Meldung meldet sich kein zweites Mal —");

dropNotificationTap();
ok("ohne Tap wird nichts verschluckt", claimNotificationTapFor("anna") === false);

// Genaues Ziel: nur der genannte Chat löst ein.
noteNotificationTap({ screen: "chat", chatId: "anna" });
ok("fremder Chat löst einen Chat-Tap NICHT ein", claimNotificationTapFor("bert") === false);
ok("der gemeinte Chat löst ein", claimNotificationTapFor("anna") === true);
ok("Vormerkung ist einmalig", claimNotificationTapFor("anna") === false);

// Grobes Ziel: die erste eintreffende Nachricht ist die gemeinte.
noteNotificationTap({ screen: "messages" });
ok("grobes Ziel löst bei irgendeinem Chat ein", claimNotificationTapFor("bert") === true);
ok("danach meldet sich der nächste Chat wieder normal", claimNotificationTapFor("cara") === false);

// 3495be: a coarse tap waits through a cold start (the message comes only after
// the line is rebuilt and the sender sent again); an exact one stays at 30 s.
{
  const realNow = Date.now;
  const at = realNow();
  const later = (ms) => { Date.now = () => at + ms; };
  try {
    Date.now = () => at;
    noteNotificationTap({ screen: "messages" });
    later(60_000);
    ok("grober Tap löst nach 60 s (Kaltstart) noch ein", claimNotificationTapFor("bert") === true);
    Date.now = () => at;
    noteNotificationTap({ screen: "chat", chatId: "anna" });
    later(31_000);
    ok("genauer Tap ist nach 31 s abgelaufen", claimNotificationTapFor("anna") === false);
    Date.now = () => at;
    noteNotificationTap({ screen: "messages" });
    later(181_000);
    ok("grober Tap ist nach 181 s abgelaufen", claimNotificationTapFor("bert") === false);
  } finally {
    Date.now = realNow;
  }
}

// Ein Tap auf etwas anderes ist eine NEUE Absicht und räumt die Vormerkung ab.
// Ohne das bliebe sie stehen und verschluckte die Nachricht, die danach eintrifft.
noteNotificationTap({ screen: "messages" });
noteNotificationTap({ screen: "calendar", date: "2026-08-04" });
ok("Termin-Tap räumt eine offene Nachrichten-Vormerkung ab", claimNotificationTapFor("anna") === false);
noteNotificationTap({ screen: "messages" });
noteNotificationTap({ screen: "spaces", spaceId: "sp-1" });
ok("Haus-Tap räumt ebenso ab", claimNotificationTapFor("anna") === false);

// NUR ein echter Tap merkt vor. Über `deliverNotificationTarget` laufen auch
// In-App-Klicks und die Nachreichung des gepufferten Ziels — die dürfen keine
// fremde Nachricht stummschalten.
dropNotificationTap();
deliverNotificationTarget({ screen: "messages" });
ok("blosse Zustellung merkt NICHTS vor", claimNotificationTapFor("anna") === false);

// Von Hand abgeräumt (der Nutzer hat den Chat selbst geöffnet) — und das bleibt
// auch so, wenn das gepufferte Ziel danach noch einmal zugestellt wird.
noteNotificationTap({ screen: "messages" });
dropNotificationTap();
deliverNotificationTarget({ screen: "messages" });
ok("abgeräumte Vormerkung kommt nicht durch die Hintertür zurück", claimNotificationTapFor("anna") === false);

// Zu alt: nach der Frist zählt der Tap nicht mehr (grob: 180 s seit 3495be).
noteNotificationTap({ screen: "messages" });
const realNow = Date.now;
Date.now = () => realNow() + 181_000;
ok("verfallener Tap verschluckt nichts", claimNotificationTapFor("anna") === false);
Date.now = realNow;

// ── 2. Grobes Nachrichten-Ziel lokal schärfen ───────────────────────────────
console.log("\n— Grobes Ziel wird lokal zum genauen Chat —");

resetChats();
addChat("anna", 1);
ok(
  "genau ein frischer ungelesener Chat → der ist gemeint",
  resolveTargetChat({ screen: "messages" })?.id === "anna",
);

addChat("bert", 2);
ok(
  "mehrere ungelesene Chats → nicht raten, der Nutzer wählt",
  resolveTargetChat({ screen: "messages" }) === null,
);

resetChats();
addChat("anna", 0);
ok(
  "kein ungelesener Chat (Nachricht noch unterwegs) → kein Chat",
  resolveTargetChat({ screen: "messages" }) === null,
);

// Der Kern von Befund 1: Ein Chat, den der Nutzer vor Tagen liegen ließ, ist
// GENAUSO „ungelesen" wie ein frischer. Er darf den Tap nicht an sich reißen —
// sonst öffnet die Meldung den falschen Chat und räumt dessen Zeichen weg.
resetChats();
addChat("alt", 3);
ageChat("alt", 3 * 24 * 60 * 60_000);
ok(
  "alter ungelesener Chat zieht den Tap NICHT an sich",
  resolveTargetChat({ screen: "messages" }) === null,
);
addChat("frisch", 1);
ok(
  "neben dem alten zählt nur der frische",
  resolveTargetChat({ screen: "messages" })?.id === "frisch",
);

resetChats();
addChat("anna", 1);
ok(
  "genaues Ziel öffnet seinen Chat",
  resolveTargetChat({ screen: "chat", chatId: "anna" })?.id === "anna",
);
ok(
  "genaues Ziel auf einen unbekannten Chat → kein Chat",
  resolveTargetChat({ screen: "chat", chatId: "niemand" }) === null,
);
// Ein genaues Ziel ist eine echte Kennung — dort gilt die Frisch-Regel NICHT,
// sonst führte der Tap auf einen älteren Chat plötzlich ins Leere.
ageChat("anna", 3 * 24 * 60 * 60_000);
ok(
  "genaues Ziel gilt auch für einen älteren Chat",
  resolveTargetChat({ screen: "chat", chatId: "anna" })?.id === "anna",
);

// Die Roh-Daten des Chats müssen vollständig mitkommen — sonst öffnet die App
// einen Chat ohne Raum und es kommt nie eine Verbindung zustande.
ok("aufgelöster Chat trägt seinen Raum mit",
  resolveTargetChat({ screen: "chat", chatId: "anna" })?.roomId === "r:anna");

// ── 2b. Welche LISTE, wenn kein einzelner Chat feststeht ────────────────────
// Der zweite Teil von 1336: Das Ziel war richtig und der Tap landete trotzdem
// im Leeren. Ein grobes Nachrichten-Ziel führte fest auf die Menschen-Liste —
// aber `buildMenschenEntries` blendet seit 11.4 JEDEN `isGroup`-Chat aus. Wer
// auf eine Kreis-Gruppen-Meldung tippte, stand danach vor einer Liste, in der
// genau der gemeldete Chat nicht vorkommt.
console.log("\n— Grobes Ziel: Gruppe führt in den Kreis, 1:1 zu den Menschen —");

resetChats();
addChat("familie", 2, 0, true);
addChat("verein", 3, 0, true);
ok(
  "nur Gruppen ungelesen → Kreis (dort stehen sie)",
  messageFallbackScreen() === "kreis",
);
ok("und screenForTarget zieht mit", screenForTarget({ screen: "messages" }) === "kreis");

// Gemischt: Der Nutzer muss selbst wählen, und die Menschen-Liste ist der Ort,
// an dem 1:1-Chats UND Kontakt-Anfragen zusammenlaufen. Ein Kreis-Sprung würde
// hier den 1:1-Chat verstecken — also bleibt es bei den Menschen.
addChat("anna", 1);
ok(
  "gemischt (Gruppe + 1:1) → Menschen, nicht raten",
  messageFallbackScreen() === "menschen",
);

resetChats();
addChat("anna", 1);
addChat("bert", 1);
ok("nur 1:1 ungelesen → Menschen wie bisher", messageFallbackScreen() === "menschen");

// Kaltstart: Die gemeldete Nachricht liegt noch gar nicht lokal, es gibt also
// nichts Frisches. Dann bleibt es bei den Menschen — von dort holt die
// Tap-Vormerkung den Chat ab, sobald er eintrifft.
resetChats();
ok("nichts Frisches (Kaltstart) → Menschen", messageFallbackScreen() === "menschen");

// Eine ALTE Gruppe darf den Sprung nicht an sich reißen — dieselbe Frisch-Regel
// wie oben. Sonst zöge ein vor Tagen liegengelassener Gruppen-Chat jeden Tap in
// den Kreis, auch wenn die Meldung von einem 1:1-Chat kam.
resetChats();
addChat("altegruppe", 2, 0, true);
ageChat("altegruppe", 3 * 24 * 60 * 60_000);
ok("alte Gruppe zieht den Sprung NICHT in den Kreis", messageFallbackScreen() === "menschen");

// Und der Start-Bildschirm muss dieselbe Wahl treffen: Bei ZWEI frischen
// Gruppen ist kein einzelner Chat bestimmbar (resolveTargetChat gibt null) —
// genau der Fall, in dem die App früher auf der falschen Liste startete.
resetChats();
addChat("familie", 2, 0, true);
addChat("verein", 3, 0, true);
deliverNotificationTarget({ screen: "messages" });
const gruppenStart = notificationStartState();
ok("Start-Bildschirm bei Gruppen-Meldung ist der Kreis", gruppenStart?.screen === "kreis");
ok("und kein leerer Chat wird aufgemacht", gruppenStart?.chat === null);
dropNotificationTap();
resetChats();

// ── 3. Start-Bildschirm ─────────────────────────────────────────────────────
console.log("\n— Womit die App startet —");

ok("messages landet bei den Menschen", screenForTarget({ screen: "messages" }) === "menschen");
ok("contacts landet bei den Menschen", screenForTarget({ screen: "contacts" }) === "menschen");
ok("calendar landet im Alltag", screenForTarget({ screen: "calendar" }) === "calendar");
ok("spaces landet im Haus", screenForTarget({ screen: "spaces" }) === "spaces");
ok("kreis landet im Kreis", screenForTarget({ screen: "kreis" }) === "kreis");
ok("notifications landet in den Einstellungen", screenForTarget({ screen: "notifications" }) === "settings");

// Mit gepuffertem Ziel: Die App startet direkt im Chat — kein Aufblitzen der
// Startseite, keine Zwischenstation auf der Menschen-Liste.
resetChats();
addChat("anna", 1);
deliverNotificationTarget({ screen: "messages" });
ok("gepuffertes Ziel liegt bereit", peekPendingNotificationTarget()?.screen === "messages");
const start = notificationStartState();
ok("Start-Bildschirm ist der Chat", start?.screen === "chatConversation");
ok("und der richtige Chat ist mitgegeben", start?.chat?.id === "anna");

// Nicht auflösbar → Liste statt leerem Chat-Bildschirm.
resetChats();
addChat("anna", 1);
addChat("bert", 1);
deliverNotificationTarget({ screen: "messages" });
const ambiguous = notificationStartState();
ok("mehrdeutig → Menschen-Liste statt leerem Chat", ambiguous?.screen === "menschen");
ok("und ohne Chat-Datensatz", ambiguous?.chat === null);

// Ein genaues Ziel auf einen Chat, den es lokal nicht gibt, darf NIE auf
// „chatConversation" führen — dort stünde der Nutzer vor nichts.
resetChats();
deliverNotificationTarget({ screen: "chat", chatId: "niemand" });
const unknown = notificationStartState();
ok("unbekannter Chat → Menschen-Liste", unknown?.screen === "menschen");
ok("und kein Chat-Datensatz", unknown?.chat === null);

// Das Ziel bleibt im Puffer: Der reguläre Handler bekommt es gleich darauf noch
// einmal und erledigt die Feinarbeit. Ohne das liefe der Start ins Leere.
ok("Start-Zustand verbraucht das Ziel nicht", peekPendingNotificationTarget() !== null);

console.log(failed === 0 ? "\n— Alle Prüfungen bestanden —" : `\n${failed} Prüfung(en) fehlgeschlagen`);
process.exit(failed === 0 ? 0 : 1);
