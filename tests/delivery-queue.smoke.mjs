// Die reisende Zustell-Warteschlange (1817, Card 0.79) — die drei Regeln und
// der Zaehler, jede Zeile mit Gegenprobe.
//
// Was hier bewiesen wird, und warum genau das:
//   1. Die ADRESSE ist das Ziel-Geraet, nicht der Paar-Raum. Ein Raum traegt die
//      eigene Geraete-Kennung; ein Eintrag mit Raum koennte nicht reisen.
//   2. Die KENNUNG reist und wird nie neu gepraegt. Darauf steht die ganze
//      Entscheidung, keine Sperre zu bauen: der Empfaenger entdoppelt auf sie.
//   3. ERKENNUNG VOR ZUSTELLUNG — ein Schwestergeraet stellt nur zu, wenn der
//      Empfaenger es zuordnen kann. Sonst sieht er einen Fremden, keinen Doppel.
//   4. Die BREMSE bremst ein anderes Geraet, nie mich selbst, und laeuft ab.
//   5. Der ZAEHLER verliert beim gleichzeitigen Zustellen keinen Versuch — das
//      ist die Bedingung, unter der der Deckel kontoweit werden durfte.
//
// Laeuft als:  npx tsx tests/delivery-queue.smoke.mjs
import { webcrypto } from "node:crypto";
if (!globalThis.crypto) globalThis.crypto = webcrypto;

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
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = () => true;

let failed = 0;
const ok = (c, m) => { if (!c) { console.error("FAIL:", m); failed++; } else console.log("ok:", m); };

const HANDY = "a1a1a1a1a1a1a1a1a1a1a1a1";
const TABLET = "a2a2a2a2a2a2a2a2a2a2a2a2";
const ZIEL = "bbbbbbbbbbbbbbbbbbbbbbbb";
const FREMD = "cccccccccccccccccccccccc";

const alsGeraet = (id) =>
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: id, keyType: "jwk" }));

alsGeraet(HANDY);
const q = await import("../src/app/lib/delivery-queue.ts");
const chats = await import("../src/app/lib/chats.ts");
// Die Toepfe wirklich anmelden — sonst schreibt `syncRemove` keine Loesch-Notiz
// (`missingPot` kehrt vorher um), und Teil 10 maesse eine Welt, die es nicht
// gibt. Das ist derselbe Aufruf, den die App beim Start macht.
q.initDeliveryQueueSync();

// ── 1) Die Adresse ist das Ziel-Geraet ──────────────────────────────────────
const raumHandy = [HANDY, ZIEL].sort().join(":");
const raumTablet = [TABLET, ZIEL].sort().join(":");
ok(raumHandy !== raumTablet, `Vorbedingung: die zwei Geraete haben verschiedene Raeume zum SELBEN Menschen (${raumHandy.slice(0,10)}… / ${raumTablet.slice(0,10)}…)`);

ok(chats.savePendingMessage(raumHandy, "m-1", "Hallo") === true, "1a: das Handy merkt eine Nachricht vor");
ok(chats.loadPendingMessages(raumHandy).length === 1, "1b: … und findet sie unter SEINEM Raum");

alsGeraet(TABLET);
const amTablet = chats.loadPendingMessages(raumTablet);
ok(amTablet.length === 1 && amTablet[0].msgId === "m-1",
   "1c: DAS TABLET FINDET SIE UNTER SEINEM EIGENEN RAUM — der Eintrag traegt das Ziel-Geraet, nicht den Raum");
ok(chats.loadPendingMessages(raumHandy).length === 0,
   "1d Gegenprobe: unter dem FREMDEN Raum findet das Tablet nichts (der Raum ist keine Adresse)");
alsGeraet(HANDY);

// ── 2) Die Kennung reist unveraendert ───────────────────────────────────────
const auftrag = q.loadOrders(ZIEL)[0];
ok(auftrag.receipt === "m-1", "2a: der Auftrag traegt die Quittungs-Kennung, unter der gesendet wurde");
ok(auftrag.id === q.orderId(ZIEL, "m-1"), "2b: seine Kennung im Topf ist auf jedem Geraet dieselbe (Ziel + Quittung)");
chats.savePendingMessage(raumHandy, "m-1", "Hallo nochmal");
ok(q.loadOrders(ZIEL).filter((o) => o.receipt === "m-1").length === 1,
   "2c: ein zweites Vormerken derselben Kennung legt KEIN Doppel an");
ok(q.loadOrders(ZIEL)[0].order.text === "Hallo",
   "2d Gegenprobe: … und ruehrt den stehenden Eintrag nicht an (sonst liefe der Deckel nie ab)");

// ── 3) Erkennung vor Zustellung ─────────────────────────────────────────────
ok(q.mayIDeliver(auftrag) === true, "3a: das Geraet, das den Auftrag angelegt hat, darf zustellen (genau wie heute)");
alsGeraet(TABLET);
ok(q.mayIDeliver(auftrag) === false,
   "3b: DAS SCHWESTERGERAET DARF NICHT — der Empfaenger kann es nicht zuordnen und saehe einen Fremden");
alsGeraet(HANDY);
// 1817q: Eine Quittung „als Behauptung abgelegt" reicht NICHT — sie traegt beim
// Empfaenger keine Berechtigung.
q.noteIntroduced(ZIEL, false);
alsGeraet(TABLET);
ok(q.mayIDeliver(auftrag) === false,
   "3c: eine BEHAUPTUNGS-Quittung oeffnet das Tor NICHT (der Empfaenger hat keinen Beweis)");
alsGeraet(HANDY);
q.noteIntroduced(ZIEL, true);
alsGeraet(TABLET);
ok(q.mayIDeliver(auftrag) === true,
   "3c2: erst die BEGLAUBIGTE Quittung oeffnet es");
ok(q.mayIDeliver({ ...auftrag, target: FREMD }) === false,
   "3d Gegenprobe: fuer einen ANDEREN Empfaenger gilt die Vorstellung nicht");
ok(q.mayIDeliver({ ...auftrag, kind: "group-message" }) === false,
   "3e: der KREIS-Text reist noch nicht — sein Eintrag liegt hier, uebernehmen darf ihn keiner (1758 laeuft)");
alsGeraet(HANDY);
ok(q.mayIDeliver({ ...auftrag, kind: "group-message" }) === true,
   "3f Gegenprobe: sein eigenes Geraet stellt ihn unveraendert zu — also genau wie heute, nicht weniger");

// ── 4) Die Bremse ───────────────────────────────────────────────────────────
const jetzt = Date.parse("2026-09-15T12:00:00.000Z");
const frisch = { ...auftrag, triedBy: { [TABLET]: new Date(jetzt - 10_000).toISOString() } };
const alt = { ...auftrag, triedBy: { [TABLET]: new Date(jetzt - q.BRAKE_MS - 1_000).toISOString() } };
const nurIch = { ...auftrag, triedBy: { [HANDY]: new Date(jetzt - 10_000).toISOString() } };
ok(q.mayTryNow(frisch, jetzt) === false, "4a: ein frischer Versuch des anderen Geraets bremst mich");
ok(q.mayTryNow(alt, jetzt) === true, `4b: nach ${q.BRAKE_MS / 1000}s bremst er nicht mehr — die Bremse loest, sie sperrt nicht`);
ok(q.mayTryNow(nurIch, jetzt) === true, "4c Gegenprobe: MEIN eigener Versuch bremst mich nie (dafuer ist die oertliche Drossel da)");
ok(q.mayTryNow({ ...auftrag, triedBy: {} }, jetzt) === true, "4d Gegenprobe: ohne jeden Versuch faengt jeder an");

// ── 5) Der Zaehler verliert keinen Versuch ──────────────────────────────────
alsGeraet(HANDY);
ok(chats.bumpPendingMessageAttempts(raumHandy, "m-1") === 1, "5a: das Handy zaehlt seinen ersten Versuch");
ok(chats.bumpPendingMessageAttempts(raumHandy, "m-1") === 2, "5b: … und seinen zweiten");

// Das Tablet hat inzwischen SELBST zweimal zugestellt und schickt seinen Stand
// herueber — mit einem AELTEREN Zeitstempel, also dem Fall, in dem reines
// Last-Write-Wins den fremden Zaehler wegwerfen wuerde.
const vomTablet = {
  ...q.loadOrders(ZIEL)[0],
  updatedAt: "2020-01-01T00:00:00.000Z",
  attemptsBy: { [TABLET]: 2 },
  triedBy: { [TABLET]: "2020-01-01T00:00:00.000Z" },
};
q.deliveryOrderPot.applyUpsert(vomTablet, { live: true });
const nachMerge = q.loadOrders(ZIEL)[0];
ok(q.attemptsOf(nachMerge) === 4,
   `5c: NACH DEM ZUSAMMENFUEHREN stehen alle vier Versuche da (2 + 2 = ${q.attemptsOf(nachMerge)}) — kein Versuch faellt weg`);
ok(nachMerge.attemptsBy[HANDY] === 2 && nachMerge.attemptsBy[TABLET] === 2,
   "5d: … und zwar je Geraet in seinem eigenen Fach (darum kann keines das andere ueberschreiben)");
ok(nachMerge.order.text === "Hallo",
   "5e Gegenprobe: der aeltere Stand hat den Inhalt NICHT zurueckgedreht — nur die Zaehler fuehren zusammen, der Rest bleibt LWW");

// Und die Gegenrichtung: derselbe Merge, wenn der fremde Stand der NEUERE ist.
const neuerVomTablet = {
  ...q.loadOrders(ZIEL)[0],
  updatedAt: "2099-01-01T00:00:00.000Z",
  order: { ...q.loadOrders(ZIEL)[0].order, text: "Neuer Text" },
  attemptsBy: { [TABLET]: 3 },
};
q.deliveryOrderPot.applyUpsert(neuerVomTablet, { live: true });
const nachMerge2 = q.loadOrders(ZIEL)[0];
ok(q.attemptsOf(nachMerge2) === 5, `5f Gegenrichtung: der neuere Stand fuehrt genauso zusammen (2 + 3 = ${q.attemptsOf(nachMerge2)})`);
ok(nachMerge2.order.text === "Neuer Text", "5g: … und setzt den Inhalt, weil er wirklich neuer ist");

// ── 6) Die Quittung raeumt ueberall ─────────────────────────────────────────
const weg = chats.removePendingMessages(raumHandy, ["m-1"]);
ok(weg.length === 1 && weg[0].msgId === "m-1", "6a: die Quittung nimmt den Eintrag weg und sagt, wozu er gehoerte");
ok(q.loadOrders(ZIEL).length === 0, "6b: … und er ist aus dem Topf heraus (die Loesch-Notiz traegt das auf jedes Geraet)");
alsGeraet(TABLET);
ok(chats.loadPendingMessages(raumTablet).length === 0, "6c: auf dem Schwestergeraet liegt danach ebenfalls nichts mehr");
alsGeraet(HANDY);

// ── 7) Nichts wird still verschluckt ────────────────────────────────────────
ok(chats.savePendingMessage("kein-paar-raum", "m-2", "x") === false,
   "7: ein Raum ohne Ziel merkt NICHTS vor — und sagt es, statt ein stilles Ja zu hinterlassen (P16)");

// ── 8) Die Quittung gilt nur da, wo wir hingesendet haben (1817w) ──────────
alsGeraet(HANDY);
const v = q.openRosterIntro(ZIEL);
ok(v.attested !== v.claim, "8a: beglaubigt und Behauptung haben verschiedene Quittungs-Kennungen");
ok(q.readRosterAckId(ZIEL, v.attested)?.attested === true,
   "8b: die eigene Kennung, auf der eigenen Leitung, wird gelesen");

// DER GEMESSENE ANGRIFF: Mallory wirft die Kennung fuer BEN zurueck.
const v2 = q.openRosterIntro(ZIEL);
ok(q.readRosterAckId(FREMD, v2.attested) === null,
   "8c: DIESELBE Kennung auf MALLORYS Leitung ist keine Quittung — sie kann nur ueber sich selbst reden (S13/S17)");
ok(q.readRosterAckId(ZIEL, v2.attested)?.attested === true,
   "8d Gegenprobe: auf der richtigen Leitung gilt sie sehr wohl");

// Und eine erfundene Kennung ohne offene Vorstellung gilt nirgends.
ok(q.readRosterAckId(FREMD, q.ROSTER_ACK + "a|" + FREMD) === null,
   "8e: eine Kennung, die wir nie ausgegeben haben, oeffnet nichts");
const v3 = q.openRosterIntro(FREMD);
ok(q.readRosterAckId(FREMD, v3.attested)?.target === FREMD,
   "8f Gegenprobe: nach einer echten Vorstellung gilt sie fuer genau diese Gegenseite");
ok(q.readRosterAckId(FREMD, v3.attested) === null,
   "8g: … und nur EINMAL — eine verbrauchte Quittung ist keine mehr");
ok(q.readRosterAckId(ZIEL, "pkt-irgendwas") === null, "8h Gegenprobe: eine fremde Quittung ist keine Vorstellung");
ok(q.readRosterAckId(ZIEL, q.ROSTER_ACK + "x|" + ZIEL) === null, "8i Gegenprobe: eine unbekannte Stufe zaehlt nicht");

// Nur nach oben: eine spaetere Behauptungs-Quittung wertet den Beweis nicht ab.
q.noteIntroduced(ZIEL, true);
q.noteIntroduced(ZIEL, false);
alsGeraet(TABLET);
ok(q.mayIDeliver({ ...auftrag, createdBy: HANDY }) === true,
   "8j: eine spaetere Behauptungs-Quittung wertet den Beweis NICHT ab");
alsGeraet(HANDY);

// ── 9) Die Vorstell-Notiz wird geraeumt (R6) ────────────────────────────────
chats.savePendingMessage(raumHandy, "m-9", "wartet");
ok(q.loadOrders(ZIEL).length === 1, "9a Vorbedingung: ein Auftrag wartet");
q.forgetTarget(ZIEL);
ok(q.loadOrders(ZIEL).length === 0, "9b: wer einen Menschen entfernt, schickt ihm nichts mehr — der Auftrag ist weg");
alsGeraet(TABLET);
ok(q.mayIDeliver({ ...auftrag, createdBy: HANDY }) === false,
   "9c: … und das Tor ist wieder zu (die Tatsache ist weg, nicht bloss veraltet)");
alsGeraet(HANDY);

// Das Aufraeumen beim Start nimmt NUR die Notiz, nie wartende Zustellungen.
q.noteIntroduced(ZIEL, true);
chats.savePendingMessage(raumHandy, "m-10", "wartet weiter");
ok(q.pruneIntros((t) => t !== ZIEL) === 1, "9d: eine Notiz ohne Verbindung faellt beim Start weg");
ok(q.loadOrders(ZIEL).length === 1,
   "9e: … aber der wartende Auftrag bleibt — ein halb geladenes Konto darf keine Zustellung wegraeumen");
ok(q.pruneIntros(() => true) === 0, "9f Gegenprobe: was zu einer Verbindung gehoert, bleibt stehen");

// ── 10) Die Loesch-Notiz ist endgueltig (1817p, Fund 4) ─────────────────────
chats.bumpPendingMessageAttempts(raumHandy, "m-10");
chats.bumpPendingMessageAttempts(raumHandy, "m-10");
chats.bumpPendingMessageAttempts(raumHandy, "m-10");
const dreiVersuche = q.loadOrders(ZIEL)[0];
ok(q.attemptsOf(dreiVersuche) === 3, "10a Vorbedingung: drei Versuche stehen");
chats.removePendingMessages(raumHandy, ["m-10"]);   // die Quittung raeumt
ok(q.loadOrders(ZIEL).length === 0, "10b: die Quittung hat geraeumt");
// Das Schwestergeraet wusste davon nichts und vermerkt JETZT seinen Versuch —
// sein Stand ist damit JUENGER als die Loesch-Notiz.
const spaeterVomTablet = {
  ...dreiVersuche,
  updatedAt: new Date(Date.now() + 5_000).toISOString(),
  attemptsBy: { [TABLET]: 1 },
  triedBy: { [TABLET]: new Date().toISOString() },
};
q.deliveryOrderPot.applyUpsert(spaeterVomTablet, { live: true });
ok(q.loadOrders(ZIEL).length === 0,
   "10c: der quittierte Auftrag kommt NICHT zurueck — sonst finge der Deckel mit 1 statt 4 von vorn an");
// GEGENPROBE: ein Auftrag, den es nie gab, kommt ueber denselben Weg sehr wohl an.
q.deliveryOrderPot.applyUpsert({ ...spaeterVomTablet, id: q.orderId(ZIEL, "m-neu"), receipt: "m-neu" }, { live: true });
ok(q.loadOrders(ZIEL).length === 1, "10d Gegenprobe: ein frischer Auftrag kommt ueber denselben Weg sehr wohl an");
q.forgetTarget(ZIEL);

// ── 11) Die Uhr eines fremden Geraets bremst nicht laenger als 90 s ─────────
chats.savePendingMessage(raumHandy, "m-11", "uhr");
const mitVorlauf = {
  ...q.loadOrders(ZIEL)[0],
  updatedAt: new Date(Date.now() + 1_000).toISOString(),
  triedBy: { [TABLET]: new Date(Date.now() + 10 * 60_000).toISOString() },
};
q.deliveryOrderPot.applyUpsert(mitVorlauf, { live: true });
const geklemmt = q.loadOrders(ZIEL)[0];
const abstand = Date.parse(geklemmt.triedBy[TABLET]) - Date.now();
ok(abstand < 6 * 60_000,
   `11a: eine um 10 Minuten vorgehende fremde Uhr wird geklemmt (Vorlauf jetzt ${Math.round(abstand / 1000)}s statt 600s)`);
ok(q.mayTryNow(geklemmt, Date.now() + q.BRAKE_MS + 5 * 60_000 + 1_000) === true,
   "11b: … damit loest die Bremse wieder in abgeleiteter Zeit statt nach fremder Uhr");
ok(q.mayTryNow(geklemmt, Date.now()) === false, "11c Gegenprobe: sofort bremst sie weiterhin");
q.forgetTarget(ZIEL);

// ── 12) Der Umzug traegt den Zaehler (1817p, Fund 2) ────────────────────────
localStorage.setItem("aregoland_pend_" + raumHandy, JSON.stringify([
  { msgId: "alt-1", text: "alt", attempts: 7 },
]));
ok(chats.migrateLegacyTextQueue() === 1, "12a: der alte Eintrag wird gehoben");
const gehoben = q.loadOrders(ZIEL)[0];
ok(q.attemptsOf(gehoben) === 7,
   `12b: UND SEIN ZAEHLER KOMMT MIT (${q.attemptsOf(gehoben)} von 7) — sonst bekaeme jeder wartende Eintrag beim Umstieg acht frische Versuche`);
ok(gehoben.order.attempts === undefined,
   "12c: … und er liegt nicht doppelt als tote Fracht im Auftrag");
ok(chats.loadPendingMessages(raumHandy)[0].attempts === 7, "12d: die Ansicht zeigt ihn unveraendert");

// ── 13) DIE NAHT, DIE ZAEHLT: die Notiz haengt an der QUITTUNG ──────────────
//
// Statisch, weil genau hier der Fehler von 1817o sass und ein Rueckfall ihn
// lautlos wiederbraechte: `noteIntroduced` am Sende-Erfolg statt am Echo. Ein
// Lauf ueber die Leitung wuerde das nicht fangen — ohne Gegenseite gibt
// `sendDeviceRoster` ja `true`, und genau das war der Fehler.
{
  const { readFileSync } = await import("node:fs");
  const hook = readFileSync("src/app/hooks/use-p2p-handlers.ts", "utf8");
  const stellen = [...hook.matchAll(/noteIntroduced\(/g)].map((m) => m.index);
  ok(stellen.length === 1, `13a: die Notiz wird an GENAU EINER Stelle gesetzt (${stellen.length})`);

  const block = (ab) => {
    const start = hook.indexOf("{", ab);
    let tiefe = 0;
    for (let i = start; i < hook.length; i++) {
      if (hook[i] === "{") tiefe++;
      else if (hook[i] === "}") { tiefe--; if (tiefe === 0) return hook.slice(start, i + 1); }
    }
    return "";
  };
  const ackBlock = block(hook.indexOf("manager.onPacketAck("));
  ok(ackBlock.includes("noteIntroduced("),
     "13b: … und diese Stelle steht im QUITTUNGS-Zweig (`onPacketAck`)");

  const rosterBlock = block(hook.indexOf("async function flushDeviceRoster"));
  ok(rosterBlock.length > 0 && !rosterBlock.includes("noteIntroduced("),
     "13c: der SENDE-Weg setzt sie nicht — „die Leitung nahm die Bytes\" ist nicht „der Empfaenger hat sie\"");
  ok(rosterBlock.includes("openRosterIntro("),
     "13d: … er eroeffnet stattdessen eine Vorstellung und legt ihre zwei Kennungen bei");
  ok(ackBlock.includes("getPeerIdFromRoomId(") && ackBlock.includes("readRosterAckId(ackPeer"),
     "13g: der Quittungs-Zweig bindet an die GEGENSEITE der Leitung, bevor er die Notiz setzt");

  const rosterEmpfang = block(hook.indexOf("manager.onDeviceRoster("));
  ok(rosterEmpfang.includes("getAttestedContactDevices("),
     "13e: der Empfaenger liest die Verfassung aus seinem SPEICHER, nicht aus dem Paket (S17)");
  ok(!/if \(saved\) \{[^}]*acknowledgePacket/.test(rosterEmpfang),
     "13h: … und quittiert den ZUSTAND, nicht die Aenderung (`saved` haelt die Quittung nicht mehr auf)");
  ok(rosterEmpfang.includes("acknowledgePacket("),
     "13f: … und quittiert erst danach");
}

// ── 14) Kann eine Gegenseite eine INHALTS-Zustellung an einen Dritten
//        quittieren? (die Frage aus 1817w) ─────────────────────────────────
//
// Die Vorstell-Quittung war angreifbar, WEIL ihr Ziel in der Kennung stand.
// Jede andere Quittung wird ueber den RAUM zugeordnet, in dem sie ankam — hier
// gefahren statt gelesen.
alsGeraet(HANDY);
q.forgetTarget(ZIEL); q.forgetTarget(FREMD);
const raumFremd = [HANDY, FREMD].sort().join(":");
chats.savePendingMessage(raumHandy, "an-ben", "fuer Ben");
chats.savePendingMessage(raumFremd, "an-mallory", "fuer Mallory");
ok(q.loadOrders(ZIEL).length === 1 && q.loadOrders(FREMD).length === 1,
   "14a Vorbedingung: je eine Zustellung an Ben und an Mallory");

// Mallory quittiert auf IHRER Leitung die Kennung der Zustellung an BEN.
const wegDurchMallory = chats.removePendingMessages(raumFremd, ["an-ben"]);
ok(wegDurchMallory.length === 0, "14b: Mallorys Quittung fuer Bens Kennung raeumt NICHTS");
ok(q.loadOrders(ZIEL).length === 1,
   "14c: … die Zustellung an Ben liegt unveraendert — die Zuordnung laeuft ueber den RAUM, nicht ueber die Kennung");
// GEGENPROBE, ohne die die Null nichts hiesse: auf der richtigen Leitung raeumt dieselbe Kennung.
ok(chats.removePendingMessages(raumHandy, ["an-ben"]).length === 1,
   "14d Gegenprobe: auf BENS Leitung raeumt dieselbe Kennung sehr wohl");
ok(q.loadOrders(FREMD).length === 1, "14e: und Mallorys eigene Zustellung ist davon unberuehrt");
q.forgetTarget(ZIEL); q.forgetTarget(FREMD);

// Dasselbe fuer die zweite Quittungs-Familie (`pkt_ack` → Aufgaben/Termine),
// damit die Antwort nicht nur fuer den Text gilt: auch sie ist raum-gekeyt.
{
  const tasks = await import("../src/app/lib/task-invitations.ts");
  const eintrag = (ackId) => ({ kind: "task_invite", ackId, taskId: "t-1", task: { id: "t-1" } });
  localStorage.setItem("aregoland_tasks_pending_" + raumHandy, JSON.stringify([eintrag("ob-ben")]));
  localStorage.setItem("aregoland_tasks_pending_" + raumFremd, JSON.stringify([eintrag("ob-mallory")]));
  tasks.removeTaskPendingByAckIds(raumFremd, ["ob-ben"]);
  ok(tasks.loadTaskPending(raumHandy).length === 1,
     "14f: auch bei Aufgaben raeumt Mallorys Quittung Bens Eintrag NICHT");
  tasks.removeTaskPendingByAckIds(raumHandy, ["ob-ben"]);
  ok(tasks.loadTaskPending(raumHandy).length === 0,
     "14g Gegenprobe: auf der richtigen Leitung raeumt dieselbe Kennung sehr wohl");
  ok(tasks.loadTaskPending(raumFremd).length === 1, "14h: und Mallorys eigener Eintrag bleibt");
}

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
