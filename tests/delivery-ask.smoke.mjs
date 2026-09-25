// Ask instead of resending (cover sheet 1816, Card 0.69).
//
// THE FINDING THIS RUN PINS DOWN. A device that reconnects after a pause sent
// its queue after blindly — including what the other side had long had (the
// line broke before the receipt arrived). Duplicates for the human never
// happened (reviewer, 1801s §1), but every repeat costs the whole payload once
// more: back then 2.77 bytes on the line per byte (1801s §3), since the slim
// envelope (Card 0.70) about 1.01. Now the queue asks first, and the other side
// answers with exactly the receipt the resend would have triggered there.
//
// WHAT THIS RUN CHECKS, in nine parts:
//
//  1) THE COLUMN AS A RELATION. `ask` is a mandatory column of the delivery
//     door. Measured is not WHICH kinds ask, but that "asks" and "has a
//     receipt path" coincide: a kind without a receipt would have nothing the
//     other side could answer from, and a kind with a receipt but no ask would
//     be a hole without reason. Also that `by` fits the id the kind is
//     acknowledged on.
//
//  2) THE COLUMN DECIDES, NOT THE SOURCE. The queues report every waiting entry
//     with its kind; what the row says is asked. Runtime counter-probe: turn
//     the row of the circle message to "asks", and its entry is asked — so the
//     run measures the column and not a list that happens to say the same.
//     Entries without a row (task status, appointment answer) are never asked.
//
//  3) THE ANSWER ONLY SAYS WHAT WAS ASKED. A SUBSET of the question, solely
//     from this room's receipt memory; with a cap, a fixed 30-day window
//     (**R6**) and a throttle on answering.
//
//  4) THE ANSWER DOES NOT HANG ON THE HISTORY (**P9**). What stands there but
//     was never acknowledged is "missing"; what was acknowledged and then
//     deleted stays "acknowledged" — also after the chat is cleared. The first
//     version answered from the history and was thus an oracle about deletion
//     and child accounts (security review in 1816).
//
//  5) THE SENDER CLEARS ONLY WHAT IT ASKED FOR (**S17**). An answer with an id
//     not asked for, a foreign ask id or from another room clears nothing.
//
//  6) AND IT REALLY IS NOT RESENT. The REAL task flush runs after the answer:
//     what "is already there" does not go out any more, what is missing does.
//     Counter-probe: without an answer (timer expired) everything goes out as
//     before 1816 (**S10**).
//
//  7) ONE ASK PER ROOM, AND NOT THE SAME TWICE. Two resend paths at once put
//     ONE question; the same id is asked again only after `ASK_REPEAT_MS`.
//     Plus (7b) the findings of the correctness review: on a fresh line the
//     capability is awaited; an ask that did not go out blocks nothing; a
//     hanging clear holds no resend path after the deadline.
//
//  8) THE RESEND PATHS IN THE HOOK: both ask BEFORE they read, and both text
//     paths set the resend throttle BEFORE sending (otherwise flush and delta
//     answer would both start after the same answer). Since 2373c DRIVEN: the
//     real `flushPending`, the `onDeliveryStateRequest` handler and the 'msg'
//     delta rebuilder are cut out of `use-p2p-handlers.ts` and run.
//
//  9) THE PROBE sees the ask — and only when it is on.
//
// WHAT THIS RUN DOES NOT COVER — named rather than kept quiet:
//
//  * NO LINE. Ask and answer do not go over a data channel here; the receiving
//    branch in `P2PManager` (capability in the handshake, bolt against the
//    blocked, the answer from memory) is driven in
//    `tests/delivery-ask-wire.spec.ts`, between two real devices.
//  * THE HOOK AS A WHOLE. `use-p2p-handlers.ts` does not run in Node; section 8
//    drives its resend paths cut out one by one, with the stores around them
//    handed in. The task flush (section 6) is the same ask over the same path
//    and runs for REAL. That a text/file receipt only goes into memory AFTER
//    the receive handler sits in `P2PManager` and is only visible over the line
//    (driven there).
//
// Run as:  npx tsx tests/delivery-ask.smoke.mjs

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

// ── Section 8: the resend paths in the hook ask BEFORE they read ─────────────
//
// The hook does not run in Node as a whole. Its two resend paths are therefore
// cut out of `use-p2p-handlers.ts` and DRIVEN (2373c): `flushPending` (text/file
// flush on connect) and the `onDeliveryStateRequest` handler (delta answer).
// Each gets an `askBeforeResend` whose answer the test holds back; measured is
// that the path has asked and has NOT read its queue while the answer is
// outstanding, and does read it once the answer is in. A commented-out ask, an
// `if (false)` around it or a `void` in front of it (not awaited) turns this
// red — the old regex over the raw text did not notice any of these.
//
// Then both text paths set the resend throttle BEFORE sending (otherwise flush
// and delta answer, released by the same answer, would both get past the
// check and send twice — correctness review). Also driven: the 1:1 branch of
// the flush with one queued message, and the 'msg' delta rebuilder; the order
// of `markPacketSent` and `manager.send` in the recorded calls is the measure.
{
  const { ts, cut, drive, spy, settle } = await import("./harness/source-reader.mjs");
  const HOOK = "src/app/hooks/use-p2p-handlers.ts";
  const R8 = "room-8";
  const calls = (log) => log.filter((e) => e.call).map((e) => e.name);
  /** A manager whose named methods are given; any other method is a recorded no-op. */
  const fakeManager = (log, own) => new Proxy(own, {
    get: (t, k) => (k in t ? t[k] : typeof k === "string" && k !== "then" ? spy(`manager.${k}`, () => undefined, log) : undefined),
  });
  /** An ask the test answers by hand. */
  const heldAsk = (log) => {
    let answer;
    const fn = spy("askBeforeResend", () => new Promise((r) => { answer = r; }), log);
    return { fn, answer: () => answer?.(null) };
  };

  // 8a) the text/file flush
  const flush = cut(HOOK, "flushPending");
  ok(!!flush.text, "anchor: flushPending is found in the hook");
  const driveFlush = (log, ask, extra = {}) => drive(flush.text, {
    flushingRooms: new Set(),
    manager: fakeManager(log, { peerSupportsGroupAck: () => true }),
    hasPendingChatClear: () => false,
    askBeforeResend: ask,
    loadPendingMessages: spy("loadPendingMessages", () => [], log),
    loadPendingFiles: spy("loadPendingFiles", async () => [], log),
    ...extra,
  }, { log, name: HOOK }).value;
  {
    const log = [];
    const ask = heldAsk(log);
    const run = driveFlush(log, ask.fn)(R8).catch((e) => e);
    await settle();
    ok(calls(log).includes("askBeforeResend"), "the text/file flush asks");
    ok(!calls(log).includes("loadPendingMessages"), "and does NOT read its queue while the answer is outstanding");
    ask.answer();
    await run;
    await settle();
    ok(calls(log).includes("loadPendingMessages") && calls(log).includes("loadPendingFiles"),
      "counter-probe: once answered, the flush reads the text and the file queue (the driven path runs)");
  }

  // 8b) the delta answer
  const delta = cut(HOOK, (n) => ts.isArrowFunction(n) && ts.isCallExpression(n.parent)
    && n.parent.expression.getText().replace(/\s+/g, "") === "manager.onDeliveryStateRequest");
  ok(!!delta.text, "anchor: the onDeliveryStateRequest handler is found in the hook");
  {
    const log = [];
    const ask = heldAsk(log);
    const handler = drive(delta.text, {
      shouldAnswerDeliveryState: () => true,
      loadIdentity: () => ({ deviceId: ME }),
      getPeerIdFromRoomId: () => PEER,
      askBeforeResend: ask.fn,
      buildContactDelta: spy("buildContactDelta", () => ({ entries: [], maxSeq: 3 }), log),
      manager: fakeManager(log, {}),
    }, { log, name: HOOK }).value;
    handler(R8, 0);
    await settle();
    ok(calls(log).includes("askBeforeResend"), "the delta answer asks");
    ok(!calls(log).includes("buildContactDelta"), "and does NOT build the delta while the answer is outstanding");
    ask.answer();
    await settle();
    ok(calls(log).includes("buildContactDelta") && calls(log).includes("manager.sendDeliveryState"),
      "counter-probe: once answered, it builds the delta and reports its state (the driven path runs)");
  }

  // 8c) the throttle mark before the send — flush, 1:1 branch
  const markBeforeSend = (log) => {
    const c = calls(log);
    const mark = c.indexOf("markPacketSent");
    const send = c.indexOf("manager.send");
    return { sent: send >= 0, marked: mark >= 0, before: mark >= 0 && send >= 0 && mark < send };
  };
  const doorAndThrottle = (log) => ({
    packetKey: (r, k, id) => `${r}|${k}|${id}`,
    wasRecentlySent: () => false,
    markPacketSent: spy("markPacketSent", () => {}, log),
    unmarkPacketSent: spy("unmarkPacketSent", () => {}, log),
    resendFromQueue: async (_meta, send) => send(R8),
    tryingEnded: () => false,
    loadIdentity: () => ({ deviceId: ME }),
    getPeerIdFromRoomId: () => PEER,
    loadOrders: () => [],
    quietAfterFor: () => null,
    bumpPendingMessageAttempts: () => 1,
    removePendingMessages: () => [],
  });
  {
    const log = [];
    const run = drive(flush.text, {
      flushingRooms: new Set(),
      manager: fakeManager(log, { peerSupportsGroupAck: () => true, send: spy("manager.send", () => true, log) }),
      hasPendingChatClear: () => false,
      askBeforeResend: async () => null,
      loadPendingMessages: () => [{ msgId: "m-8c", text: "hallo", attempts: 0 }],
      loadPendingFiles: async () => [],
      ...doorAndThrottle(log),
    }, { log, name: HOOK }).value;
    await run(R8).catch(() => {});
    const r = markBeforeSend(log);
    ok(r.sent, "counter-probe: the flush sends the queued 1:1 message (the driven branch runs)");
    ok(r.before, "the text flush sets the throttle BEFORE sending");
  }
  // 8d) the same for the 'msg' delta rebuilder
  const rebuilder = cut(HOOK, (n) => ts.isArrowFunction(n) && ts.isCallExpression(n.parent)
    && n.parent.expression.getText() === "registerContactRebuilder"
    && n.parent.arguments[0]?.getText() === "'msg'");
  ok(!!rebuilder.text, "anchor: the 'msg' delta rebuilder is found in the hook");
  {
    const log = [];
    const rb = drive(rebuilder.text, {
      manager: fakeManager(log, { send: spy("manager.send", () => true, log) }),
      resolveCanonicalRoomId: (r) => r,
      loadHistory: () => [{ id: "m-8d", sender: "me", text: "hallo" }],
      loadPendingMessages: () => [],
      ...doorAndThrottle(log),
    }, { log, name: HOOK }).value;
    const res = await rb(R8, "m-8d").catch((e) => e);
    const r = markBeforeSend(log);
    ok(r.sent && res === "sent", "counter-probe: the delta rebuilder sends the message (the driven path runs)");
    ok(r.before, "the delta rebuilder sets the throttle BEFORE sending");
  }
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
