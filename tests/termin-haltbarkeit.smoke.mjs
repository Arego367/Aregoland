// Ein Termin haelt jetzt so lange wie eine Aufgabe (Deckblatt 1645, Schritte A und D).
//
// DER BEFUND, DEN DIESER LAUF FESTNAGELT. Termin und Aufgabe stehen im Menue
// nebeneinander, und in der Zustellung war der Termin in drei von vier Spalten
// anders: eingereiht wurde er erst NACH einem Fehlschlag, geraeumt hat ihn der
// eigene Sende-Erfolg, und eine Sende-Historie hatte er nicht.
// `sendCalendarInvite` gibt aber `true` zurueck, sobald der Datenkanal die Bytes
// ANGENOMMEN hat — nicht, wenn die Gegenseite sie HAT. Zuckte die Leitung im
// Quittungs-Fenster oder starb die App, war der Termin weg: nichts in der
// Warteschlange, nichts in der Historie, kein Nachlieferer. Der Absender sah ein
// Ja (**P16**: ein Ja der App muss wahr sein).
//
// Gemessen hatte das der Pruefer (1641h):
//   1:1-Text, send() = true   -> Warteschlange 1   Sende-Historie 1
//   Termin,   send() = true   -> Warteschlange 0   Sende-Historie 0
//   Termin,   send() = false  -> Warteschlange 1   Sende-Historie 0
//
// WAS DIESER LAUF PRUEFT, in sechs Haelften:
//
//  A) DIE ZEILE (Abschnitt 1). Behoben ist der Defekt als GEAENDERTE ZEILE in
//     der Zustell-Tuer, nicht als Riegel an der Sende-Stelle (**A20**) — also
//     wird zuerst die Zeile gemessen, und als BEZIEHUNG zur Aufgabe, nicht als
//     Vorkommen einzelner Werte (1575f).
//
//  B) DASS DIE SENDE-STELLE SIE WIRKLICH LEBT (Abschnitte 2 und 3). Eine Zeile,
//     die niemand befolgt, ist eine Bitte. Gefahren wird `deliver` mit demselben
//     Draht, den der Hook baut: das Paket geht mit `_ob` hinaus, der Eintrag
//     liegt VOR dem Senden da und traegt DIESELBE Kennung — und geraeumt wird er
//     erst von der Quittung.
//
//  C) DASS DIE OUTBOX NICHT ZUR EWIGEN WIRD (Abschnitt 4). Das ist die andere
//     Richtung derselben Frage, und sie ist der Grund, warum „park einfach nach
//     vorn ziehen" allein falsch waere: eine Gegenseite, die `_ob` gar nicht
//     kennt (Alt-Client), quittiert nie. Der Deckel raeumt dann statt der
//     Quittung. Gemessen mit beiden Enden: bei 7 Durchlaeufen liegt er noch,
//     beim 8. ist er weg.
//
//  D) DASS DIE FLUSH-KETTE ALLE SORTEN KENNT (Abschnitt 5). Es waren zwei
//     Ketten — Mount-Durchgang und Reconnect-Flush —, und sie waren verschieden:
//     die zweite kannte `slot_request`/`slot_response` nicht. Ein solcher
//     Eintrag am Anfang blieb dort auf `ok = false` stehen und blockierte den
//     ganzen Room. Dieselbe Divergenz, die bei den Aufgaben schon einmal
//     aufgeraeumt wurde (**A13**).
//
//  E) DASS DER NACHLIEFERER WIRKLICH NACHLIEFERT (Abschnitt 6). Die
//     Sende-Historie ist nur die halbe Zusage; ohne einen Rebuilder, der sie
//     liest, ist ihr Eintrag totes Gewicht.
//
//  F) DASS DER PRIVACY-SHIELD DEN GEMEINSAMEN BAUPLATZ UEBERLEBT (Abschnitt 7).
//     Die Wire-Form der Einladung wird jetzt an EINER Stelle gebaut, weil der
//     Nachlieferer dieselbe braucht. Zwei Bauplaetze fuer dasselbe Paket liefen
//     auseinander, sobald jemand einen anfasst — und hier waere das teuer: die
//     eine Fassung gaebe Titel und Ort preis, die andere nicht.
//
// WAS DIESER LAUF NICHT DECKT — benannt statt verschwiegen:
//
//  * NO WIRE. Everything here is storage and module level. That something
//    really arrives at the second device is not driven here. That the receiver
//    echoes the receipt at all is driven in section 8 (since 2373b) on the
//    real P2PManager's receiving channel handler — with a stand-in decryption
//    and a recording door, not between two devices.
//  * ER SAGT NICHTS UEBER DIE ZIEL-MENGE. Ein Termin geht weiter an die
//    eingebackenen Geraete-Kennungen; zeigt eine auf ein totes Geraet, erreicht
//    er niemanden. Das ist 1645b und hier weder gemessen noch behoben.
//  * ER SAGT NICHTS UEBER DEN KREIS-CHAT. Dieselbe Luecke steht dort ein
//    drittes Mal (1645c) — hier nur als Gegenprobe benutzt, damit die Zusagen
//    oben nicht bloss heissen, dass die Tabelle ueberall dasselbe sagt.
//
// WIE VERLAESSLICH — gemessen, nicht geschaetzt. Gemessen gegen `faf777a9`
// (origin/main) plus diesen Umbau, hier auf Node v22.22.1.
//
//   heil: 5 von 5 GRUEN
//
// DIE MUTANTEN, je 3 Laeufe, und WO jeder stirbt. Jeder von ihnen dreht GENAU
// EIN Stueck des Umbaus zurueck; M1 bis M4 zusammen sind die alte Termin-Zeile,
// M7 bis M13 die fehlende Verdrahtung darunter. Es steht dabei, an welchem Halt
// jeder faellt: zwei Mutanten am selben Halt liessen den Rest unbelegt.
//
//   M1  `calendar.parkAt` zurueck auf `after-failed-send`
//                          -> ROT 3/3, Abschnitt 1 „dieselbe Haltbarkeit" + Abschnitt 2 „liegt TROTZDEM"
//   M2  `calendar.clearedBy` zurueck auf `own-send-ok`
//                          -> ROT 3/3, Abschnitt 3 „die eigene Quittung raeumt" + Abschnitt 4 Deckel
//   M3  `calendar.sendHistory` zurueck auf `false`
//                          -> ROT 3/3, Abschnitt 2 „steht in der Sende-Historie"
//   M4  `calendar.resend` zurueck auf `flush` (kein Delta-Nachlieferer)
//                          -> ROT 3/3, Abschnitt 1 „samt Sende-Historie und Delta-Nachlieferer"
//   M5  `calendar-revoke` zurueck auf die alte Termin-Form
//                          -> ROT 3/3, Abschnitt 1 „Termin-Absage und Aufgaben-Rueckzug"
//   M6  `task-list-revoke` zurueck auf die alte Termin-Form (1645d)
//                          -> ROT 3/3, Abschnitt 1 „Listen-Rueckzug: dieselbe Haltbarkeit"
//   M7  die Tuer reicht `park` die Kennung NICHT durch (`null` statt `ackFuer`)
//                          -> ROT 3/3, Abschnitt 2 „das gesendete Paket und der Eintrag tragen DIESELBE Kennung"
//   M8  `removeCalendarPendingByAckIds` raeumt nichts mehr
//                          -> ROT 3/3, Abschnitt 3 „die eigene Quittung raeumt den Eintrag"
//   M9  der Flush raeumt wieder auf den Sende-Erfolg hin („gesendet = raus")
//                          -> ROT 3/3, Abschnitt 4 „nach 7 unquittierten Durchlaeufen liegt er noch"
//   M10 der Flush kennt `slot_request`/`slot_response` nicht (die alte Reconnect-Kette)
//                          -> ROT 3/3, Abschnitt 5 „was HINTER ihr liegt auch"
//   M11 der Delta-Nachlieferer wird unter einem anderen Namen registriert
//                          -> ROT 3/3, Abschnitt 6 „ist ein Nachlieferer registriert"
//   M12 `buildCalendarInviteMessage` ignoriert den Privacy-Shield
//                          -> ROT 3/3, Abschnitt 7 „bekommt nur das Zeitfenster"
//   M13 der Empfangs-Zweig von `calendar_invite` echot nicht mehr
//                          -> ROT 3/3, Abschnitt 8 „echot seine Quittung zurueck"
//
//   M14 REINE UMBENENNUNG: `sendPacketAck` heisst ueberall anders
//                          -> GRUEN 3/3, wie es sein muss. Dieser eine wird
//                             gesetzt, um zu sehen, dass er NICHT rot wird: ein
//                             Lauf, der auf einen NAMEN zeigt statt auf eine
//                             Zusicherung, haelt jeden fremden Umbau auf, ohne
//                             dass etwas kaputt ist (1575c). Abschnitt 8 liest
//                             den Namen darum aus der Deklaration der Datei.
//
// ONE MUTANT FOUND A FAULT IN THIS RUN ITSELF, which stays here because it
// shows the kind: M13 first stayed GREEN. Section 8 then read a fixed window
// of 700 characters from the kind's branch, which reached from the
// `calendar_invite` branch into the `calendar_invite_cancel` branch, whose echo
// kept the check green. It was cut at the next branch after that — and since
// 2373b section 8 no longer reads the branch as text at all: it drives it. The
// text form had stayed green when the echo line was commented out (the regex
// found `._ob`, the door's name and 'door-ack' inside the comment, measured
// 1352h). Driven, that mutant is red (2373b), and so are `if (false)` in front
// of the echo and a verdict other than the handler's handed to the door.
//
// Laeuft als:  npx tsx tests/termin-haltbarkeit.smoke.mjs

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
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}
if (typeof globalThis.Event !== "function") {
  globalThis.Event = class Event { constructor(type) { this.type = type; } };
}
globalThis.dispatchEvent = () => true;

const { deliver, DELIVERY_RULES } = await import("../src/app/lib/delivery-pipeline.ts");
const {
  addCalendarPending, loadCalendarPending, removeCalendarPending, removeCalendarPendingByAckIds,
  bumpCalendarPendingAttempts, flushCalendarPendingQueue,
  buildCalendarInviteMessage, registerCalendarContactRebuilders,
} = await import("../src/app/lib/calendar-invitations.ts");
const { recordContactSend, markPacketSent, packetKey, getContactRebuilder } =
  await import("../src/app/lib/contact-delivery.ts");
// 1831: Der Deckel ist ein Spalten-Wert geworden, und er wirft nichts mehr raus.
const { quietAfterFor, tryingEnded, clearedByFor } = await import("../src/app/lib/delivery-pipeline.ts");
const { RESEND_SPACING_MAX_MS } = await import("../src/app/lib/resend-spacing.ts");
const DECKEL = quietAfterFor("calendar");
const { saveCalendarEvents } = await import("../src/app/lib/calendar-events-store.ts");
const { deriveRoomId } = await import("../src/app/auth/share.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`ok: ${msg}`);
  else { failed++; console.log(`FAIL: ${msg}`); }
}

const ICH = "aaaaaaaaaaaaaaaaaaaaaaaa";
// 1817ag: Die Termin-Warteschlange liegt im reisenden Topf und wird je
// ZIEL-GERAET gefuehrt — dafuer muss dieses Geraet wissen, wer es ist. Vorher lag
// sie unter dem rohen Raum-Namen und kam ohne Identitaet aus. Darum raeumt kein
// Fall mehr blank, sondern ueber `frischerSpeicher()`.
function frischerSpeicher() {
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ICH, keyType: "jwk" }));
}
frischerSpeicher();
const BEA = "bbbbbbbbbbbbbbbbbbbbbbbb";
const CEM = "cccccccccccccccccccccccc";

/** Der Termin, um den es geht — so wie ihn `CalendarScreen` dispatcht. */
const TERMIN = {
  id: "ev-1", title: "Zahnarzt", date: "2026-09-10", startTime: "09:00",
  duration: "1h", reminder: "none", color: "purple",
  organizerDeviceId: ICH, address: "Hauptstr. 1", note: "Karte mitnehmen",
  invitees: [{ deviceId: BEA, displayName: "Bea", status: "pending" }],
};

/**
 * Derselbe Draht, den der Hook baut — Bytes und Speicher, sonst nichts. Die
 * Reihenfolge macht die Tuer, nicht er; genau das wird hier gemessen.
 */
function terminDraht(sendResult) {
  const gesendet = [];
  return {
    gesendet,
    send: async (t, ack) => {
      const msg = ack
        ? { ...buildCalendarInviteMessage(TERMIN, t.deviceId, "Ich", ICH), _ob: ack }
        : buildCalendarInviteMessage(TERMIN, t.deviceId, "Ich", ICH);
      gesendet.push({ deviceId: t.deviceId, msg });
      return typeof sendResult === "function" ? sendResult(t) : sendResult;
    },
    park: (t, ack) => {
      const msg = ack
        ? { ...buildCalendarInviteMessage(TERMIN, t.deviceId, "Ich", ICH), _ob: ack }
        : buildCalendarInviteMessage(TERMIN, t.deviceId, "Ich", ICH);
      addCalendarPending(t.roomId, { kind: "invite", eventId: TERMIN.id, invite: msg, ackId: ack ?? undefined });
    },
    note: (t, phase) => {
      if (phase === "queued") recordContactSend(t.roomId, "calendar_invite", TERMIN.id);
      else markPacketSent(packetKey(t.roomId, "calendar_invite", TERMIN.id));
    },
    wake: () => {},
  };
}

// DER ECHTE Paar-Raum, nicht eine nachgebaute Zeichenkette: die Tuer merkt in
// `deriveRoomId(mein, dein)` vor, und ein selbst zusammengesetzter Name faende
// dort nie etwas — die Warteschlange saehe leer aus, obwohl sie voll ist.
const raumVon = (a, b) => deriveRoomId(a, b);
const histVon = (roomId) => {
  try { return JSON.parse(localStorage.getItem(`aregoland_contact_hist_${roomId}`) ?? "null"); }
  catch { return null; }
};

// ── Abschnitt 1: die ZEILE, als Beziehung zur Aufgabe ───────────────────────
//
// Behoben ist der Defekt in der Tabelle der Zustell-Tuer. Gefragt wird darum
// nicht „steht `before-send` irgendwo", sondern die Beziehung: der Termin traegt
// FELD FUER FELD dieselbe Haltbarkeit wie die Aufgabe. Eine Vertauschung der
// beiden Zeilen erfuellt das auch — darum steht die RICHTUNG daneben, und eine
// Gegenprobe auf eine Sorte, die sie NICHT teilt.
{
  const termin = DELIVERY_RULES.calendar.durability;
  const aufgabe = DELIVERY_RULES.task.durability;
  ok(JSON.stringify(termin) === JSON.stringify(aufgabe),
     `Termin und Aufgabe: dieselbe Haltbarkeit (${JSON.stringify(termin)})`);
  ok(termin.parkAt === "before-send" && termin.clearedBy === "ack",
     "und es ist die HALTBARE Form — vorgemerkt vor dem Senden, geraeumt von der Quittung");
  ok(termin.sendHistory === "upfront" && termin.resend === "flush+delta",
     "samt Sende-Historie und Delta-Nachlieferer");

  const absage = DELIVERY_RULES["calendar-revoke"].durability;
  const aufgabenRueckzug = DELIVERY_RULES["task-revoke"].durability;
  ok(JSON.stringify(absage) === JSON.stringify(aufgabenRueckzug),
     `Termin-Absage und Aufgaben-Rueckzug: dieselbe Haltbarkeit (${JSON.stringify(absage)})`);
  ok(absage.parkAt === "before-send" && absage.clearedBy === "ack",
     "eine verlorene Absage laesst einen Termin stehen, der nicht mehr gilt — also haelt sie genauso");

  const listenRueckzug = DELIVERY_RULES["task-list-revoke"].durability;
  ok(JSON.stringify(listenRueckzug) === JSON.stringify(aufgabenRueckzug),
     `Listen-Rueckzug: dieselbe Haltbarkeit wie der Aufgaben-Rueckzug (1645d)`);

  // DIE GEGENPROBE, dass dieser Vergleich ueberhaupt Unterschiede sieht.
  //
  // HIER STAND BIS 1758 DER KREIS-CHAT — er trug die alte Form noch, und genau
  // daran liess sich ablesen, dass „gleich" oben nicht bloss heisst, dass alle
  // Zeilen dasselbe sagen. Der Kreis-Chat traegt jetzt dieselbe Haltbarkeit wie
  // der Termin, also taugt er als Gegenprobe nicht mehr. An seine Stelle tritt
  // der Kreis-BEREICH: er merkt seit 1758 ebenfalls vor dem Senden vor, raeumt
  // seinen Eintrag aber auf den eigenen Sende-Erfolg hin (es gibt fuer ihn
  // keine Empfangs-Quittung, benannte Restflaeche in Card 0.57). Der
  // Unterschied ist damit eine Spalte weiter gerueckt — und das ist der
  // Fortschritt, nicht der Verlust der Gegenprobe.
  // 1758l: der Kreis-Bereich quittiert inzwischen auch; danach stand die
  // Gegenprobe auf dem Familien-Punkt. 1975: auch er wartet auf eine Quittung —
  // KEINE Zeile raeumt mehr ganz auf den eigenen Sende-Erfolg hin. Die
  // Gegenprobe wandert darum eine Spalte weiter, und sie misst weiter eine
  // BEZIEHUNG: der Familien-Punkt raeumt gegenueber einer quittierenden
  // Gegenseite wie der Termin, gegenueber einer alten aber NICHT — der Termin
  // dagegen wartet auf jede. Das ist der Unterschied, der heute besteht, und
  // ohne ihn hiesse das „gleich" oben bloss, dass alle Zeilen dasselbe sagen.
  const punkt = DELIVERY_RULES["family-reward"].durability;
  ok(clearedByFor("family-reward", true) === "ack" && clearedByFor("family-reward", false) === "own-send-ok",
     "der Familien-Punkt entscheidet je Ziel (1975)");
  ok(clearedByFor("calendar", true) === "ack" && clearedByFor("calendar", false) === "ack",
     "Gegenprobe: der Termin wartet auf JEDE Gegenseite — die Tabelle sagt nicht ueberall dasselbe");
  ok(JSON.stringify(punkt) !== JSON.stringify(termin),
     "…und die beiden Haltbarkeits-Spalten sind wirklich verschieden");

  // UND DIE ANDERE RICHTUNG, seit 1758: der Kreis-Chat ist mitgekommen. Ohne
  // diesen Halt bliebe unbemerkt, wenn jemand ihn zurueckdreht — die Gegenprobe
  // oben faende dann weiterhin ihren Unterschied und waere gruen.
  // 1758h: „was raeumt" je Ziel gelesen — gegenueber einem quittierenden
  // Mitglied ist es die Quittung, wie beim Termin.
  const kreis = DELIVERY_RULES["group-message"].durability;
  ok(kreis.parkAt === "before-send" && clearedByFor("group-message", true) === "ack",
     `der Kreis-Chat traegt jetzt dieselbe Haltbarkeits-Form (${kreis.parkAt}/${clearedByFor("group-message", true)})`);
}

// ── Abschnitt 2: gelungener Sende-Aufruf raeumt NICHTS mehr ─────────────────
//
// Der Kern des Befunds. `send()` gibt `true` — und der Eintrag liegt trotzdem
// da, mit derselben Kennung, die im Paket steht.
{
  frischerSpeicher();
  const draht = terminDraht(true);
  const erg = await deliver("calendar", { fromDeviceId: ICH, anchors: [BEA] }, draht);
  const raum = raumVon(ICH, BEA);
  const queue = loadCalendarPending(raum);

  ok(erg.delivered === true, "Vorbedingung: der Sende-Aufruf hat `true` gegeben");
  ok(queue.length === 1, `bei send() === true liegt der Termin TROTZDEM in der Warteschlange (${queue.length})`);
  ok(typeof queue[0]?.ackId === "string" && queue[0].ackId.length > 0,
     `und traegt eine Quittungs-Kennung (${queue[0]?.ackId})`);

  // DIE BEZIEHUNG, die eine reine Vorkommens-Pruefung nicht sieht: das PAKET,
  // das hinausgegangen ist, traegt DIESELBE Kennung wie der Eintrag, der liegen
  // bleibt. Zwei verschiedene waeren beide „vorhanden" und trotzdem wertlos —
  // die zurueckkommende Quittung fuende ihren Eintrag nie.
  ok(draht.gesendet.length === 1 && draht.gesendet[0].msg._ob === queue[0]?.ackId,
     `das gesendete Paket und der Eintrag tragen DIESELBE Kennung (${draht.gesendet[0]?.msg?._ob} / ${queue[0]?.ackId})`);
  ok(queue[0]?.invite?._ob === queue[0]?.ackId,
     "auch das vorgemerkte Paket selbst — sonst ginge beim Nachliefern eine andere Kennung hinaus");

  // Die Sende-Historie, der dritte Riegel.
  const hist = histVon(raum);
  ok(hist?.entries?.some((e) => e.kind === "calendar_invite" && e.domKey === TERMIN.id),
     `der Termin steht in der Sende-Historie (${hist?.entries?.length ?? 0} Eintraege)`);

  // GEGENPROBE, dass dieser Aufbau ein „nichts vorgemerkt" ueberhaupt zeigen
  // koennte.
  //
  // BIS 1758 WAR DAS DIE KREIS-CHAT-ZEILE: sie merkte bei `true` nichts vor.
  // Jetzt merkt jede Zeile vor dem Senden vor, und die Frage ist eine andere
  // geworden — wer nimmt den Eintrag wieder weg? Beim Termin die
  // Empfangs-Quittung (Abschnitt 3), beim Kreis-Bereich der eigene Sende-Erfolg,
  // und zwar durch die TUER selbst. Gefahren wird darum dieselbe Runde mit der
  // Zeile `group-area` und einem Draht, der auch `unpark` anbietet: am Ende
  // liegt NICHTS, obwohl vorher vorgemerkt wurde. Das belegt beides auf einmal —
  // dass die Messung eine leere Warteschlange zeigen kann, und dass die Tuer den
  // Eintrag wirklich selbst wegnimmt (sonst bliebe die Warteschlange ewig voll).
  frischerSpeicher();
  const kreisDraht = terminDraht(true);
  let entparkt = 0;
  kreisDraht.unpark = (t) => { entparkt++; removeCalendarPending(t.roomId, "invite", TERMIN.id); };
  await deliver("group-area", { fromDeviceId: ICH, anchors: [BEA] }, kreisDraht);
  ok(entparkt === 1, `die Tuer nimmt den Eintrag bei gelungenem Senden selbst wieder weg (${entparkt}x)`);
  ok(loadCalendarPending(raumVon(ICH, BEA)).length === 0,
     "Gegenprobe: am Ende liegt nichts — die Warteschlange wird wieder leer");
  ok(kreisDraht.gesendet[0]?.msg?._ob === undefined,
     "Gegenprobe: und ihr Paket traegt gar keine Quittungs-Kennung — die Kennung kommt aus der ZEILE");

  // …und die Gegenrichtung dazu: OHNE `unpark` bliebe genau dieser Eintrag
  // liegen. Ohne sie hiesse die 0 oben vielleicht nur, dass `group-area` gar
  // nicht vormerkt.
  frischerSpeicher();
  await deliver("group-area", { fromDeviceId: ICH, anchors: [BEA] }, terminDraht(true));
  ok(loadCalendarPending(raumVon(ICH, BEA)).length === 1,
     "Gegenprobe zur Gegenprobe: vorgemerkt wird sehr wohl — ohne `unpark` bleibt der Eintrag liegen");
}

// ── Abschnitt 3: die Quittung raeumt, und nur die richtige ──────────────────
{
  frischerSpeicher();
  const draht = terminDraht(true);
  await deliver("calendar", { fromDeviceId: ICH, anchors: [BEA] }, draht);
  const raum = raumVon(ICH, BEA);
  const ackId = loadCalendarPending(raum)[0]?.ackId;

  // Eine FREMDE Kennung raeumt nichts. Ohne diesen Halt hiesse das Leerwerden
  // unten vielleicht nur, dass die Funktion die Warteschlange loescht.
  removeCalendarPendingByAckIds(raum, ["ob-fremd-000000"]);
  ok(loadCalendarPending(raum).length === 1, "eine fremde Quittung raeumt nichts");
  ok(histVon(raum)?.entries?.length === 1, "…und laesst auch die Sende-Historie stehen");

  removeCalendarPendingByAckIds(raum, [ackId]);
  ok(loadCalendarPending(raum).length === 0, "die eigene Quittung raeumt den Eintrag");
  ok((histVon(raum)?.entries?.length ?? 0) === 0,
     "…und im selben Zug die Sende-Historie — bestaetigt heisst: nie wieder nachliefern");
}

// ── Abschnitt 4: die Outbox wird nicht zur ewigen ───────────────────────────
//
// Die andere Richtung. Ein Alt-Client kennt `_ob` nicht und quittiert nie; ohne
// Deckel ginge der Termin bei jedem Verbinden noch einmal hinaus. Gemessen an
// BEIDEN Enden: bei MAX-1 Durchlaeufen wird weiter gesendet, beim MAX-ten hoert
// es auf.
//
// 1831 HAT DAS ANDERE ENDE UMGEDREHT: Bis dahin FLOG der Termin am Deckel aus
// der Warteschlange — still, und der Absender erfuhr es nie (**P16**). Jetzt
// endet nur das Versuchen; der Eintrag bleibt liegen und steht beim Absender
// als „nicht zugestellt". Genau das misst dieser Abschnitt seither: dass nichts
// mehr hinausgeht UND dass der Eintrag noch da ist.
{
  frischerSpeicher();
  const raum = raumVon(ICH, BEA);
  await deliver("calendar", { fromDeviceId: ICH, anchors: [BEA] }, terminDraht(true));
  ok(loadCalendarPending(raum).length === 1, "Vorbedingung: ein Termin liegt vor");

  // Ein Manager, der immer erfolgreich sendet und NIE quittiert.
  let versuche = 0;
  const stummerManager = {
    // 1975: quittungs-faehig, aber sie quittiert nie — genau der Fall, gegen
    // den der Deckel steht.
    peerSupportsPlanAck: () => true,
    sendCalendarInvite: async () => { versuche++; return true; },
    sendCalendarInviteCancel: async () => true,
    sendCalendarRsvp: async () => true,
    sendCalendarProposal: async () => true,
    sendCalendarProposalResponse: async () => true,
    sendSlotRequest: async () => true,
    sendSlotResponse: async () => true,
    sendEventAlternativeProposal: async () => true,
  };

  ok(DECKEL === 8, "Vorbedingung: die Termin-Zeile traegt den Deckel 8");
  // 2148b: the resend door spaces a queue resend (15 s, doubling per
  // unacknowledged run, at most 5 min) — each run here is a later wave, one
  // ceiling after the last. Without that the spacing, not the cap, would stop
  // the second run, and this section would measure the wrong bolt.
  const echteUhr = Date.now;
  let vorlauf = 0;
  const naechsteWelle = async () => {
    vorlauf += RESEND_SPACING_MAX_MS;
    Date.now = () => echteUhr() + vorlauf;
    await flushCalendarPendingQueue(stummerManager, raum);
  };
  for (let i = 1; i < DECKEL; i++) await naechsteWelle();
  ok(loadCalendarPending(raum).length === 1,
     `nach ${DECKEL - 1} unquittierten Durchlaeufen liegt der Termin noch`);
  ok(versuche === DECKEL - 1,
     `Gegenprobe: er ist dabei wirklich jedes Mal losgeschickt worden (${versuche})`);

  await naechsteWelle();
  const amDeckel = loadCalendarPending(raum);
  ok(amDeckel.length === 1,
     `beim ${DECKEL}. bleibt der Termin liegen — er verschwindet nicht mehr still (1831)`);
  ok(tryingEnded(amDeckel[0]?.triesUntil),
     "…aber sein Versuchen ist vorbei: er steht beim Absender als „nicht zugestellt\"");
  ok((histVon(raum)?.entries?.length ?? 0) === 0,
     "…und seine Sende-Historie ist weg — sonst liefe der Delta-Nachlieferer ewig weiter");

  // Und das ist der Punkt, an dem „vorbei" wirklich vorbei ist: der naechste
  // Durchgang schickt NICHTS mehr. Ohne diese Gegenprobe hiesse „liegt noch da"
  // nur, dass niemand aufgeraeumt hat.
  const vorherigeVersuche = versuche;
  await naechsteWelle();
  await naechsteWelle();
  Date.now = echteUhr;
  ok(versuche === vorherigeVersuche,
     `nach dem Deckel geht nichts mehr hinaus (${versuche} Versuche, unveraendert)`);
  ok(loadCalendarPending(raum).length === 1,
     "…und der Termin liegt weiter beim Absender, mit seinem Inhalt");

  // UND DIE GEGENPROBE ZUM DECKEL: ein Eintrag OHNE Quittungs-Kennung (eine
  // RSVP von vor 1740, Vorschlag, Slot-Anfrage) faellt weiter beim ERSTEN Erfolg raus. Ohne sie
  // hiesse die 8 oben vielleicht nur, dass der Flush ueberhaupt irgendwann
  // aufraeumt.
  frischerSpeicher();
  addCalendarPending(raum, {
    kind: "rsvp", eventId: "ev-9",
    rsvp: { _t: "calendar_rsvp", eventId: "ev-9", responderDeviceId: ICH, responderName: "Ich", status: "accepted" },
  });
  await flushCalendarPendingQueue(stummerManager, raum);
  ok(loadCalendarPending(raum).length === 0,
     "Gegenprobe: ein Eintrag ohne Quittungs-Kennung faellt beim ERSTEN Erfolg raus");

  // Und dass der Zaehler wirklich am Eintrag haengt und nicht an einer Variablen
  // im Flush: er ueberlebt das Neuladen aus dem Speicher.
  frischerSpeicher();
  await deliver("calendar", { fromDeviceId: ICH, anchors: [BEA] }, terminDraht(true));
  ok(bumpCalendarPendingAttempts(raum, "invite", TERMIN.id) === 1, "der Zaehler startet bei 1");
  ok(bumpCalendarPendingAttempts(raum, "invite", TERMIN.id) === 2, "…und zaehlt am gespeicherten Eintrag weiter");
  ok(loadCalendarPending(raum)[0]?.attempts === 2, "…und steht wirklich im Speicher");
}

// ── Abschnitt 5: EINE Flush-Kette, die alle Sorten kennt ────────────────────
//
// Es waren zwei, und die Reconnect-Kette kannte `slot_request`/`slot_response`
// nicht: dort blieb ein solcher Eintrag auf `ok = false` stehen und blockierte
// per `break` alles dahinter. Gemessen wird die FOLGE — was hinter dem
// Slot-Eintrag liegt, geht raus.
{
  frischerSpeicher();
  const raum = raumVon(ICH, CEM);
  const geschickt = [];
  const manager = {
    peerSupportsPlanAck: () => true,
    sendSlotRequest: async () => { geschickt.push("slot_request"); return true; },
    sendSlotResponse: async () => { geschickt.push("slot_response"); return true; },
    sendCalendarInvite: async () => { geschickt.push("invite"); return true; },
    sendCalendarInviteCancel: async () => { geschickt.push("invite_cancel"); return true; },
    sendCalendarRsvp: async () => { geschickt.push("rsvp"); return true; },
    sendCalendarProposal: async () => { geschickt.push("proposal"); return true; },
    sendCalendarProposalResponse: async () => { geschickt.push("proposal_response"); return true; },
    sendEventAlternativeProposal: async () => { geschickt.push("alt"); return true; },
  };
  addCalendarPending(raum, {
    kind: "slot_request", requestId: "sr-1",
    request: { _t: "slot_request", requestId: "sr-1", requesterDeviceId: ICH, requesterName: "Ich", candidates: [] },
  });
  addCalendarPending(raum, {
    kind: "rsvp", eventId: "ev-2",
    rsvp: { _t: "calendar_rsvp", eventId: "ev-2", responderDeviceId: ICH, responderName: "Ich", status: "accepted" },
  });
  await flushCalendarPendingQueue(manager, raum);
  ok(geschickt.includes("slot_request"), "die Slot-Anfrage wird ueberhaupt geschickt");
  ok(geschickt.includes("rsvp"),
     `und was HINTER ihr liegt auch — sie blockiert den Room nicht mehr (${geschickt.join(",")})`);
  ok(loadCalendarPending(raum).length === 0, "die Warteschlange ist danach leer");
}

// ── Abschnitt 6: der Delta-Nachlieferer liefert wirklich nach ───────────────
//
// Die Sende-Historie ist die halbe Zusage; ohne einen Rebuilder, der sie liest,
// ist ihr Eintrag totes Gewicht („ohne Rebuilder = queue-gedeckt").
{
  frischerSpeicher();
  const nachgeliefert = [];
  registerCalendarContactRebuilders({
    sendCalendarInvite: async (_r, msg) => { nachgeliefert.push(msg); return true; },
  });
  const rebuilder = getContactRebuilder("calendar_invite");
  ok(typeof rebuilder === "function", "fuer die Termin-Einladung ist ein Nachlieferer registriert");
  ok(getContactRebuilder("calendar_invite_cancel") === null,
     "…und fuer die Absage bewusst KEINER — nach dem Loeschen fehlt der Termin, aus dem sie sich bauen liesse");

  // Eigene Identitaet + Termin-Stand, aus dem rekonstruiert wird.
  //
  // EIGENE TERMIN-KENNUNG, und das ist kein Kosmetik-Griff: die Resend-Drossel
  // (`markPacketSent`/`wasRecentlySent`) lebt im Modul-Speicher und ueberlebt
  // `store.clear()`. Mit `ev-1` antwortete der Nachlieferer `'sent'`, OHNE etwas
  // zu schicken — die Marke aus Abschnitt 2 stand noch. Das Gruen haette dann
  // die Drossel gemessen und nicht den Nachlieferer.
  const NACHTERMIN = { ...TERMIN, id: "ev-6", title: "Sehtest" };
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ICH, displayName: "Ich" }));
  saveCalendarEvents([NACHTERMIN]);

  ok(await rebuilder(raumVon(ICH, BEA), NACHTERMIN.id, BEA, {}) === "sent",
     "der Eingeladene bekommt den Termin nachgeliefert");
  ok(nachgeliefert.length === 1 && nachgeliefert[0].eventId === NACHTERMIN.id && nachgeliefert[0].title === "Sehtest",
     `und zwar aus dem AKTUELLEN Stand rekonstruiert (${nachgeliefert[0]?.title})`);

  // 'gone' statt 'sent' in beiden Richtungen — jede fuer sich, sonst hiesse ein
  // 'gone' nur, dass irgendetwas fehlt.
  ok(await rebuilder(raumVon(ICH, CEM), NACHTERMIN.id, CEM, {}) === "gone",
     "wer nicht (mehr) eingeladen ist, bekommt nichts nachgeliefert");
  ok(await rebuilder(raumVon(ICH, BEA), "ev-weg", BEA, {}) === "gone",
     "und ein geloeschter Termin liefert gar nichts nach");
  ok(nachgeliefert.length === 1, "Gegenprobe: in beiden Faellen ist wirklich nichts hinausgegangen");
}

// ── Abschnitt 7: EIN Bauplatz fuer die Wire-Form, Privacy-Shield inbegriffen ─
//
// Die Form steht jetzt an einer Stelle, weil Sende-Weg und Nachlieferer dieselbe
// brauchen. Gemessen wird, dass der Shield sie ueberlebt hat — als BEZIEHUNG
// zwischen zwei Empfaengern desselben Termins, nicht als Vorkommen.
{
  const geschirmt = { ...TERMIN, shielded: true, shieldedRecipients: [BEA] };
  const fuerBea = buildCalendarInviteMessage(geschirmt, BEA, "Ich", ICH);
  const fuerCem = buildCalendarInviteMessage(geschirmt, CEM, "Ich", ICH);

  ok(fuerBea.title === "Zahnarzt" && fuerBea.address === "Hauptstr. 1" && !fuerBea.blocked,
     "wer auf der Liste steht, bekommt den vollen Termin");
  ok(fuerCem.blocked === true && fuerCem.title === "" && fuerCem.address === undefined && fuerCem.note === undefined,
     "wer nicht darauf steht, bekommt nur das Zeitfenster — kein Titel, kein Ort, keine Notiz");
  ok(fuerBea.date === fuerCem.date && fuerBea.startTime === fuerCem.startTime,
     "Gegenprobe: das Zeitfenster ist bei beiden dasselbe — es wird nicht einfach alles geleert");

  // Und ohne Shield bekommen beide dasselbe. Ohne diesen Halt hiesse der
  // Unterschied oben vielleicht nur, dass die Funktion je Empfaenger etwas
  // anderes baut.
  const offenBea = buildCalendarInviteMessage(TERMIN, BEA, "Ich", ICH);
  const offenCem = buildCalendarInviteMessage(TERMIN, CEM, "Ich", ICH);
  ok(JSON.stringify(offenBea) === JSON.stringify(offenCem),
     "ohne Shield bauen beide Empfaenger dasselbe Paket");
}

// ── Section 8: the receiver echoes the receipt back — driven ───────────────
//
// Without the echo everything above is a queue that only empties at the cap.
// The echo sits in the receiving branch of the P2P manager. Since 2373b it is
// DRIVEN: the real P2PManager binds a fake data channel (its own
// `bindChannel`), decryption is stood in for (the frame is its own plaintext),
// and a frame of each kind is handed to the channel's real `onmessage`. What
// reaches the receipt door is the measurement. Every handler on the manager
// answers with one marker verdict, so the check also sees that the door gets
// the HANDLER's verdict (1844), not a verdict of its own.
//
// The name of the door is read from its declaration in the file (1575c): a
// pure rename must not turn this run red (M14).
{
  const { readFileSync } = await import("node:fs");
  const quelle = readFileSync(new URL("../src/app/lib/p2p-manager.ts", import.meta.url), "utf8");
  const wegName = quelle.match(/private\s+(\w+)\(\s*\n\s*roomId: string,\s*\n\s*ids: string\[\],/)?.[1];
  ok(typeof wegName === "string", `stage: the receipt door is found by its declaration (${wegName})`);
  const { P2PManager } = await import("../src/app/lib/p2p-manager.ts");

  const RAUM = deriveRoomId(ICH, BEA);
  const URTEIL = { filed: "marker-verdict" };
  /**
   * Hand one frame of this kind to the real receiving handler. Returns what
   * reached the door, and which handlers the frame reached.
   */
  const empfange = async (sorte) => {
    const m = new P2PManager();
    const tuer = [];
    const handler = [];
    for (const k of Object.keys(m)) {
      if (k.endsWith("Cb")) m[k] = (...args) => { handler.push(k); return URTEIL; };
    }
    if (wegName) m[wegName] = (...args) => { tuer.push(args); };
    m.decryptForConn = async (_c, data) => ({ text: data, innerMsg: { t: JSON.parse(data)._t } });
    const conn = { roomId: RAUM, sessionKey: {}, signalSession: null };
    const kanal = {};
    m.bindChannel(conn, kanal);
    await kanal.onmessage?.({ data: JSON.stringify({ _t: sorte, _ob: `ob-${sorte}` }) });
    await new Promise((r) => setImmediate(r));
    return { tuer, handler };
  };
  /** Did the branch of this kind hand ITS `_ob`, with the handler's verdict, to the door as a packet receipt? */
  const echot = ({ tuer }, sorte) => tuer.length === 1 && tuer[0][0] === RAUM && tuer[0][1]?.length === 1
    && tuer[0][1][0] === `ob-${sorte}` && tuer[0][2] === URTEIL && tuer[0][3] === "door-ack";

  for (const sorte of ["calendar_invite", "calendar_invite_cancel", "calendar_rsvp", "task_list_invite_revoke"]) {
    const r = await empfange(sorte);
    ok(r.handler.length > 0, `counter-probe: a '${sorte}' frame reaches its handler (${r.handler.join(", ") || "none"})`);
    ok(echot(r, sorte), `the receiving branch of '${sorte}' echoes its receipt back (door got ${JSON.stringify(r.tuer)})`);
  }
  // 1975: the appointment wish echoes too now. The counter-probe that this
  // is not true of EVERYTHING stands on a kind that really has no receipt:
  // the pocket-money booking.
  for (const sorte of ["calendar_proposal", "calendar_proposal_response", "slot_request", "slot_response",
                       "event_alternative_proposal", "family_reward", "task_approval_report", "task_approval_decision"]) {
    const r = await empfange(sorte);
    ok(echot(r, sorte), `1975: the receiving branch of '${sorte}' echoes its receipt back (door got ${JSON.stringify(r.tuer)})`);
  }
  const ohne = await empfange("pocket_money_entry");
  ok(ohne.handler.length > 0 && ohne.tuer.length === 0,
     `counter-probe: a kind without a receipt reaches its handler but NOT the door (${ohne.tuer.length} door call(s))`);
  const erfunden = await empfange("gibt_es_nicht");
  ok(erfunden.tuer.length === 0, "counter-probe: an invented kind reaches no door");
}

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
