// Fragen statt neu senden (Deckblatt 1816, Card 0.69).
//
// DER BEFUND, DEN DIESER LAUF FESTNAGELT. Ein Geraet, das nach einer Pause
// wieder verbindet, schickte seine Warteschlange blind hinterher — auch das, was
// die Gegenseite laengst hatte (die Leitung riss, bevor die Quittung ankam).
// Doppel beim Menschen gab es dabei
// nie (Pruefer, 1801s §1), aber jede Wiederholung kostet die ganze Nutzlast noch
// einmal: damals 2,77 Byte auf der Leitung je Byte (1801s §3), seit dem schlanken
// Umschlag (Card 0.70) rund 1,01. Jetzt fragt die
// Warteschlange vorher, und die Gegenseite antwortet mit genau der Quittung, die
// das Nachsenden bei ihr ausgeloest haette.
//
// WAS DIESER LAUF PRUEFT, in neun Teilen:
//
//  1) DIE SPALTE ALS BEZIEHUNG. `ask` ist eine Pflichtspalte der Zustell-Tuer.
//     Gemessen wird nicht, WELCHE Sorten fragen, sondern dass „fragt“ und „hat
//     einen Quittungs-Weg“ zusammenfallen: eine Sorte ohne Quittung haette
//     nichts, woraus die Gegenseite antworten koennte, und eine Sorte mit
//     Quittung ohne Frage waere ein Loch ohne Grund. Dazu, dass `by` zur
//     Kennung passt, auf die die Sorte quittiert.
//
//  2) DIE SPALTE ENTSCHEIDET, NICHT DIE QUELLE. Die Warteschlangen melden jeden
//     wartenden Eintrag mit seiner Sorte; gefragt wird, was die Zeile sagt.
//     Gegenprobe zur Laufzeit: dreht man die Zeile der Kreis-Nachricht auf
//     „fragt“, wird ihr Eintrag gefragt — also misst der Lauf die Spalte und
//     nicht eine Liste, die zufaellig dasselbe sagt. Eintraege ohne Zeile
//     (Aufgaben-Status, Termin-Antwort) werden nie gefragt.
//
//  3) DIE ANTWORT SAGT NUR, WONACH GEFRAGT WURDE. Eine TEILMENGE der Frage,
//     allein aus dem Quittungs-Gedaechtnis dieses Raums; mit Kappe, fester
//     30-Tage-Frist (**R6**) und einer Drossel beim Antworten.
//
//  4) DIE ANTWORT HAENGT NICHT AM VERLAUF (**P9**). Was dort steht, aber nie
//     quittiert wurde, heisst „fehlt“; was quittiert und dann geloescht wurde,
//     heisst weiter „quittiert“ — auch nach dem Leeren des Chats. Die erste
//     Fassung antwortete aus dem Verlauf und war damit ein Orakel ueber
//     Loeschen und Kind-Konten (Sicherheits-Pruefung in 1816).
//
//  5) DER ABSENDER RAEUMT NUR, WONACH ER GEFRAGT HAT (**S17**). Eine Antwort mit
//     einer ungefragten Kennung, einer fremden Frage-Kennung oder aus einem
//     anderen Raum raeumt nichts.
//
//  6) UND ES WIRD WIRKLICH NICHT NACHGESENDET. Der ECHTE Aufgaben-Flush laeuft
//     nach der Antwort: was „liegt dort schon“ war, geht nicht mehr raus, was
//     fehlt, geht raus. Gegenprobe: ohne Antwort (Uhr abgelaufen) geht alles
//     raus wie vor 1816 (**S10**).
//
//  7) EINE FRAGE JE RAUM, UND NICHT DIESELBE ZWEIMAL. Zwei Nachsende-Wege
//     zugleich stellen EINE Frage; nach derselben Kennung wird erst nach
//     `ASK_REPEAT_MS` wieder gefragt. Dazu (7b) die Befunde der
//     Korrektheits-Pruefung: auf einer frischen Leitung wird auf die Faehigkeit
//     gewartet; eine nicht hinausgegangene Frage sperrt nichts; ein haengendes
//     Raeumen haelt nach der Frist keinen Nachsende-Weg an.
//
//  8) DIE NACHSENDE-WEGE IM HOOK: beide fragen VOR dem Lesen, und beide
//     Text-Wege setzen die Resend-Drossel VOR dem Senden (sonst liefen Flush
//     und Delta-Antwort nach derselben Antwort beide los).
//
//  9) DIE SONDE sieht die Frage — und nur, wenn sie an ist.
//
// WAS DIESER LAUF NICHT DECKT — benannt statt verschwiegen:
//
//  * KEINE LEITUNG. Frage und Antwort gehen hier nicht ueber einen Datenkanal;
//    der Empfangs-Zweig im `P2PManager` (Faehigkeit im Handshake, Riegel gegen
//    Blockierte, die Antwort aus dem Gedaechtnis) ist in
//    `tests/delivery-ask-wire.spec.ts` gefahren, zwischen zwei echten Geraeten.
//  * DER TEXT-/DATEI-FLUSH IM HOOK. `flushPending` in `use-p2p-handlers.ts`
//    laeuft in Node nicht; Abschnitt 8 prueft am Quelltext die Reihenfolge. Der
//    Aufgaben-Flush (Abschnitt 6) ist dieselbe Frage ueber denselben Weg und wird
//    ECHT gefahren. Dass eine Text-/Datei-Quittung erst NACH dem Empfangs-Handler
//    ins Gedaechtnis geht, sitzt im `P2PManager` und ist nur ueber die Leitung zu
//    sehen (dort gefahren).
//
// Laeuft als:  npx tsx tests/delivery-ask.smoke.mjs

// ── Browser-Ersatz: localStorage (mit Object.keys) + IndexedDB ────────────────
const store = new Map();
const lsBase = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.localStorage = new Proxy(lsBase, {
  ownKeys: () => Array.from(store.keys()),
  getOwnPropertyDescriptor: (t, k) =>
    store.has(k) ? { enumerable: true, configurable: true, value: store.get(k) } : Object.getOwnPropertyDescriptor(t, k),
});
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}

// IndexedDB-Eigenbau — dasselbe Muster wie `chat-media-mirror.smoke.mjs`
// (**A13**), damit die Datei-Warteschlange (`loadPendingFiles`) als Quelle
// laeuft, statt an einem fehlenden `indexedDB` zu werfen.
const rows = new Map();
const idbStore = {
  put: (v) => { rows.set(v.id, v); return {}; },
  get: (k) => { const r = {}; queueMicrotask(() => { r.result = rows.get(k); r.onsuccess?.(); }); return r; },
  getKey: (k) => { const r = {}; queueMicrotask(() => { r.result = rows.has(k) ? k : undefined; r.onsuccess?.(); }); return r; },
  delete: (k) => { rows.delete(k); return {}; },
  indexNames: { contains: () => true },
  createIndex: () => {},
  index: () => ({ openKeyCursor: () => ({}), openCursor: () => ({}) }),
};
globalThis.indexedDB = {
  open: () => {
    const req = {};
    queueMicrotask(() => {
      req.result = {
        objectStoreNames: { contains: () => false },
        createObjectStore: () => idbStore,
        transaction: () => { const tx = { objectStore: () => idbStore }; queueMicrotask(() => tx.oncomplete?.()); return tx; },
        onversionchange: null,
      };
      req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};
globalThis.IDBKeyRange = { bound: (lower, upper) => ({ lower, upper }) };

const ME = "dev-me-000000000000";
const PEER = "dev-peer-00000000000";
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ME }));

const { DELIVERY_RULES, waitsForReceipt } = await import("../src/app/lib/delivery-pipeline.ts");
const { deriveRoomId } = await import("../src/app/auth/share.ts");
const ask = await import("../src/app/lib/delivery-ask.ts");
const cd = await import("../src/app/lib/contact-delivery.ts");
const tasks = await import("../src/app/lib/task-invitations.ts");
const cal = await import("../src/app/lib/calendar-invitations.ts");
const chats = await import("../src/app/lib/chats.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const ROOM = deriveRoomId(ME, PEER);
const SORTEN = Object.keys(DELIVERY_RULES);

// ── Abschnitt 1: die Spalte als Beziehung ─────────────────────────────────────
{
  const fragen = SORTEN.filter((s) => DELIVERY_RULES[s].ask.asks === "before-resend");
  const nicht = SORTEN.filter((s) => DELIVERY_RULES[s].ask.asks === "never");
  // Anker: beide Antworten kommen vor — sonst waere jede Beziehung unten leer wahr.
  ok(fragen.length >= 1 && nicht.length >= 1,
    `Vorbedingung: es gibt Zeilen, die fragen (${fragen.length}), und Zeilen, die es nicht tun (${nicht.length})`);
  ok(fragen.length + nicht.length === SORTEN.length, "jede Zeile beantwortet die Spalte mit einem der beiden Werte");

  let passt = 0;
  for (const s of SORTEN) {
    const r = DELIVERY_RULES[s];
    // 1758h: „hat einen Quittungs-Weg" heisst, fuer IRGENDEIN Ziel raeumt die
    // Quittung — eine Zeile auf `ack-if-acknowledged` fragt ihre quittierenden
    // Gegenseiten, und nur die antworten.
    const quittiert = waitsForReceipt(s);
    const fragt = r.ask.asks === "before-resend";
    if (quittiert === fragt) passt++;
    else console.error(`  ${s}: quittiert=${quittiert}, fragt=${fragt}`);
  }
  ok(passt === SORTEN.length,
    `„fragt“ und „hat einen Quittungs-Weg“ fallen zusammen (${passt} von ${SORTEN.length} Zeilen)`);

  // `by` passt zur Kennung, auf die die Sorte quittiert: Text und Datei auf ihre
  // msgId (`msg_ack`), alles andere auf die Kennung der Tuer (`pkt_ack`). Text
  // und Datei sind die beiden Sorten, deren Aufrufer der Tuer eine eigene
  // Quittungs-Kennung mitgeben (`receiptId`) — die Zuordnung ist also die
  // Zusage, nicht ein beilaeufiger Name.
  // 1758: Kreis-Nachricht und Kreis-Datei sind dazugekommen — sie quittieren
  // seither ueber DENSELBEN `msg_ack`-Kanal wie ihre 1:1-Geschwister, also
  // fragen sie auch unter derselben Kennung. Die Zuordnung ist damit nicht „vier
  // Sondernamen", sondern eine Regel: wer auf seine msgId quittiert, fragt auf
  // seine msgId.
  const AUF_MSG_ID = ["message", "file", "group-message", "group-file"];
  for (const k of AUF_MSG_ID) {
    ok(DELIVERY_RULES[k].ask.by === "message-ack",
      `${k} fragt unter seiner msgId — die Antwort ersetzt \`msg_ack\``);
  }
  const tuer = fragen.filter((s) => !AUF_MSG_ID.includes(s));
  ok(tuer.length >= 1 && tuer.every((s) => DELIVERY_RULES[s].ask.by === "door-ack"),
    `die uebrigen fragenden Sorten fragen unter der Kennung der Tuer (${tuer.length})`);
}

// ── Abschnitt 2: die Spalte entscheidet, nicht die Quelle ─────────────────────
{
  // Text: ein 1:1-Eintrag und ein Kreis-Eintrag in derselben Warteschlange.
  chats.savePendingMessage(ROOM, "m-1to1", "hallo");
  chats.savePendingMessage(ROOM, "m-kreis", "hallo kreis", "group-1");
  // Aufgaben: eine Einladung (Zeile `task`), ein Status (seit 1874 Zeile
  // `task-status`, mit Quittungs-Kennung), ein Listen-Rueckzug (Zeile
  // `task-list-revoke`) und eine Belohnung ohne Quittungs-Kennung.
  tasks.addTaskPending(ROOM, { kind: "task_invite", taskId: "t1", msg: { _t: "task_invite", taskId: "t1" }, ackId: "ob-t1" });
  tasks.addTaskPending(ROOM, { kind: "task_status_update", taskId: "t2", msg: { _t: "task_status_update", taskId: "t2" }, ackId: "ob-t2" });
  tasks.addTaskPending(ROOM, { kind: "task_list_invite_revoke", listId: "l1", msg: { _t: "task_list_invite_revoke", listId: "l1" }, ackId: "ob-l1" });
  // 1975: der Familien-Punkt fragt jetzt auch — MIT Kennung eingereiht, wie die
  // sieben Sorten neben ihm. Ein Eintrag OHNE Kennung bleibt trotzdem stumm,
  // und genau das misst der Halt weiter unten (Bestand vor 1975, **S15**).
  tasks.addTaskPending(ROOM, { kind: "family_reward", msg: { _t: "family_reward", award: { id: "aw1" } }, ackId: "ob-fr1" });
  tasks.addTaskPending(ROOM, { kind: "task_approval_report", taskId: "t9", msg: { _t: "task_approval_report", taskId: "t9" } });
  // Termine: Einladung (Zeile `calendar`), Absage (Zeile `calendar-revoke`),
  // Antwort (Zeile `calendar-rsvp`, seit 1740 quittiert) und Termin-Wunsch
  // (Zeile `calendar-proposal` — die `asks: "never"` sagt).
  cal.addCalendarPending(ROOM, { kind: "invite", eventId: "e1", invite: { _t: "calendar_invite", eventId: "e1" }, ackId: "ob-e1" });
  cal.addCalendarPending(ROOM, { kind: "invite_cancel", eventId: "e2", cancel: { _t: "calendar_invite_cancel", eventId: "e2" }, ackId: "ob-e2" });
  cal.addCalendarPending(ROOM, { kind: "rsvp", eventId: "e3", rsvp: { _t: "calendar_rsvp", eventId: "e3" }, ackId: "ob-e3" });
  cal.addCalendarPending(ROOM, { kind: "proposal", proposalId: "p4", proposal: { _t: "calendar_proposal", proposalId: "p4" }, ackId: "ob-p4" });
  // Dateien liegen in IndexedDB; die Quelle dafuer faehrt Abschnitt 4 im
  // Verlauf. Hier eine eigene Quelle mit BEIDEN Datei-Sorten, damit auch die
  // Kreis-Datei an der Spalte gemessen wird.
  ask.registerAskSource("test-dateien", () => [
    { kind: "file", id: "f-1to1" },
    { kind: "group-file", id: "f-kreis" },
  ]);

  const items = await ask.collectAskItems(ROOM);
  const got = new Map(items.map((i) => [i.id, i.k]));
  ok(got.size > 0, `Vorbedingung: es wird ueberhaupt gefragt (${got.size})`);
  ok(got.get("m-1to1") === "msg", "1:1-Text wird gefragt, unter `msg`");
  ok(got.get("f-1to1") === "msg", "1:1-Datei wird gefragt, unter `msg`");
  ok(got.get("ob-t1") === "pkt" && got.get("ob-l1") === "pkt", "Aufgaben-Einladung und Listen-Rueckzug werden gefragt, unter `pkt`");
  ok(got.get("ob-e1") === "pkt" && got.get("ob-e2") === "pkt", "Termin-Einladung und -Absage werden gefragt, unter `pkt`");
  // 1758: Kreis-Nachricht und Kreis-Datei WERDEN jetzt gefragt — bis dahin
  // nicht, weil es fuer sie gar keine Quittung gab. Hier haengt am meisten dran:
  // eine unnoetig nachgesendete Kreis-Datei ueebertraegt das ganze Foto noch
  // einmal, und zwar je Mitglied.
  ok(got.get("m-kreis") === "msg" && got.get("f-kreis") === "msg",
    "Kreis-Nachricht und Kreis-Datei werden gefragt, unter `msg`");
  // Und die Gegenprobe, dass diese Quelle ein Nein ueberhaupt zeigen koennte.
  // 1758l: der Kreis-Bereich hat seither eine Quittung und wird unter `pkt`
  // gefragt; das Nein zeigte danach der Familien-Punkt. 1975: auch er fragt —
  // uebrig sind die drei Zeilen, die GAR NICHT warten (`parkAt: "none"`), und
  // die sind das Nein, das diese Spalte noch kennt. Die Quelle gilt nur fuer
  // diesen Raum, damit sie die Zaehlungen weiter unten nicht mitzaehlt.
  ask.registerAskSource("test-bereich", (r) => r === ROOM ? [{ kind: "group-area", id: "a-kreis" }, { kind: "call", id: "ruf-kreis" }] : []);
  const nochmal = new Map((await ask.collectAskItems(ROOM)).map((i) => [i.id, i.k]));
  ok(nochmal.get("a-kreis") === "pkt", "Kreis-Bereich wird gefragt, unter `pkt` (1758l)");
  ok(!nochmal.has("ruf-kreis"),
    "Gegenprobe: der Anruf wird NICHT gefragt — seine Zeile sagt nein");
  // 1874: ALLE HABEN EINE ZEILE. 1975: alle acht ohne Quittungs-Weg haben jetzt
  // einen, also fragen sie mit — der Termin-Wunsch und der Familien-Punkt sind
  // die zwei, die hier eingereiht sind.
  ok(got.get("ob-t2") === "pkt",
    "der Aufgaben-Status wird gefragt — seine Zeile raeumt ueber die Quittung");
  ok(got.get("ob-e3") === "pkt",
    "die Termin-Antwort wird gefragt — ihre Zeile raeumt seit 1740 ueber die Quittung");
  ok(got.get("ob-p4") === "pkt",
    "der Termin-Wunsch wird gefragt — seit 1975 raeumt auch ihn die Quittung");
  ok(got.get("ob-fr1") === "pkt",
    "der Familien-Punkt wird gefragt — seit 1975 raeumt auch ihn die Quittung");
  // UND DIE GEGENRICHTUNG, damit „fragt" nicht bloss heisst, dass die Quelle
  // alles meldet: ein Eintrag OHNE Quittungs-Kennung wird nicht gefragt. Das
  // ist der Bestand von vor 1975 (**S15**) — er geht weiter hinaus und wird vom
  // Sende-Erfolg geraeumt, aber gefragt werden kann nach ihm nicht.
  ok(![...got.keys()].some((id) => id.startsWith("t9")) && got.size === items.length,
    "Gegenprobe: ein Eintrag ohne Quittungs-Kennung wird nicht gefragt (Bestand vor 1975)");
  ok(items.length === got.size, "jede Kennung steht nur einmal in der Frage");

  // Gegenprobe zur Laufzeit: die Zeile umdrehen. Wird der Kreis-Eintrag dann
  // gefragt, entscheidet wirklich die Spalte — nicht eine Liste daneben, die
  // zufaellig dasselbe sagt.
  const vorher = DELIVERY_RULES["group-message"].ask;
  DELIVERY_RULES["group-message"].ask = { asks: "before-resend", by: "message-ack" };
  try {
    const dreh = await ask.collectAskItems(ROOM);
    ok(dreh.some((i) => i.id === "m-kreis"), "Gegenprobe: dreht man die Kreis-Zeile auf „fragt“, wird ihr Eintrag gefragt");
  } finally {
    DELIVERY_RULES["group-message"].ask = vorher;
  }
  ask.registerAskSource("test-dateien", () => []);
}

// ── Abschnitt 3: die Antwort sagt nur, wonach gefragt wurde ────────────────────
{
  cd.recordIssuedAcks(ROOM, ["ob-t1", "m-a"]);
  ok(cd.hasIssuedAck(ROOM, "ob-t1") && cd.hasIssuedAck(ROOM, "m-a"),
    "Vorbedingung: das Quittungs-Gedaechtnis traegt beide ausgestellten Quittungen (Tuer und Text)");
  const frage = [
    { k: "pkt", id: "ob-t1" },
    { k: "pkt", id: "ob-nie" },
    { k: "msg", id: "m-a" },
    { k: "msg", id: "m-b" },
  ];
  const have = cd.answerHaveItems(ROOM, frage);
  ok(have.includes("ob-t1") && have.includes("m-a"), "gemeldet wird, was hier schon quittiert ist — Tuer-Kennung wie Text");
  ok(!have.includes("ob-nie") && !have.includes("m-b"), "nicht gemeldet wird, was hier nicht quittiert ist");
  ok(have.every((id) => frage.some((f) => f.id === id)), "die Antwort ist eine Teilmenge der Frage");

  // Das Gedaechtnis gilt je RAUM: eine Quittung an einen anderen Absender
  // beantwortet nicht die Frage dieses.
  const ANDERER = deriveRoomId(ME, "dev-other-000000000");
  cd.recordIssuedAcks(ANDERER, ["ob-anderswo"]);
  ok(cd.answerHaveItems(ROOM, [{ k: "pkt", id: "ob-anderswo" }]).length === 0,
    "eine Quittung aus einem anderen Raum beantwortet diese Frage nicht");

  // Die Frage wird nur in ihrer Form gelesen.
  const gelesen = cd.parseHaveItems([
    { k: "msg", id: "gut" },
    { k: "file", id: "alte-sorte" },
    { k: "sonstwas", id: "falsche-sorte" },
    { k: "pkt", id: "" },
    { k: "pkt", id: "x".repeat(500) },
    { k: "msg", id: "gut" },
    "kein-objekt",
  ]);
  ok(gelesen.length === 1 && gelesen[0].id === "gut", "eine fremde Form ist keine Frage (falsche Sorte, leere/ueberlange Kennung, Doppel)");
  const flut = cd.parseHaveItems(Array.from({ length: cd.ASK_MAX_ITEMS + 50 }, (_, i) => ({ k: "pkt", id: `id-${i}` })));
  ok(flut.length === cd.ASK_MAX_ITEMS, `gelesen werden hoechstens ${cd.ASK_MAX_ITEMS} Eintraege`);

  // Das Gedaechtnis hat eine Kappe (die neuesten bleiben) und gilt nur fuer
  // Paar-Raeume.
  const KAPPE = deriveRoomId(ME, "dev-kappe-000000000");
  cd.recordIssuedAcks(KAPPE, Array.from({ length: 250 }, (_, i) => `k-${i}`));
  ok(!cd.hasIssuedAck(KAPPE, "k-0") && cd.hasIssuedAck(KAPPE, "k-249"), "das Gedaechtnis kappt: die aeltesten fallen heraus, die neuesten bleiben");
  cd.recordIssuedAcks("group-raum", ["g-1"]);
  ok(!cd.hasIssuedAck("group-raum", "g-1"), "ein Nicht-Paar-Raum hat kein Gedaechtnis");

  // Die feste Frist (**R6**): nach 30 Tagen faellt ein Eintrag heraus — fuer
  // jeden gleich. Gegenprobe knapp davor: er steht noch.
  const FRIST = deriveRoomId(ME, "dev-frist-000000000");
  cd.recordIssuedAcks(FRIST, ["alt-1"]);
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + 29 * 24 * 60 * 60 * 1000;
    ok(cd.hasIssuedAck(FRIST, "alt-1"), "Gegenprobe: nach 29 Tagen steht der Eintrag noch");
    Date.now = () => realNow() + 31 * 24 * 60 * 60 * 1000;
    ok(!cd.hasIssuedAck(FRIST, "alt-1"), "nach 31 Tagen ist er weg — die Frist ist fest, nicht an eine Handlung gebunden");
  } finally {
    Date.now = realNow;
  }

  // Die Drossel beim Antworten: eine Frage-Serie bekommt keine Antwort-Serie.
  const DROSSEL = deriveRoomId(ME, "dev-drossel-0000000");
  ok(cd.shouldAnswerHaveRequest(DROSSEL) === true, "Gegenprobe: die erste Frage wird beantwortet");
  ok(cd.shouldAnswerHaveRequest(DROSSEL) === false, "die zweite im selben Moment nicht");
}

// ── Abschnitt 4: die Antwort haengt NICHT am Verlauf (P9) ──────────────────────
//
// Die erste Fassung antwortete fuer Text und Datei aus dem Verlauf. Die
// Sicherheits-Pruefung hat gezeigt, was das verraet: ein Kontakt konnte jederzeit
// fragen, ob seine Nachricht noch dasteht (geloescht? Chat geleert?), und ein
// Fremder erkannte ein Kind-Konto daran, dass seine Nachricht dort nicht in den
// Verlauf, sondern zum Verwalter geht — quittiert wird in beiden Faellen. Hier
// stehen beide Richtungen: was im Verlauf steht, aber nie quittiert wurde, heisst
// „fehlt"; was quittiert wurde, aber nicht (mehr) im Verlauf steht, heisst
// „quittiert". Die Antwort sagt also genau, was die Quittung gesagt hat.
{
  localStorage.setItem(`aregoland_msg_${ROOM}`, JSON.stringify([
    { id: "h-nur-im-verlauf", text: "hi", sender: "them", timestamp: "1", status: "delivered", type: "text" },
  ]));
  cd.recordIssuedAcks(ROOM, ["h-quittiert-dann-geloescht"]);
  const have = new Set(cd.answerHaveItems(ROOM, [
    { k: "msg", id: "h-nur-im-verlauf" },
    { k: "msg", id: "h-quittiert-dann-geloescht" },
  ]));
  ok(!have.has("h-nur-im-verlauf"), "was im Verlauf steht, aber nie quittiert wurde: „fehlt“ — der Verlauf wird nicht gefragt");
  ok(have.has("h-quittiert-dann-geloescht"), "was quittiert wurde und nicht mehr im Verlauf steht: weiter „quittiert“ — ein Loeschen veraendert die Antwort nicht");
  // Ein Loeschen oder Chat-Leeren fasst das Gedaechtnis nicht an: gemessen an
  // der Stelle, die den Chat leert.
  chats.clearChatLocal(ROOM);
  ok(cd.hasIssuedAck(ROOM, "h-quittiert-dann-geloescht"), "auch nach dem Leeren des Chats ist die Antwort dieselbe");
}

// ── Abschnitte 5 bis 7: der Absender ─────────────────────────────────────────
//
// Die Uhr der Frage (`ASK_TIMEOUT_MS`) laeuft ueber `setTimeout`; hier wird sie
// von Hand ausgeloest, statt fuenf echte Sekunden zu warten.
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
const uhren = new Map();
let uhrNr = 0;
globalThis.setTimeout = (fn, ms, ...rest) => {
  if (ms !== cd.ASK_TIMEOUT_MS) return realSetTimeout(fn, ms, ...rest);
  const id = { nr: ++uhrNr, unref() {} };
  uhren.set(id, fn);
  return id;
};
globalThis.clearTimeout = (id) => { if (uhren.has(id)) uhren.delete(id); else realClearTimeout(id); };
const uhrAblaufen = () => { const alle = [...uhren.values()]; uhren.clear(); for (const fn of alle) fn(); };
const tick = () => new Promise((r) => realSetTimeout(r, 0));

/** Eine Leitung, die die Frage mitschreibt; `antwort` schickt die Antwort der Gegenseite zurueck. */
function makePort({ versteht = true } = {}) {
  const fragen = [];
  const sends = [];
  const send = (method) => async (roomId, msg) => { sends.push({ method, msg }); return true; };
  return {
    fragen,
    sends,
    peerSupportsHaveAsk: () => versteht,
    peerSupportsPlanAck: () => true,
    sendDeliveryHaveRequest: async (roomId, pid, items) => { fragen.push({ roomId, pid, items }); return true; },
    sendTaskInvite: send("sendTaskInvite"),
    sendTaskStatusUpdate: send("sendTaskStatusUpdate"),
    sendTaskListInvite: send("sendTaskListInvite"),
    sendTaskListItemStatus: send("sendTaskListItemStatus"),
    sendTaskInviteRevoke: send("sendTaskInviteRevoke"),
    sendTaskListInviteRevoke: send("sendTaskListInviteRevoke"),
    sendTaskInviteDecline: send("sendTaskInviteDecline"),
    sendTaskApprovalReport: send("sendTaskApprovalReport"),
    sendTaskApprovalDecision: send("sendTaskApprovalDecision"),
    sendFamilyReward: send("sendFamilyReward"),
  };
}

/** Die Raeum-Wege, wie der Hook sie der Leitung gibt (`onDeliveryAck`/`onPacketAck`). */
const sinks = (roomId) => ({
  messages: (ids) => chats.removePendingMessages(roomId, ids),
  packets: (ids) => { tasks.removeTaskPendingByAckIds(roomId, ids); cal.removeCalendarPendingByAckIds(roomId, ids); },
});

// Abschnitt 5 + 6 in einem frischen Raum, damit Abschnitt 2 nichts vorbelegt.
{
  const R = deriveRoomId(ME, "dev-flush-000000000");
  tasks.addTaskPending(R, { kind: "task_invite", taskId: "a", msg: { _t: "task_invite", taskId: "a" }, ackId: "ob-a" });
  tasks.addTaskPending(R, { kind: "task_invite", taskId: "b", msg: { _t: "task_invite", taskId: "b" }, ackId: "ob-b" });
  tasks.addTaskPending(R, { kind: "task_invite_revoke", taskId: "c", msg: { _t: "task_invite_revoke", taskId: "c" }, ackId: "ob-c" });
  const port = makePort();

  // Die Gegenseite versteht die Frage nicht (aelterer Client): es wird nicht
  // gefragt, und das ist kein Fehler.
  const stumm = makePort({ versteht: false });
  ok((await ask.askBeforeResend(stumm, R)) === null && stumm.fragen.length === 0,
    "versteht die Gegenseite die Frage nicht, wird nicht gefragt");

  const laeuft = ask.askBeforeResend(port, R);
  await tick(); await tick();
  ok(port.fragen.length === 1, "Vorbedingung: die Frage ging hinaus");
  const f = port.fragen[0];
  ok(f && f.items.length === 3, `sie nennt alle drei wartenden Eintraege (${f?.items.length})`);

  // Abschnitt 5: nur, wonach gefragt wurde.
  ok((await cd.applyHaveAnswer(R, "ask-fremd", ["ob-a"], sinks(R))) === false,
    "eine Antwort zu einer FREMDEN Frage-Kennung wird verworfen");
  ok((await cd.applyHaveAnswer(deriveRoomId(ME, "dev-quer-0000000000"), f.pid, ["ob-a"], sinks(R))) === false,
    "eine Antwort aus einem ANDEREN Raum wird verworfen");
  ok(tasks.loadTaskPending(R).length === 3, "… und beide raeumen nichts");
  // Ein Eintrag, der erst NACH der Frage dazukam, steht nicht in ihr — nennt
  // die Antwort ihn trotzdem, raeumt sie ihn nicht.
  tasks.addTaskPending(R, { kind: "task_invite", taskId: "d", msg: { _t: "task_invite", taskId: "d" }, ackId: "ob-d" });
  ok((await cd.applyHaveAnswer(R, f.pid, ["ob-a", "ob-d", "fremd"], sinks(R))) === true, "die Antwort zur eigenen Frage wird angenommen");
  const outcome = await laeuft;
  ok(outcome?.answered === true && outcome.have === 1 && outcome.asked === 3,
    `Ergebnis: 3 gefragt, 1 dort schon quittiert (${JSON.stringify(outcome)})`);
  const bleibt = tasks.loadTaskPending(R).map((i) => i.taskId);
  ok(!bleibt.includes("a"), "was dort schon lag, ist aus der Warteschlange geraeumt — ueber denselben Weg wie `pkt_ack`");
  ok(bleibt.includes("b") && bleibt.includes("c"), "was fehlt, liegt weiter da");
  ok(bleibt.includes("d"), "ein Eintrag, nach dem nicht gefragt wurde, bleibt, auch wenn die Antwort ihn nennt (**S17**)");

  // Abschnitt 6: der ECHTE Aufgaben-Flush danach. Er fragt selbst noch einmal —
  // nach `d`, das neu ist; die drei anderen sind gerade gefragt worden.
  const flush = tasks.flushTaskPendingQueue(port, R);
  await tick(); await tick();
  ok(port.fragen.length === 2 && port.fragen[1].items.map((i) => i.id).join() === "ob-d",
    "der Flush fragt nur nach dem, wonach nicht gerade erst gefragt wurde");
  await cd.applyHaveAnswer(R, port.fragen[1].pid, [], sinks(R));
  await flush;
  const raus = port.sends.map((s) => s.msg.taskId).sort().join();
  ok(raus === "b,c,d", `nachgesendet wird genau, was fehlt (${raus}) — `+ "`a` geht nicht noch einmal hinaus");
}

// Gegenprobe zu 6: ohne Antwort geht alles raus wie vor 1816 (**S10**).
{
  const R = deriveRoomId(ME, "dev-stumm-000000000");
  tasks.addTaskPending(R, { kind: "task_invite", taskId: "x", msg: { _t: "task_invite", taskId: "x" }, ackId: "ob-x" });
  tasks.addTaskPending(R, { kind: "task_invite", taskId: "y", msg: { _t: "task_invite", taskId: "y" }, ackId: "ob-y" });
  const port = makePort();
  const flush = tasks.flushTaskPendingQueue(port, R);
  await tick(); await tick();
  ok(port.fragen.length === 1 && port.sends.length === 0, "Vorbedingung: gefragt, und der Flush wartet auf die Antwort");
  uhrAblaufen();
  await flush;
  const raus = port.sends.map((s) => s.msg.taskId).sort().join();
  ok(raus === "x,y", `keine Antwort ist ein Nein: nach Ablauf der Uhr geht alles raus (${raus})`);
  ok(tasks.loadTaskPending(R).length === 2, "… und nichts wurde geraeumt, ohne dass jemand es bestaetigt hat");
}

// Abschnitt 7: eine Frage je Raum, und nicht dieselbe zweimal.
{
  const R = deriveRoomId(ME, "dev-zwei-0000000000");
  tasks.addTaskPending(R, { kind: "task_invite", taskId: "p", msg: { _t: "task_invite", taskId: "p" }, ackId: "ob-p" });
  const port = makePort();
  const eins = ask.askBeforeResend(port, R);
  const zwei = ask.askBeforeResend(port, R);
  await tick(); await tick();
  ok(port.fragen.length === 1, "zwei Nachsende-Wege zugleich stellen EINE Frage");
  uhrAblaufen();
  const [a, b] = await Promise.all([eins, zwei]);
  ok(a === b && a?.answered === false, "beide warten auf dasselbe Ergebnis");
  ok((await ask.askBeforeResend(port, R)) === null && port.fragen.length === 1,
    "gleich danach wird nach derselben Kennung nicht noch einmal gefragt");
  const realNow = Date.now;
  Date.now = () => realNow() + cd.ASK_REPEAT_MS + 1;
  try {
    const drei = ask.askBeforeResend(port, R);
    await tick(); await tick();
    ok(port.fragen.length === 2, `nach ${cd.ASK_REPEAT_MS} ms wird wieder gefragt`);
    uhrAblaufen();
    await drei;
  } finally {
    Date.now = realNow;
  }
}

// Abschnitt 7b: die Befunde der Korrektheits-Pruefung, je ein Halt.
{
  // (a) FRISCHE LEITUNG: die Faehigkeit der Gegenseite steht beim ersten
  //     Nachsenden noch nicht fest. Wer warten kann, fragt trotzdem.
  const R = deriveRoomId(ME, "dev-frisch-00000000");
  tasks.addTaskPending(R, { kind: "task_invite", taskId: "f1", msg: { _t: "task_invite", taskId: "f1" }, ackId: "ob-f1" });
  const frisch = makePort({ versteht: false });
  let gewartet = 0;
  frisch.awaitHaveCapability = async () => { gewartet++; return true; };
  const lauf = ask.askBeforeResend(frisch, R);
  await tick(); await tick(); await tick();
  ok(gewartet === 1 && frisch.fragen.length === 1,
    "frische Leitung: es wird auf die Vorstellung der Gegenseite gewartet und DANN gefragt");
  uhrAblaufen(); await lauf;
  // Gegenprobe: stellt sie sich als aeltere Fassung vor, wird nicht gefragt.
  const R2 = deriveRoomId(ME, "dev-alt-00000000000");
  tasks.addTaskPending(R2, { kind: "task_invite", taskId: "f2", msg: { _t: "task_invite", taskId: "f2" }, ackId: "ob-f2" });
  const alt = makePort({ versteht: false });
  alt.awaitHaveCapability = async () => false;
  ok((await ask.askBeforeResend(alt, R2)) === null && alt.fragen.length === 0,
    "Gegenprobe: versteht sie die Frage nach ihrer Vorstellung nicht, wird nicht gefragt");

  // (b) NICHT HINAUSGEGANGEN: eine Frage, die nie gestellt wurde, haelt die
  //     naechste nicht 60 s auf.
  const R3 = deriveRoomId(ME, "dev-nicht-raus-0000");
  tasks.addTaskPending(R3, { kind: "task_invite", taskId: "n1", msg: { _t: "task_invite", taskId: "n1" }, ackId: "ob-n1" });
  const stumm = makePort();
  stumm.sendDeliveryHaveRequest = async () => false;
  const ergebnis = await ask.askBeforeResend(stumm, R3);
  ok(ergebnis?.answered === false && ergebnis.why === "not-sent", "Vorbedingung: die Frage ging nicht hinaus");
  const wieder = makePort();
  const lauf3 = ask.askBeforeResend(wieder, R3);
  await tick(); await tick();
  ok(wieder.fragen.length === 1, "gleich danach wird trotzdem gefragt — „gerade erst gefragt“ gilt nur fuer gestellte Fragen");
  uhrAblaufen(); await lauf3;

  // (c) HAENGENDES RAEUMEN: kommt die Antwort, haengt aber das Raeumen, wird
  //     nach der Frist trotzdem abgeschlossen — sonst hingen alle
  //     Nachsende-Wege des Raums.
  const R4 = deriveRoomId(ME, "dev-haengt-00000000");
  tasks.addTaskPending(R4, { kind: "task_invite", taskId: "h1", msg: { _t: "task_invite", taskId: "h1" }, ackId: "ob-h1" });
  const port4 = makePort();
  const lauf4 = ask.askBeforeResend(port4, R4);
  await tick(); await tick();
  const antwort = cd.applyHaveAnswer(R4, port4.fragen[0]?.pid, ["ob-h1"], {
    messages: () => new Promise(() => {}),
    packets: () => new Promise(() => {}),
  });
  await tick();
  let fertig = false;
  lauf4.then(() => { fertig = true; });
  await tick();
  ok(!fertig, "Vorbedingung: das Raeumen haengt, die Frage ist noch nicht abgeschlossen");
  uhrAblaufen();
  await antwort;
  const aus = await lauf4;
  ok(aus?.answered === true, "nach der Frist ist die Frage trotzdem abgeschlossen — kein Nachsende-Weg bleibt haengen");
}

globalThis.setTimeout = realSetTimeout;
globalThis.clearTimeout = realClearTimeout;

// ── Abschnitt 8: die Nachsende-Wege im Hook fragen VOR dem Lesen ──────────────
//
// Der Hook laeuft in Node nicht. Geprueft wird am Quelltext, dass jeder seiner
// zwei Nachsende-Wege die Frage abwartet, bevor er liest, was er nachsendet.
// Gefragt wird nach der REIHENFOLGE, nicht nach einem Namen: der Name der
// Frage-Funktion kommt aus dem Import, den der Hook von `delivery-ask`
// zieht — eine durchgehende Umbenennung bleibt damit gruen.
{
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/app/hooks/use-p2p-handlers.ts", import.meta.url), "utf8");
  const imp = src.match(/import\s*\{([^}]*)\}\s*from\s*["']@\/app\/lib\/delivery-ask["']/);
  const namen = (imp?.[1] ?? "").split(",").map((s) => s.trim().split(/\s+as\s+/).pop()).filter(Boolean);
  ok(namen.length >= 1, `Vorbedingung: der Hook zieht aus delivery-ask (${namen.join(", ")})`);
  const ruftFrage = (stueck) => namen.some((n) => new RegExp(`await\\s+${n}\\s*\\(`).test(stueck));

  const vor = (marke) => {
    const i = src.indexOf(marke);
    return i < 0 ? null : src.slice(Math.max(0, i - 1500), i);
  };
  const vorText = vor("const pending = loadPendingMessages(roomId);");
  ok(vorText !== null, "Anker: die Stelle, an der der Text-Flush seine Warteschlange liest, ist gefunden");
  ok(vorText !== null && ruftFrage(vorText), "der Text-/Datei-Flush wartet die Frage ab, BEVOR er liest");
  const vorDelta = vor("const { entries, maxSeq } = buildContactDelta(roomId, since);");
  ok(vorDelta !== null, "Anker: die Stelle, an der die Delta-Antwort ihr Delta baut, ist gefunden");
  ok(vorDelta !== null && ruftFrage(vorDelta), "die Delta-Antwort wartet die Frage ab, BEVOR sie das Delta baut");

  // Flush und Delta-Antwort laufen nach der Frage im selben Takt los. Beide
  // Text-Wege setzen die Resend-Drossel darum VOR ihrem Senden — sonst kaemen
  // beide an der Pruefung vorbei und schickten doppelt (Korrektheits-Pruefung).
  // Gemessen wird die Reihenfolge je Weg: im Rumpf zwischen der Drossel-Pruefung
  // und dem ersten Senden steht die Marke.
  const markeVorSenden = (anker) => {
    const i = src.indexOf(anker);
    if (i < 0) return null;
    const rest = src.slice(i, i + 1500);
    const marke = rest.search(/markPacketSent\(pkey\)/);
    // Seit 1825d im Rueckruf der Nachsende-Tuer, darum ohne eigenes `await`.
    const senden = rest.search(/\bmanager\.(send|sendTaskDiscussion)\(/);
    return marke >= 0 && senden >= 0 && marke < senden;
  };
  const flushAnker = "const pkey = packetKey(roomId, 'msg', item.msgId);";
  const deltaAnker = "const pkey = packetKey(roomId, 'msg', domKey);";
  ok(markeVorSenden(flushAnker) !== null && markeVorSenden(deltaAnker) !== null, "Anker: beide Text-Nachsende-Wege sind gefunden");
  ok(markeVorSenden(flushAnker) === true, "der Text-Flush setzt die Drossel VOR dem Senden");
  ok(markeVorSenden(deltaAnker) === true, "die Delta-Nachlieferung setzt die Drossel VOR dem Senden");
}

// ── Abschnitt 9: die Sonde sieht die Frage — und nur, wenn sie an ist ─────────
//
// Card 0.69 sagt zwei Dinge ueber die Zustell-Sonde (0.68): je Frage eine Zeile
// mit gefragt / schon quittiert / fehlt, und eine Quittungs-Erwartung, die ueber
// die Antwort erfuellt wird, schliesst mit „aus der Nachfrage" statt
// „nachgeliefert". Beides wird hier am ECHTEN Sonden-Modul gelesen — gefragt
// wird nach den Wendungen aus `PROBE_TEXT`, nicht nach einem Wortlaut.
{
  const diag = await import("../src/app/lib/diagnostics.ts");
  const { PROBE_TEXT: T, noteDeliveryReceipts } = await import("../src/app/lib/delivery-diag.ts");
  const { deliver } = await import("../src/app/lib/delivery-pipeline.ts");
  const text = () => diag.getProbeText("delivery", "Zustellung");
  const warte = async (pruef, ms = 5000) => {
    const ende = Date.now() + ms;
    while (Date.now() < ende) { if (pruef()) return true; await new Promise((r) => realSetTimeout(r, 25)); }
    return pruef();
  };

  // Gegenprobe zuerst: Sonde AUS -> keine Zeile.
  diag.setProbeEnabled("delivery", false);
  const R0 = deriveRoomId(ME, "dev-sonde-aus-00000");
  tasks.addTaskPending(R0, { kind: "task_invite", taskId: "s0", msg: { _t: "task_invite", taskId: "s0" }, ackId: "ob-s0" });
  const port0 = makePort();
  const lauf0 = ask.askBeforeResend(port0, R0);
  await tick(); await tick();
  await cd.applyHaveAnswer(R0, port0.fragen[0]?.pid, ["ob-s0"], sinks(R0));
  await lauf0;
  ok(!text().includes(T.ask), "Gegenprobe: bei ausgeschalteter Sonde steht keine Zeile da");

  diag.setProbeEnabled("delivery", true);
  const R = deriveRoomId(ME, "dev-sonde-an-000000");
  tasks.addTaskPending(R, { kind: "task_invite", taskId: "s1", msg: { _t: "task_invite", taskId: "s1" }, ackId: "ob-s1" });
  tasks.addTaskPending(R, { kind: "task_invite", taskId: "s2", msg: { _t: "task_invite", taskId: "s2" }, ackId: "ob-s2" });
  const port = makePort();
  const lauf = ask.askBeforeResend(port, R);
  await tick(); await tick();
  await cd.applyHaveAnswer(R, port.fragen[0]?.pid, ["ob-s1"], sinks(R));
  await lauf;
  const zeile = text().split("\n").find((l) => l.includes(T.ask)) ?? "";
  ok(zeile.length > 0, "je Frage steht eine Zeile „Nachfrage vor dem Nachsenden“ da");
  ok(zeile.includes(`2 ${T.askAsked}`) && zeile.includes(`1 ${T.askHave}`) && zeile.includes(`1 ${T.askMissing}`),
    `sie nennt gefragt / schon quittiert / fehlt als Zahlen (${zeile.slice(0, 160)})`);
  ok(zeile.includes("device=") && !zeile.includes(R) && !zeile.includes("ob-s1"),
    "sie traegt nur `device=` — keinen Raum und keine Kennung einer Sendung");

  // Die Quittungs-Erwartung einer echten Zustellung durch die Tuer, erfuellt
  // ueber die ANTWORT statt ueber eine Quittung.
  const R2 = deriveRoomId(ME, "dev-sonde-quitt-000");
  let ackGesehen = null;
  await deliver("task", { fromDeviceId: ME, anchors: ["dev-sonde-quitt-000"] }, {
    send: async (_t, a) => { ackGesehen = a; return true; },
    park: () => {},
  });
  ok(typeof ackGesehen === "string", "Vorbedingung: die Tuer hat eine Quittungs-Kennung vergeben");
  noteDeliveryReceipts(R2, [ackGesehen], "ask");
  ok(await warte(() => text().includes(T.receiptFromAsk)),
    "eine ueber die Antwort erfuellte Erwartung schliesst mit „aus der Nachfrage“");
  ok(!text().split("\n").some((l) => l.includes(T.receiptFromAsk) && l.includes(T.redelivered)),
    "… und nicht zugleich mit „nachgeliefert“ — nachgeliefert wurde gerade nichts");
  diag.setProbeEnabled("delivery", false);
}

if (failed > 0) {
  console.error(`\n${failed} Pruefung(en) rot.`);
  process.exit(1);
}
console.log("\nAlle Pruefungen gruen.");
