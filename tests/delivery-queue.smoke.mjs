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
import { warnPoint } from "./gate-warn-point.mjs";
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).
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
// 4098: the calendar invitations and their queue rules run in the core's cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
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
   "3e: der KREIS-Text an ein Mitglied OHNE Kreis-Quittung reist nicht — seine Zeile raeumt dann auf den eigenen Sende-Erfolg (1758h)");
ok(q.mayIDeliver({ ...auftrag, kind: "group-message" }, true) === true,
   "3e2: an ein Mitglied MIT Kreis-Quittung reist er (4347, gefahren in Abschnitt 18)");
alsGeraet(HANDY);
ok(q.mayIDeliver({ ...auftrag, kind: "group-message" }) === true,
   "3f Gegenprobe: sein eigenes Geraet stellt ihn unveraendert zu — also genau wie heute, nicht weniger");

// ── 4) Die Bremse — OHNE fremde Uhr (1817y) ─────────────────────────
//
// Gefragt wird nicht mehr "wann war der fremde Versuch", sondern "ist der fremde
// Zaehler gestiegen, seit ICH hingesehen habe" — und gewartet wird nach MEINER
// Uhr. Darum kommt in diesem Abschnitt kein einziger fremder Zeitstempel vor.
alsGeraet(HANDY);
const t0 = Date.parse("2026-09-15T12:00:00.000Z");
const ohneFremd = { ...auftrag, id: q.orderId(ZIEL, "b-1"), attemptsBy: { [HANDY]: 3 } };
ok(q.takeBrakeTurn(ohneFremd, t0) === true,
   "4a: ohne fremden Versuch bremst nichts — mit EINEM Geraet aendert sich gar nichts");

const mitFremd = { ...auftrag, id: q.orderId(ZIEL, "b-2"), attemptsBy: { [HANDY]: 1, [TABLET]: 1 } };
ok(q.takeBrakeTurn(mitFremd, t0) === false,
   "4b: ERSTES SEHEN eines fremden Versuchs bremst — wie alt er ist, weiss ich nicht");
ok(q.takeBrakeTurn(mitFremd, t0 + q.BRAKE_MS - 1) === false, "4c: … und waehrend der 90 s weiter");
ok(q.takeBrakeTurn(mitFremd, t0 + q.BRAKE_MS) === true,
   `4d: nach ${q.BRAKE_MS / 1000}s loest sie — gerechnet ab dem Moment, in dem ICH hingesehen habe`);

// Steigt der fremde Zaehler noch einmal, faengt die Frist von vorn an.
const nochmal = { ...mitFremd, attemptsBy: { [HANDY]: 1, [TABLET]: 2 } };
ok(q.takeBrakeTurn(nochmal, t0 + q.BRAKE_MS) === false,
   "4e: ein WEITERER fremder Versuch bremst erneut");
ok(q.takeBrakeTurn(nochmal, t0 + 2 * q.BRAKE_MS) === true, "4f: … und loest wieder nach 90 s");

// Der eigene Zaehler bremst nie — dafuer ist die oertliche Drossel da.
const nurIch = { ...auftrag, id: q.orderId(ZIEL, "b-3"), attemptsBy: { [HANDY]: 5 } };
ok(q.takeBrakeTurn(nurIch, t0) === true && q.takeBrakeTurn(nurIch, t0 + 1) === true,
   "4g Gegenprobe: MEINE eigenen Versuche bremsen mich nie");

// DIE ZEILE, DERENTWEGEN DER UMBAU WAR: eine fremde Uhr kommt nicht mehr vor.
// Derselbe Eintrag, einmal mit einem Zeitstempel weit in der Zukunft und einmal
// weit in der Vergangenheit im Auftrag — die Bremse sieht ihn gar nicht.
const mitFremderUhr = {
  ...auftrag, id: q.orderId(ZIEL, "b-4"),
  attemptsBy: { [HANDY]: 1, [TABLET]: 1 },
  triedBy: { [TABLET]: new Date(t0 - 10 * 60 * 60_000).toISOString() },
};
ok(q.takeBrakeTurn(mitFremderUhr, t0) === false,
   "4h: eine zehn Stunden ZURUECKLIEGENDE fremde Zeit macht die Bremse nicht wirkungslos — vorher war sie damit null");
ok(q.takeBrakeTurn(mitFremderUhr, t0 + q.BRAKE_MS) === true,
   "4i: … und sie loest trotzdem nach genau 90 s (die fremde Zeit kommt gar nicht vor)");
ok(q.loadOrders(ZIEL).every((o) => o.triedBy === undefined),
   "4j: neu angelegte Auftraege tragen gar kein Zeit-Feld mehr — eine Zahl, kein zweiter Zustand");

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

// 2373c: the SAME slot on both sides. 5c–5f only ever merge disjoint slots, so
// the `max` per slot was never asked — taking the other side's value for a
// slot both carry (`out[dev] = v`) stayed green (measured 1352h). Here a stale
// sister copy, NEWER by its stamp, still carries old counts for both devices:
// no slot may go down.
const veralteteKopie = {
  ...q.loadOrders(ZIEL)[0],
  updatedAt: "2099-06-01T00:00:00.000Z",
  attemptsBy: { [HANDY]: 1, [TABLET]: 1 },
};
q.deliveryOrderPot.applyUpsert(veralteteKopie, { live: true });
const nachMerge3 = q.loadOrders(ZIEL)[0];
ok(nachMerge3.updatedAt === veralteteKopie.updatedAt,
   "5h counter-probe: the stale copy was really merged (its newer stamp stands)");
ok(nachMerge3.attemptsBy[HANDY] === 2 && nachMerge3.attemptsBy[TABLET] === 3 && q.attemptsOf(nachMerge3) === 5,
   `5i: a stale copy of the same slots lowers no device's counter (phone ${nachMerge3.attemptsBy[HANDY]}, tablet ${nachMerge3.attemptsBy[TABLET]}, total ${q.attemptsOf(nachMerge3)})`);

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

// ── 8) Die Quittung: von uns gepraegt, nur ueber sich selbst, nur einmal ────
alsGeraet(HANDY);
const v = q.mintRosterIntro(ZIEL);
ok(q.readRosterAckId(ZIEL, v.attested) === null,
   "8a: EINE GEPRAEGTE, ABER NICHT EROEFFNETE Vorstellung gilt nicht — wer nicht gesendet hat, hat nichts offen");
v.open();
ok(q.readRosterAckId(ZIEL, v.attested)?.attested === true, "8b: nach dem Eroeffnen gilt sie");

// Nicht mehr ableitbar: zwei Vorstellungen an DASSELBE Ziel sind verschieden.
const w1 = q.mintRosterIntro(ZIEL); w1.open();
const w2 = q.mintRosterIntro(ZIEL); w2.open();
ok(w1.attested !== w2.attested && w1.claim !== w2.claim,
   "8c: die Kennungen sind nicht ableitbar — zweimal dasselbe Ziel, zweimal andere Kennungen");
ok(!w1.attested.includes(ZIEL) && !w1.claim.includes(ZIEL),
   "8d: … und das Ziel steht nicht in ihnen drin (sonst waere sie auszurechnen)");

// DER GEMESSENE ANGRIFF: Mallory wirft die Kennung fuer BEN zurueck.
const v2 = q.mintRosterIntro(ZIEL); v2.open();
ok(q.readRosterAckId(FREMD, v2.attested) === null,
   "8e: dieselbe Kennung auf MALLORYS Leitung ist keine Quittung — sie kann nur ueber sich selbst reden (S13/S17)");
ok(q.readRosterAckId(ZIEL, v2.attested)?.attested === true,
   "8f Gegenprobe: auf der richtigen Leitung gilt sie sehr wohl");
ok(q.readRosterAckId(ZIEL, v2.claim) === null,
   "8g: … und die Schwester-Kennung derselben Vorstellung ist mit verbraucht");

const v3 = q.mintRosterIntro(FREMD); v3.open();
ok(q.readRosterAckId(FREMD, v3.claim)?.attested === false,
   "8h Gegenprobe: eine neue Vorstellung gilt wieder — sonst waere das Tor nach einmal fuer immer zu");
ok(q.readRosterAckId(ZIEL, "pkt-irgendwas") === null, "8i Gegenprobe: eine fremde Quittung ist keine Vorstellung");
ok(q.readRosterAckId(ZIEL, q.ROSTER_ACK + "erfunden") === null,
   "8j Gegenprobe: eine erfundene Kennung in der richtigen FORM oeffnet nichts");

// Nur nach oben: eine spaetere Behauptungs-Quittung wertet den Beweis nicht ab.
q.noteIntroduced(ZIEL, true);
q.noteIntroduced(ZIEL, false);
alsGeraet(TABLET);
ok(q.mayIDeliver({ ...auftrag, createdBy: HANDY }) === true,
   "8k: eine spaetere Behauptungs-Quittung wertet den Beweis NICHT ab");
alsGeraet(HANDY);

// ── 9) Die Vorstell-Notiz wird geraeumt (R6) ────────────────────────────────
chats.savePendingMessage(raumHandy, "m-9", "wartet");
ok(q.loadOrders(ZIEL).length === 1, "9a Vorbedingung: ein Auftrag wartet");
q.forgetTarget(ZIEL, () => false);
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
q.forgetTarget(ZIEL, () => false);

// ── 11) Keine fremde Uhr mehr im Topf (1817y) ───────────────────────
chats.savePendingMessage(raumHandy, "m-11", "uhr");
const vomTabletMitUhr = {
  ...q.loadOrders(ZIEL)[0],
  updatedAt: new Date(Date.now() + 1_000).toISOString(),
  attemptsBy: { [TABLET]: 1 },
  triedBy: { [TABLET]: new Date(Date.now() + 10 * 60_000).toISOString() },
};
q.deliveryOrderPot.applyUpsert(vomTabletMitUhr, { live: true });
const angekommen = q.loadOrders(ZIEL)[0];
ok(angekommen.triedBy === undefined,
   "11a: ein fremder Zeitstempel wird gar nicht erst uebernommen — es gibt kein Feld mehr dafuer");
ok(q.attemptsOf(angekommen) >= 1, "11b: der ZAEHLER kommt sehr wohl an (er ist die Spur, an der die Bremse haengt)");
q.forgetTarget(ZIEL, () => false);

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

// 2912w: the "delete for both" flag shares the prefix — it is no text queue and
// must neither be lifted nor throw (it used to throw "not iterable" at start).
localStorage.setItem("aregoland_pend_clear_" + raumHandy, "1");
let warf = false;
try { chats.migrateLegacyTextQueue(); } catch { warf = true; }
ok(!warf && localStorage.getItem("aregoland_pend_clear_" + raumHandy) === "1",
   "12e: aregoland_pend_clear_ bleibt liegen und wirft nicht (2912w)");
localStorage.removeItem("aregoland_pend_clear_" + raumHandy);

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
  warnPoint(stellen.length === 1, `13a: die Notiz wird an GENAU EINER Stelle gesetzt (${stellen.length})`);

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
  warnPoint(ackBlock.includes("noteIntroduced("),
     "13b: … und diese Stelle steht im QUITTUNGS-Zweig (`onPacketAck`)");

  const rosterBlock = block(hook.indexOf("async function flushDeviceRoster"));
  warnPoint(rosterBlock.length > 0 && !rosterBlock.includes("noteIntroduced("),
     "13c: der SENDE-Weg setzt sie nicht — „die Leitung nahm die Bytes\" ist nicht „der Empfaenger hat sie\"");
  warnPoint(rosterBlock.includes("mintRosterIntro("),
     "13d: … er praegt stattdessen eine Vorstellung und legt ihre zwei Kennungen bei");
  warnPoint(/if \(raus\) vorstellung\.open\(\)/.test(rosterBlock),
     "13i: … und eroeffnet sie erst, wenn das Senden WIRKLICH hinausging (1817aa)");
  warnPoint(ackBlock.includes("getPeerIdFromRoomId(") && ackBlock.includes("readRosterAckId(ackPeer"),
     "13g: der Quittungs-Zweig bindet an die GEGENSEITE der Leitung, bevor er die Notiz setzt");

  const rosterEmpfang = block(hook.indexOf("manager.onDeviceRoster("));
  warnPoint(rosterEmpfang.includes("getAttestedContactDevices("),
     "13e: der Empfaenger liest die Verfassung aus seinem SPEICHER, nicht aus dem Paket (S17)");
  warnPoint(!/if \(saved\) \{[^}]*acknowledgePacket/.test(rosterEmpfang),
     "13h: … und quittiert den ZUSTAND, nicht die Aenderung (`saved` haelt die Quittung nicht mehr auf)");
  warnPoint(rosterEmpfang.includes("acknowledgePacket("),
     "13f: … und quittiert erst danach");
}

// ── 14) Kann eine Gegenseite eine INHALTS-Zustellung an einen Dritten
//        quittieren? (die Frage aus 1817w) ─────────────────────────────────
//
// Die Vorstell-Quittung war angreifbar, WEIL ihr Ziel in der Kennung stand.
// Jede andere Quittung wird ueber den RAUM zugeordnet, in dem sie ankam — hier
// gefahren statt gelesen.
alsGeraet(HANDY);
q.forgetTarget(ZIEL, () => false); q.forgetTarget(FREMD, () => false);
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
q.forgetTarget(ZIEL, () => false); q.forgetTarget(FREMD, () => false);

// Dasselbe fuer die zweite Quittungs-Familie (`pkt_ack` → Aufgaben/Termine),
// damit die Antwort nicht nur fuer den Text gilt: auch sie ist raum-gekeyt.
{
  const tasks = await import("../src/app/lib/task-invitations.ts");
  // Ueber den ECHTEN Weg einreihen — seit 1817ag liegt auch diese Warteschlange
  // im Topf, ein roher Speicher-Schluessel waere ein Nachbau, den es nicht gibt.
  const eintrag = (ackId) => ({ kind: "task_invite", ackId, taskId: "t-" + ackId, msg: { taskId: "t-" + ackId, _ob: ackId } });
  tasks.addTaskPending(raumHandy, eintrag("ob-ben"));
  tasks.addTaskPending(raumFremd, eintrag("ob-mallory"));
  ok(tasks.loadTaskPending(raumHandy).length === 1 && tasks.loadTaskPending(raumFremd).length === 1,
     "14f Vorbedingung: je ein Aufgaben-Paket an Ben und an Mallory");
  tasks.removeTaskPendingByAckIds(raumFremd, ["ob-ben"]);
  ok(tasks.loadTaskPending(raumHandy).length === 1,
     "14g: auch bei Aufgaben raeumt Mallorys Quittung Bens Eintrag NICHT");
  tasks.removeTaskPendingByAckIds(raumHandy, ["ob-ben"]);
  ok(tasks.loadTaskPending(raumHandy).length === 0,
     "14h Gegenprobe: auf der richtigen Leitung raeumt dieselbe Kennung sehr wohl");
  ok(tasks.loadTaskPending(raumFremd).length === 1, "14i: und Mallorys eigener Eintrag bleibt");

  // 1817ag: Die Aufgaben-Warteschlange reist — dasselbe wie beim Text.
  alsGeraet(TABLET);
  const tabletZuMallory = [TABLET, FREMD].sort().join(":");
  const amTablet = tasks.loadTaskPending(tabletZuMallory);
  ok(amTablet.length === 1 && amTablet[0].ackId === "ob-mallory",
     "14j: das Schwestergeraet findet das Aufgaben-Paket unter SEINEM eigenen Raum — der Eintrag traegt das Ziel, nicht den Raum");
  ok(tasks.loadTaskPending(raumFremd).length === 0,
     "14j2 Gegenprobe: unter dem FREMDEN Raum (dem des Handys) findet das Tablet nichts");
  alsGeraet(HANDY);
  tasks.removeTaskPendingByAckIds(raumFremd, ["ob-mallory"]);

  // Und die Arten, die NICHT reisen, liegen mit im Topf. Seit 1874 aus ihrer
  // ZEILE heraus (sie raeumen auf den eigenen Sende-Erfolg), vorher, weil sie
  // gar keine hatten — gemessen wird darum beides, die Zeile und die Null.
  tasks.addTaskPending(raumHandy, { kind: "task_approval_report", taskId: "t-9", msg: { taskId: "t-9" } });
  const ohneZeile = q.loadOrdersOf(ZIEL, "task")[0];
  ok(ohneZeile && ohneZeile.kind === "task-approval-report",
     "14k: eine Art, die nicht reist, liegt im selben Topf — ein Speicher, ein Ort");
  // Die Vorstell-Notiz MUSS hier stehen — ohne sie faellt `mayIDeliver` ohnehin
  // auf die letzte Zeile durch, und die Pruefung koennte gar nicht fehlschlagen
  // (Befund des Pruefers, 1817an). Eine Zusicherung muss dort fehlschlagen
  // koennen, wo sie steht.
  q.noteIntroduced(ZIEL, true);
  alsGeraet(TABLET);
  ok(q.mayIDeliver({ ...ohneZeile, kind: "task", createdBy: HANDY }) === true,
     "14l0 ANKER: MIT Zeile und mit Vorstell-Notiz reist derselbe Eintrag sehr wohl — sonst hiesse die Null unten nichts");
  ok(q.mayIDeliver({ ...ohneZeile, createdBy: HANDY }) === false,
     "14l: … und ein Schwestergeraet stellt ihn NIE zu — seine Zeile raeumt auf den eigenen Sende-Erfolg");
  ok(q.mayIDeliver({ ...ohneZeile, kind: null, createdBy: HANDY }) === false,
     "14l1: dasselbe fuer einen Auftrag ganz OHNE Zeile — Bestand oder eine Sorte, die noch keine hat");
  // 4347: die Liste der noch nicht gemessenen Sorten ist weg — eine Zeile, die
  // auf die Quittung raeumt, reist; gefahren je Sorte in Abschnitt 18.
  ok(q.mayIDeliver({ ...ohneZeile, kind: "task-status", createdBy: HANDY }) === true,
     "14l3: eine Zeile mit Quittungs-Weg reist (4347) — ohne Liste daneben");
  // 1817ao: Eine Zeile, die DIESE Fassung nicht kennt, wird behandelt wie keine.
  ok(q.mayIDeliver({ ...ohneZeile, kind: "eine-zeile-aus-der-zukunft", createdBy: HANDY }) === false,
     "14l2: eine UNBEKANNTE Zeile reist ebenfalls nicht — was wir nicht lesen koennen, befolgen wir nicht (S17)");
  alsGeraet(HANDY);
  ok(q.mayIDeliver(ohneZeile) === true,
     "14m Gegenprobe: ihr eigenes Geraet stellt sie unveraendert zu — also genau wie heute");
  q.forgetTarget(ZIEL, () => false); q.forgetTarget(FREMD, () => false);

  // ── 15) Eine unbekannte Zeile ist STUMM, nicht giftig (1817ao) ────────────
  //
  // Der Fund aus 1817an: die Fristen-Schleife laeuft ueber ALLE Auftraege eines
  // Ziels, gleich welcher Warteschlange. Ein einziger Auftrag aus einer neueren
  // Fassung warf dort — und hielt damit die Zustellungen an dieses Ziel in ALLEN
  // Warteschlangen an.
  chats.savePendingMessage(raumHandy, "m-15", "Text daneben");
  const ausDerZukunft = {
    ...q.loadOrders(ZIEL)[0],
    id: q.orderId(ZIEL, "z-1"), receipt: "z-1", family: "task",
    kind: "eine-zeile-aus-der-zukunft", triesUntil: undefined,
    updatedAt: new Date().toISOString(),
  };
  q.deliveryOrderPot.applyUpsert(ausDerZukunft, { live: true });
  ok(q.loadOrders(ZIEL).some((o) => o.receipt === "z-1"),
     "15a ANKER: der Auftrag aus der neueren Fassung kommt an und wird BEWAHRT (S15)");
  let warf = false;
  try { q.setOrderDeadlines(ZIEL); } catch { warf = true; }
  ok(warf === false, "15b: die Fristen-Schleife ueberlebt ihn — er ist stumm, nicht giftig");
  ok(q.loadOrders(ZIEL).find((o) => o.receipt === "m-15")?.triesUntil !== undefined,
     "15c: … und der Text-Auftrag daneben bekommt seine Frist trotzdem");
  ok(q.loadOrders(ZIEL).find((o) => o.receipt === "z-1")?.triesUntil === undefined,
     "15d: der unbekannte selbst bekommt KEINE geratene Frist (A17)");
  q.forgetTarget(ZIEL, () => false);

  // ── 16) Die Spalte `family` trennt wirklich (1817an) ──────────────────
  //
  // Der Pruefer hat gemessen, dass ein Mutant an dieser Spalte von Abschnitt 14
  // NICHT gefangen wird, sondern von zwei Laeufen daneben. Eine Zusicherung muss
  // dort fehlschlagen koennen, wo sie steht — also steht sie jetzt hier.
  const kalender = await import("../src/app/lib/calendar-invitations.ts");
  chats.savePendingMessage(raumHandy, "f-text", "Text");
  tasks.addTaskPending(raumHandy, { kind: "task_invite", ackId: "f-task", taskId: "T-f", msg: { taskId: "T-f", _ob: "f-task" } });
  kalender.addCalendarPending(raumHandy, { kind: "invite", ackId: "f-cal", eventId: "E-f", invite: { eventId: "E-f", _ob: "f-cal" } });
  ok(q.loadOrders(ZIEL).length === 3, "16a ANKER: drei Auftraege verschiedener Warteschlangen am SELBEN Ziel");
  ok(chats.loadPendingMessages(raumHandy).length === 1, "16b: die Text-Warteschlange sieht genau ihren einen");
  ok(tasks.loadTaskPending(raumHandy).length === 1, "16c: die Aufgaben-Warteschlange ebenso");
  ok(kalender.loadCalendarPending(raumHandy).length === 1, "16d: und die Termin-Warteschlange auch");
  ok(chats.loadPendingMessages(raumHandy)[0].msgId === "f-text"
     && tasks.loadTaskPending(raumHandy)[0].ackId === "f-task"
     && kalender.loadCalendarPending(raumHandy)[0].ackId === "f-cal",
     "16e: … und zwar JEDE IHREN — ohne die Spalte laese jede alle drei");
  // Gegenprobe: die Quittung einer Warteschlange raeumt die anderen nicht mit.
  chats.removePendingMessages(raumHandy, ["f-text"]);
  ok(tasks.loadTaskPending(raumHandy).length === 1 && kalender.loadCalendarPending(raumHandy).length === 1,
     "16f Gegenprobe: die Text-Quittung laesst Aufgabe und Termin stehen");
  q.forgetTarget(ZIEL, () => false);

  // ── 17) REGEL 1: wer auf den eigenen Sende-Erfolg raeumt, reist nicht ─────
  //
  // Der Fund aus 1817au: die Regel stand in der Card und nirgends im Code — das
  // Tor sagte `true` fuer alle drei. Was sie zurueckhielt, war der ausgebliebene
  // Umzug ihrer Warteschlangen, nicht die Regel. Gelesen wird jetzt die
  // HALTBARKEITS-SPALTE, nicht eine Liste von Sorten.
  q.noteIntroduced(ZIEL, true);
  const fremdesGeraet = { ...auftrag, createdBy: HANDY, target: ZIEL };
  alsGeraet(TABLET);
  ok(q.mayIDeliver({ ...fremdesGeraet, kind: "message" }) === true,
     "17a ANKER: `message` raeumt auf die Quittung und reist — sonst hiessen die Nullen unten nichts");
  for (const zeile of ["group-area", "group-moment", "group-timeline"]) {
    ok(q.mayIDeliver({ ...fremdesGeraet, kind: zeile }) === false,
       `17b: \`${zeile}\` raeumt auf den eigenen Sende-Erfolg und reist NICHT`);
  }
  // Die DATEI bleibt durchlaessig, und das ist Absicht: sie raeumt auf die
  // Quittung. Ihr Grund ist der fehlende Byte-Weg (1830), nicht die
  // Haltbarkeit — dieser Riegel schuetzt dort nicht und soll es nicht.
  //
  // 1758h: was die Datei raeumt, entscheidet sich JE ZIEL — also auch, ob sie
  // reist. Gegenueber einem Ziel, das Dateien quittiert, laesst das Tor sie
  // durch; gegenueber einem ohne Quittung raeumt der eigene Sende-Erfolg, und
  // dann reist sie nicht. Ohne Antwort gilt „quittiert nicht" (**S10**).
  ok(q.mayIDeliver({ ...fremdesGeraet, kind: "file" }, true) === true,
     "17c: `file` an ein quittierendes Ziel laesst das Tor durch — ihr Grund ist der Byte-Weg, nicht die Haltbarkeit");
  ok(q.mayIDeliver({ ...fremdesGeraet, kind: "group-file" }, true) === true,
     "17d: `group-file` ebenso");
  ok(q.mayIDeliver({ ...fremdesGeraet, kind: "file" }, false) === false
     && q.mayIDeliver({ ...fremdesGeraet, kind: "group-file" }, false) === false,
     "17f: …aber an ein Ziel OHNE Quittung reisen beide NICHT — dort raeumt der eigene Sende-Erfolg (1758h)");
  ok(q.mayIDeliver({ ...fremdesGeraet, kind: "group-file" }) === false,
     "17g: ohne Antwort, ob das Ziel quittiert, bleibt der Eintrag beim Erzeuger (**S10**)");
  ok(q.mayIDeliver({ ...fremdesGeraet, kind: "message" }, false) === true,
     "17h Gegenprobe: eine Zeile, die IMMER auf die Quittung raeumt, fragt gar nicht nach dem Ziel — `message` reist auch mit „quittiert nicht“");
  // Und eine Zeile, die gar nicht wartet, hat nichts, was reisen koennte.
  ok(q.mayIDeliver({ ...fremdesGeraet, kind: "call" }) === false,
     "17e: `call` wartet gar nicht (`parkAt: none`) — es gibt nichts zu uebernehmen");
  alsGeraet(HANDY);
  q.forgetTarget(ZIEL, () => false);
}

// ── 18) DAS SCHWESTERGERAET STELLT ZU — jede Sorte, die bis 4347 gesperrt war ─
//
// Bis 4347 stand hier eine Liste (`KINDS_NOT_TRAVELLING_YET`) von zehn Sorten,
// deren Zeile das Reisen erlaubte, die aber nur ihr Erzeuger zustellen durfte —
// weil niemand gefahren hatte, ob der Empfaenger eine Zustellung vom
// SCHWESTERGERAET dem Autor zuordnet. Jeder Eintrag nannte, was ihn aufloest:
// eine Messung hier. Das ist sie, je Sorte dieselben drei Haelften:
//
//   a) SENDEN: das Handy legt den Auftrag ueber den ECHTEN Weg an, das Tablet
//      laesst seinen ECHTEN Nachsende-Lauf darueber laufen (die Leitung ist ein
//      Stummel, der festhaelt, was hinausginge) — und es geht hinaus, ueber
//      SEINEN Raum, mit dem Paket, das das Handy gebaut hat.
//   b) ABLEGEN: der Empfaenger bekommt genau dieses Paket ueber die Leitung des
//      Tablets und legt es unter dem AUTOR ab — nicht als Fremder, nicht unter
//      dem Tablet. Gegenprobe: dasselbe Paket ueber eine fremde Leitung faellt
//      durch.
//   c) RAEUMEN: die Quittung kommt auf der Leitung des Tablets zurueck und
//      raeumt den Auftrag — fuer beide Geraete, er liegt ja im Topf.
//
// Die Welten sind echt getrennt: Absender (Handy + Tablet teilen den Topf, wie
// nach dem Abgleich) und je Sorte ein Empfaenger mit eigenem Speicher. Das
// Konto des Autors ist WIRKLICH beglaubigt (`attestedAccount`) — ohne das waere
// jede Ablage unter dem Autor ein Zufall der Testwelt.
{
  const { attestedAccount } = await import("./harness/attested-roster.mjs");
  const { handleIncomingDeviceRoster } = await import("../src/app/lib/device-roster-share.ts");
  const tasks = await import("../src/app/lib/task-invitations.ts");
  const kalender = await import("../src/app/lib/calendar-invitations.ts");
  const { loadTasks, TASKS_KEY } = await import("../src/app/lib/tasks.ts");
  const { isSenderAccountProven } = tasks;

  // Die Welt wechseln = den ganzen Speicher tauschen.
  const welten = new Map();
  let jetzt = "vorher";
  const welt = (name) => {
    welten.set(jetzt, new Map(store));
    store.clear();
    for (const [k, v] of welten.get(name) ?? new Map()) store.set(k, v);
    jetzt = name;
  };

  const autor = await attestedAccount(); // raeumt den Speicher: ab hier die Absender-Welt
  jetzt = "absender";
  const A_HANDY = autor.main.deviceId;
  const A_TABLET = autor.second.deviceId;
  const EMPF = "dddddddddddddddddddddddd";
  const FREMD2 = "eeeeeeeeeeeeeeeeeeeeeeee";
  const raumH = [A_HANDY, EMPF].sort().join(":");
  const raumT = [A_TABLET, EMPF].sort().join(":");
  const alsA = (id) => localStorage.setItem("aregoland_identity", JSON.stringify({
    ...JSON.parse(localStorage.getItem("aregoland_identity")), deviceId: id,
    ...(id === A_HANDY ? { publicKeyJwk: autor.main.publicKeyJwk, privateKeyJwk: autor.main.privateKeyJwk }
                       : { publicKeyJwk: autor.second.publicKeyJwk, privateKeyJwk: autor.second.privateKeyJwk }),
  }));
  alsA(A_HANDY);
  // Das Handy hat uns beim Empfaenger vorgestellt (beglaubigt) — die eine
  // Bedingung, unter der ein Schwestergeraet ueberhaupt zustellen darf (Regel 3).
  q.noteIntroduced(EMPF, true);

  /** Die Leitung als Stummel: sie haelt fest, was hinausginge, und sagt „ja“. */
  const hinaus = [];
  const sende = (way) => async (room, msg) => { hinaus.push({ way, room, msg }); return true; };
  const leitung = {
    peerSupportsPlanAck: () => true,
    peerSupportsHaveAsk: () => false,
    sendTaskStatusUpdate: sende("task-status"),
    sendTaskListItemStatus: sende("task-list-item-status"),
    sendTaskInviteDecline: sende("task-decline"),
    sendTaskApprovalReport: sende("task-approval-report"),
    sendTaskApprovalDecision: sende("task-approval-decision"),
    sendFamilyReward: sende("family-reward"),
    sendCalendarProposal: sende("calendar-proposal"),
    sendCalendarProposalResponse: sende("calendar-proposal-response"),
    sendEventAlternativeProposal: sende("calendar-counter"),
  };

  /** Ein Empfaenger in eigener Welt: seine Identitaet, die beglaubigte Liste des Autors, dann `setup`. */
  const empfaenger = async (name, identity, setup) => {
    welt(name);
    localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: EMPF, displayName: "Ben", keyType: "jwk", ...identity }));
    ok(await handleIncomingDeviceRoster(A_HANDY, autor.msg), `18 ${name}: Vorbedingung — die beglaubigte Liste des Autors liegt beim Empfaenger`);
    setup?.();
  };

  const OLD = "2026-01-01T00:00:00.000Z";
  let tick = 0;
  const fresh = () => `2026-02-01T00:00:${String(10 + tick++).padStart(2, "0")}.000Z`;

  /**
   * Eine Sorte von vorn bis hinten. `park` legt beim Handy an, `flush` ist der
   * Nachsende-Lauf der Warteschlange, `gone` raeumt ueber die Quittung,
   * `recv(msg, line)` ist der Empfang und sagt, ob abgelegt, `filed()` liest die
   * Ablage unter dem Autor.
   */
  async function faehrt({ kind, family, park, flush, gone, recv, filed, empf }) {
    welt("absender");
    alsA(A_HANDY);
    park();
    const order = q.loadOrdersOf(EMPF, family).find((o) => o.kind === kind);
    ok(!!order && order.createdBy === A_HANDY, `18 ${kind} a0: das Handy hat den Auftrag im Topf angelegt`);
    alsA(A_TABLET);
    ok(q.mayIDeliver(order, true) === true, `18 ${kind} a1: das Tablet DARF ihn zustellen — die Sorte steht in keiner Sperrliste mehr`);
    hinaus.length = 0;
    await flush(raumT);
    const raus = hinaus.filter((h) => h.way === kind);
    ok(raus.length === 1, `18 ${kind} a2: der Nachsende-Lauf des TABLETS schickt ihn genau einmal hinaus`);
    const msg = raus[0]?.msg;
    ok(!!msg?._ob && msg._ob === order.receipt, `18 ${kind} a3: … mit der Quittungs-Kennung des Auftrags (sie reist, wird nie neu gepraegt)`);
    welt(`empf-${kind}`);
    if (!welten.has(`empf-${kind}`) || store.size === 0) await empf();
    ok(recv(structuredClone(msg), FREMD2) === false, `18 ${kind} b0 Gegenprobe: ueber eine FREMDE Leitung faellt dasselbe Paket durch`);
    ok(recv(structuredClone(msg), A_TABLET) === true, `18 ${kind} b1: ueber die Leitung des TABLETS legt der Empfaenger es ab`);
    ok(filed(), `18 ${kind} b2: … und zwar unter dem AUTOR (dem Handy-Eintrag), nicht als Fremder`);
    welt("absender");
    alsA(A_TABLET);
    gone(raumT, [msg._ob]);
    ok(!q.loadOrdersOf(EMPF, family).some((o) => o.receipt === msg._ob), `18 ${kind} c: die Quittung auf der Tablet-Leitung raeumt den Auftrag aus dem Topf`);
    alsA(A_HANDY);
  }

  const taskFlush = (raum) => tasks.flushTaskPendingQueue(leitung, raum);
  const taskGone = (raum, ids) => tasks.removeTaskPendingByAckIds(raum, ids);
  const calFlush = (raum) => kalender.flushCalendarPendingQueue(leitung, raum);
  const calGone = (raum, ids) => kalender.removeCalendarPendingByAckIds(raum, ids);
  const seedTask = (t) => localStorage.setItem(TASKS_KEY, JSON.stringify([t]));
  const member = (taskId, id) => loadTasks().find((t) => t.id === taskId)?.invitedMembers?.find((m) => m.deviceId === id);
  const geteilt = (id, extra = {}) => ({
    id, title: "Geteilt", status: "open", createdAt: OLD, updatedAt: OLD, invitedBy: EMPF,
    invitedMembers: [
      { deviceId: EMPF, name: "Ben", status: "open", updatedAt: OLD },
      { deviceId: A_HANDY, name: "Anna", status: "open", updatedAt: OLD },
    ],
    ...extra,
  });

  // task-status: Anna (Mitglied) hakt eine Aufgabe ab, die Ben geteilt hat.
  await faehrt({
    kind: "task-status", family: "task",
    park: () => tasks.addTaskPending(raumH, { kind: "task_status_update", taskId: "S1", ackId: "ob-s1",
      msg: { _t: "task_status_update", taskId: "S1", deviceId: A_HANDY, name: "Anna", status: "done", updatedAt: fresh(), _ob: "ob-s1" } }),
    flush: taskFlush, gone: taskGone,
    empf: () => empfaenger("empf-task-status", {}, () => seedTask(geteilt("S1"))),
    recv: (m, line) => tasks.handleTaskStatusUpdate(m, line),
    filed: () => member("S1", A_HANDY)?.status === "done",
  });

  // task-list-item-status: Anna hakt einen Listen-Eintrag ab.
  await faehrt({
    kind: "task-list-item-status", family: "task",
    park: () => tasks.addTaskPending(raumH, { kind: "task_list_item_status", listId: "L1", taskId: "LI1", ackId: "ob-li1",
      msg: { _t: "task_list_item_status", listId: "L1", taskId: "LI1", deviceId: A_HANDY, name: "Anna", status: "done", updatedAt: fresh(), _ob: "ob-li1" } }),
    flush: taskFlush, gone: taskGone,
    empf: () => empfaenger("empf-task-list-item-status", {}, () => seedTask(geteilt("LI1", { listId: "L1" }))),
    recv: (m, line) => tasks.handleTaskListItemStatus(m, line),
    filed: () => member("LI1", A_HANDY)?.status === "done",
  });

  // task-decline: Anna tritt aus einer geteilten Aufgabe aus.
  await faehrt({
    kind: "task-decline", family: "task",
    park: () => tasks.addTaskPending(raumH, { kind: "task_invite_decline", taskId: "D1", ackId: "ob-d1",
      msg: { _t: "task_invite_decline", taskId: "D1", deviceId: A_HANDY, name: "Anna", updatedAt: fresh(), _ob: "ob-d1" } }),
    flush: taskFlush, gone: taskGone,
    empf: () => empfaenger("empf-task-decline", {}, () => seedTask(geteilt("D1"))),
    // 5314: the leave answers what held — only `applied` stored it here.
    recv: (m, line) => tasks.handleTaskInviteDecline(m, line) === "applied",
    // Mit Anna geht das letzte Mitglied: die Aufgabe bleibt Bens, ohne Mitglieder-Liste.
    filed: () => !!loadTasks().find((t) => t.id === "D1") && member("D1", A_HANDY) === undefined,
  });

  // task-approval-report: Anna meldet eine Freigabe-Aufgabe als erledigt.
  await faehrt({
    kind: "task-approval-report", family: "task",
    park: () => tasks.addTaskPending(raumH, { kind: "task_approval_report", taskId: "R1", ackId: "ob-r1",
      msg: { _t: "task_approval_report", taskId: "R1", deviceId: A_HANDY, name: "Anna", reportedAt: fresh(), updatedAt: fresh(), _ob: "ob-r1" } }),
    flush: taskFlush, gone: taskGone,
    empf: () => empfaenger("empf-task-approval-report", {}, () => seedTask(geteilt("R1", { requiresApproval: true }))),
    recv: (m, line) => tasks.handleTaskApprovalReport(m, line),
    filed: () => !!member("R1", A_HANDY)?.pendingApproval && member("R1", A_HANDY)?.status === "open",
  });

  // task-approval-decision: Anna ist die Urheberin, Ben hat gemeldet; sie bestaetigt.
  await faehrt({
    kind: "task-approval-decision", family: "task",
    park: () => tasks.addTaskPending(raumH, { kind: "task_approval_decision", taskId: "E1", memberDeviceId: EMPF, ackId: "ob-e1",
      msg: { _t: "task_approval_decision", taskId: "E1", senderDeviceId: A_HANDY, memberDeviceId: EMPF, decision: "approved", updatedAt: fresh(), _ob: "ob-e1" } }),
    flush: taskFlush, gone: taskGone,
    empf: () => empfaenger("empf-task-approval-decision", {}, () => seedTask({
      ...geteilt("E1", { requiresApproval: true, invitedBy: A_HANDY }),
      invitedMembers: [
        { deviceId: A_HANDY, name: "Anna", status: "open", updatedAt: OLD },
        { deviceId: EMPF, name: "Ben", status: "open", updatedAt: OLD, pendingApproval: { reportedAt: OLD } },
      ],
    })),
    recv: (m, line) => tasks.handleTaskApprovalDecision(m, line),
    filed: () => member("E1", EMPF)?.status === "done" && member("E1", EMPF)?.pendingApproval === undefined,
  });

  // family-reward: Anna ist Verwalterin, Ben ist ihr Kind; sie praegt einen Punkt.
  // Der Empfang steht im Hook (`use-p2p-handlers` onFamilyReward /
  // pocketMoneySenderRole); seine Beine sind diese drei, in seiner Reihenfolge.
  {
    const rewards = await import("../src/app/lib/family-rewards.ts");
    const { getVerwalter, isChildAccount } = await import("../src/app/auth/identity.ts");
    // Die Kennung ist an das Kind gebunden (`<Aufgabe>:<Kind>`, 2943 D10).
    const AW = `T-aw:${EMPF}`;
    const award = { id: AW, childDeviceId: EMPF, points: 1, day: "2026-02-01", awardedBy: A_HANDY, updatedAt: fresh() };
    await faehrt({
      kind: "family-reward", family: "task",
      park: () => tasks.addTaskPending(raumH, { kind: "family_reward", ackId: "ob-aw1",
        msg: { _t: "family_reward", senderDeviceId: A_HANDY, award, _ob: "ob-aw1" } }),
      flush: taskFlush, gone: taskGone,
      empf: () => empfaenger("empf-family-reward", { is_child: true, guardians: [A_HANDY], guardian_confirmed: true }),
      recv: (m, line) => {
        if (!isSenderAccountProven(m.senderDeviceId, line)) return false;
        const guardian = isChildAccount() && m.award.childDeviceId === EMPF
          && getVerwalter().some((g) => g === m.senderDeviceId || isSenderAccountProven(g, m.senderDeviceId));
        if (!guardian || !isSenderAccountProven(m.award.awardedBy, m.senderDeviceId)) return false;
        rewards.applyReceivedFamilyReward(m.award);
        return rewards.loadFamilyAwards().some((a) => a.id === AW);
      },
      filed: () => rewards.loadFamilyAwards().find((a) => a.id === AW)?.awardedBy === A_HANDY,
    });
  }

  // calendar-proposal: Anna ist das Kind, Ben ihr Verwalter; sie wuenscht sich einen Termin.
  // Empfang im Hook (onCalendarProposal): Leitung belegt + eigenes Kind, dann die Inbox.
  {
    const { parseCalendarProposal } = await import("../src/app/lib/day-wire-guard.ts");
    const { saveLinkedChildrenFromServer, isMyChild } = await import("../src/app/lib/guardian-children.ts");
    const vorschlaege = await import("../src/app/lib/calendar-proposals.ts");
    await faehrt({
      kind: "calendar-proposal", family: "calendar",
      park: () => kalender.addCalendarPending(raumH, { kind: "proposal", proposalId: "P1", ackId: "ob-p1",
        proposal: { _t: "calendar_proposal", proposalId: "P1", childDeviceId: A_HANDY, childName: "Anna", title: "Kino", date: "2026-02-03", startTime: "15:00", duration: "1h", _ob: "ob-p1" } }),
      flush: calFlush, gone: calGone,
      empf: () => empfaenger("empf-calendar-proposal", {}, () => saveLinkedChildrenFromServer([{ child_id: A_HANDY }])),
      recv: (m, line) => {
        const p = parseCalendarProposal(m);
        if (!p || !isSenderAccountProven(p.childDeviceId, line) || !isMyChild(p.childDeviceId)) return false;
        vorschlaege.addInboxEntry({ proposalId: p.proposalId, childDeviceId: p.childDeviceId, childName: p.childName, parentDeviceId: EMPF,
          title: p.title, date: p.date, startTime: p.startTime, duration: p.duration, createdAt: new Date().toISOString() });
        return true;
      },
      filed: () => vorschlaege.loadInbox().find((e) => e.proposalId === "P1")?.childDeviceId === A_HANDY,
    });
  }

  // calendar-proposal-response: Anna ist Verwalterin, Ben das Kind; sie lehnt seinen Wunsch ab.
  {
    const { applyReceivedProposalResponse } = await import("../src/app/lib/calendar-events-store.ts");
    const vorschlaege = await import("../src/app/lib/calendar-proposals.ts");
    await faehrt({
      kind: "calendar-proposal-response", family: "calendar",
      park: () => kalender.addCalendarPending(raumH, { kind: "proposal_response", proposalId: "P2", ackId: "ob-p2",
        response: { _t: "calendar_proposal_response", proposalId: "P2", parentDeviceId: A_HANDY, parentName: "Anna", approved: false, declineNote: "Nicht heute", _ob: "ob-p2" } }),
      flush: calFlush, gone: calGone,
      empf: () => empfaenger("empf-calendar-proposal-response", {}, () => vorschlaege.saveOutbox([{
        proposalId: "P2", childDeviceId: EMPF, parentDeviceId: A_HANDY, title: "Kino", date: "2026-02-03", startTime: "15:00",
        duration: "1h", createdAt: OLD, status: "pending" }])),
      recv: (m, line) => applyReceivedProposalResponse(m, line).filed === "yes",
      filed: () => vorschlaege.loadOutbox().find((e) => e.proposalId === "P2")?.status === "declined",
    });
  }

  // calendar-counter: Anna ist zu Bens Termin eingeladen und schlaegt eine andere Zeit vor.
  // Empfang im Hook (onEventAlternativeProposal): Leitung belegt, dann die Konflikt-Liste.
  {
    const { parseEventAlternativeProposal } = await import("../src/app/lib/day-wire-guard.ts");
    const alt = await import("../src/app/lib/event-alternative-proposals.ts");
    await faehrt({
      kind: "calendar-counter", family: "calendar",
      park: () => kalender.addCalendarPending(raumH, { kind: "event_alternative_proposal", proposalId: "G1", ackId: "ob-g1",
        message: { _t: "event_alternative_proposal", eventId: "EV1", proposalId: "G1", fromDeviceId: A_HANDY, fromName: "Anna",
          kind: "counter", counterDate: "2026-02-04", counterStartTime: "10:00", _ob: "ob-g1" } }),
      flush: calFlush, gone: calGone,
      empf: () => empfaenger("empf-calendar-counter", {}),
      recv: (m, line) => {
        const a = parseEventAlternativeProposal(m);
        if (!a || !isSenderAccountProven(a.fromDeviceId, line)) return false;
        alt.addEventAlternativeProposal({ proposalId: a.proposalId, eventId: a.eventId, fromDeviceId: a.fromDeviceId, fromName: a.fromName,
          kind: a.kind, counterDate: a.counterDate, counterStartTime: a.counterStartTime, receivedAt: new Date().toISOString() });
        return true;
      },
      filed: () => alt.loadAlternativeProposals().find((p) => p.proposalId === "G1")?.fromDeviceId === A_HANDY,
    });
  }

  // group-message: der Kreis-Text. Sein Nachsende-Lauf steht im Hook
  // (`use-p2p-handlers`, Zweig `item.groupId`), darum hier sein Paket so, wie
  // er es baut: `senderDeviceId` ist das SENDENDE Geraet (`flushMe`), nicht der
  // Erzeuger — und das ist richtig, nicht der Fehler: der Empfang bindet den
  // behaupteten Absender EXAKT an die Leitung (Riegel 1) und ordnet ihn erst
  // danach konto-weit einem Mitglied zu.
  {
    const { isGroupMessageSenderAuthorized } = await import("../src/app/lib/group-message-guard.ts");
    welt("absender");
    alsA(A_HANDY);
    chats.savePendingMessage(raumH, "gm-1", "Hallo Kreis", "KREIS1");
    const order = q.loadOrders(EMPF).find((o) => o.receipt === "gm-1");
    ok(order?.kind === "group-message" && order.createdBy === A_HANDY, "18 group-message a0: das Handy hat den Kreis-Text im Topf");
    alsA(A_TABLET);
    const amTablet = chats.loadPendingMessages(raumT).find((p) => p.msgId === "gm-1");
    ok(amTablet?.groupId === "KREIS1" && amTablet.text === "Hallo Kreis",
       "18 group-message a1: das Tablet findet ihn unter SEINEM Raum, mit Kreis und Text");
    ok(q.mayIDeliver(order, true) === true,
       "18 group-message a2: gegenueber einem Mitglied mit Kreis-Quittung darf das Tablet ihn zustellen");
    ok(q.mayIDeliver(order, false) === false,
       "18 group-message a3 Gegenprobe: ohne Kreis-Quittung raeumt der eigene Sende-Erfolg — dann bleibt er beim Erzeuger (1758h)");
    const paket = { senderDeviceId: A_TABLET, groupId: "KREIS1", id: "gm-1" };
    await empfaenger("empf-group-message", {});
    const mitglieder = [{ deviceId: EMPF }, { deviceId: A_HANDY }];
    const pruefe = (sender, line) => isGroupMessageSenderAuthorized({
      transportPeer: line, senderDeviceId: sender, priorMembers: mitglieder, matches: isSenderAccountProven,
    });
    ok(pruefe(paket.senderDeviceId, A_TABLET) === true,
       "18 group-message b1: der Empfaenger nimmt den Kreis-Text des Tablets an — es steht konto-weit fuer Annas Mitglieds-Eintrag");
    ok(pruefe(A_HANDY, A_TABLET) === false,
       "18 group-message b2 Gegenprobe: truege das Paket den ERZEUGER als Absender, fiele es an Riegel 1 durch — darum sendet das Tablet als es selbst");
    ok(pruefe(FREMD2, FREMD2) === false,
       "18 group-message b3 Gegenprobe: ein fremdes Geraet ueber seine eigene Leitung kommt nicht hinein");
    ok(isSenderAccountProven(A_HANDY, A_TABLET) === true,
       "18 group-message b4: die Ablage unter dem Tablet ist Annas — beide Geraete sind beim Empfaenger eine beglaubigte Person");
    welt("absender");
    alsA(A_TABLET);
    chats.removePendingMessages(raumT, ["gm-1"]);
    ok(!q.loadOrders(EMPF).some((o) => o.receipt === "gm-1"), "18 group-message c: die Quittung auf der Tablet-Leitung raeumt ihn");
  }

  // Und die Gegenprobe fuer Regel 3, ohne die die Gruenen oben nichts hiessen:
  // ohne Vorstellung beim Empfaenger stellt das Tablet keine dieser Sorten zu.
  welt("absender");
  alsA(A_HANDY);
  q.forgetTarget(EMPF, () => false);
  tasks.addTaskPending(raumH, { kind: "task_status_update", taskId: "S9", ackId: "ob-s9",
    msg: { _t: "task_status_update", taskId: "S9", deviceId: A_HANDY, name: "Anna", status: "done", updatedAt: fresh(), _ob: "ob-s9" } });
  alsA(A_TABLET);
  hinaus.length = 0;
  await taskFlush(raumT);
  ok(hinaus.length === 0, "18z Gegenprobe: ohne beglaubigte Vorstellung schickt das Tablet NICHTS — der Auftrag bleibt beim Erzeuger");
  alsA(A_HANDY);
  q.forgetTarget(EMPF, () => false);

  // ── 19) DIE KREIS-SORTEN IM TOPF (4348) ──────────────────────────────────
  //
  // Bis 4348 lagen Pinnwand, „Wer bringt was", „Essen", geteilte Mahlzeiten,
  // Abstimmung, Stundenplan, Kosten und Budget in einer Warteschlange je
  // Paar-Raum auf DIESEM Geraet. Jetzt liegen sie im Topf (Familie `circle`,
  // `circle-pot.ts`) — dieselben drei Haelften wie in Teil 18, je Sorte:
  //   a) das Handy legt ueber den ECHTEN Speicher der Sorte an, das Tablet
  //      laesst den ECHTEN Kreis-Nachsende-Lauf (`flushReceiptQueue`, den der
  //      Hook ruft) ueber SEINEN Raum laufen — hinaus geht das Paket des Handys
  //      mit der Kennung, die das Handy gepraegt hat;
  //   b) der Empfaenger nimmt es ueber die Tablet-Leitung an — die Beine seines
  //      Empfangs in ihrer Reihenfolge (Leitung belegt, Mitglied, Regeln der
  //      Sorte, Ablage) — und legt es unter dem AUTOR ab;
  //   c) die Quittung auf der Tablet-Leitung raeumt den Auftrag fuer beide.
  {
    const kreis = await import("../src/app/lib/circle-receipt-queues.ts");
    const { flushReceiptQueue, receiptOf } = await import("../src/app/lib/circle-receipts.ts");
    const { saveGroupMembers } = await import("../src/app/lib/menschen-group-members.ts");
    const pin = await import("../src/app/lib/pinboard.ts");
    const bring = await import("../src/app/lib/bring-list.ts");
    const food = await import("../src/app/lib/food-offers.ts");
    const meal = await import("../src/app/lib/meal-suggestions.ts");
    const poll = await import("../src/app/lib/poll.ts");
    const tt = await import("../src/app/lib/group-timetable.ts");
    const cost = await import("../src/app/lib/cost-split.ts");
    const budget = await import("../src/app/lib/group-budget.ts");
    // Die Bereichs-Toepfe anmelden, wie die App beim Start — sonst meldet der
    // Verteiler jede Ablage beim Empfaenger als „nicht angemeldet".
    (await import("../src/app/lib/group-area-sync.ts")).initGroupAreaContentSync();
    meal.initMealSuggestionSync();
    (await import("../src/app/lib/sending-ledger.ts")).initSendingLedgerSync();
    const G = "KREIS19";
    const anna = { deviceId: A_HANDY, name: "Anna" };

    welt("absender");
    alsA(A_HANDY);
    q.noteIntroduced(EMPF, true);
    const kreisWelt = () => {
      // Der Kreis beim Empfaenger: Ben und Anna (ihr Handy-Eintrag), Anna ist Kontakt.
      chats.savePersistedChat({ id: G, name: "Grill", avatarUrl: "", isGroup: true, lastMessage: "", time: "", sortKey: 1, unreadCount: 0, roomId: G });
      saveGroupMembers(G, [{ deviceId: EMPF, role: "owner", name: "Ben" }, { deviceId: A_HANDY, role: "member", name: "Anna" }]);
      localStorage.setItem("aregoland_contacts", JSON.stringify([{ deviceId: A_HANDY, displayName: "Anna", publicKeyJwk: autor.main.publicKeyJwk, addedAt: OLD }]));
    };
    const proven = (m, line) => isSenderAccountProven(m.senderDeviceId, line);

    async function kreisFaehrt({ kind, queue, ops, make, park, wire, recv, filed }) {
      welt("absender");
      alsA(A_HANDY);
      const item = make();
      ok(!!item, `19 ${kind} a0: das Handy legt die Sache ueber ihren echten Speicher an`);
      const ob = `ob-19-${kind}`;
      ok(park(raumH, item, ob) === true, `19 ${kind} a1: … und merkt sie fuer Ben vor`);
      const order = q.loadQueueOrders(EMPF, "circle", queue)[0];
      ok(!!order && order.createdBy === A_HANDY && order.family === "circle",
         `19 ${kind} a2: der Eintrag liegt als Auftrag im TOPF (Familie circle, Erzeuger das Handy), nicht unter einem Raum-Schluessel`);
      alsA(A_TABLET);
      const amTablet = ops.load(raumT);
      ok(amTablet.length === 1 && receiptOf(amTablet[0]).ackId === ob,
         `19 ${kind} a3: das TABLET findet ihn unter SEINEM Raum, mit der Kennung des Handys`);
      const raus = [];
      await flushReceiptQueue({
        roomId: raumT, ops, peerAcknowledges: true, items: amTablet,
        send: async (wireItem, obId) => { raus.push({ item: wireItem, ob: obId }); return true; },
        clearOnSendOk: () => { throw new Error("cleared by own send ok"); },
      });
      ok(raus.length === 1 && raus[0].ob === ob, `19 ${kind} a4: der Nachsende-Lauf des Tablets schickt ihn genau einmal, mit derselben Kennung (sie reist, nie neu gepraegt)`);
      ok(raus[0] && !("_receipt" in raus[0].item), `19 ${kind} a5: … ohne die Marken (Zaehler, Frist, Topf-Kennung bleiben bei mir)`);
      ok(q.attemptsOf(q.loadQueueOrders(EMPF, "circle", queue)[0]) === 1,
         `19 ${kind} a6: der Lauf zaehlt im TOPF — der Deckel ist einer je Konto`);
      const msg = raus[0] ? { ...wire(raus[0].item), senderDeviceId: A_TABLET, _ob: ob } : null;
      welt(`empf19-${kind}`);
      if (store.size === 0) await empfaenger(`empf19-${kind}`, {}, kreisWelt);
      ok(!!msg && recv(structuredClone(msg), FREMD2) === false, `19 ${kind} b0 Gegenprobe: ueber eine FREMDE Leitung faellt dasselbe Paket durch`);
      ok(!!msg && recv(structuredClone(msg), A_TABLET) === true, `19 ${kind} b1: ueber die Leitung des TABLETS legt der Empfaenger es ab`);
      ok(filed(), `19 ${kind} b2: … unter dem AUTOR (Annas Handy), nicht als Fremder und nicht unter dem Tablet`);
      welt("absender");
      alsA(A_TABLET);
      ok(kreis.removeCirclePendingByAckIds(raumT, [ob]) === 1, `19 ${kind} c1: die Quittung auf der Tablet-Leitung raeumt den Eintrag`);
      alsA(A_HANDY);
      ok(q.loadQueueOrders(EMPF, "circle", queue).length === 0 && ops.load(raumH).length === 0,
         `19 ${kind} c2: … fuer BEIDE Geraete — auch das Handy hat nichts mehr liegen`);
    }

    await kreisFaehrt({
      kind: "pinboard", queue: "pinboard", ops: kreis.pinboardReceipts,
      make: () => pin.addOwnPinboardEntry(G, { text: "Tor 4711" }, anna),
      park: (r, e, ob) => pin.addPinboardPending(r, e, ob),
      wire: (entry) => ({ _t: "pinboard_post", entry }),
      recv: (m, line) => proven(m, line) && !pin.isPinboardEntryRefused(m.entry) && pin.applyReceivedPinboardEntry(m.entry, line),
      filed: () => pin.loadPinboardEntries(G).some((e) => e.text === "Tor 4711" && e.authorDeviceId === A_HANDY),
    });
    await kreisFaehrt({
      kind: "bring", queue: "bring", ops: kreis.bringReceipts,
      make: () => bring.createBringList(G, "Grillfest", ["Salat"], anna),
      park: (r, l, ob) => bring.addBringPending(r, l, ob),
      wire: (list) => ({ _t: "bring_list_post", list }),
      recv: (m, line) => proven(m, line) && bring.isBringSenderMember(m.list.groupId, m.senderDeviceId)
        && !bring.isBringListRefused(m.list, m.senderDeviceId) && !bring.bringListWaitsForCreator(m.list, m.senderDeviceId)
        && bring.applyReceivedBringList(m.list, m.senderDeviceId),
      filed: () => bring.loadBringLists(G).some((l) => l.title === "Grillfest" && l.createdBy === A_HANDY),
    });
    await kreisFaehrt({
      kind: "food", queue: "food", ops: kreis.foodReceipts,
      make: () => food.createFoodOffer(G, { title: "Spaghetti", iCook: true }, anna),
      park: (r, o, ob) => food.addFoodPending(r, o, ob),
      wire: (offer) => ({ _t: "food_offer_post", offer }),
      recv: (m, line) => proven(m, line) && food.isFoodSenderMember(m.offer.groupId, m.senderDeviceId)
        && !food.isFoodOfferRefused(m.offer, m.senderDeviceId) && !food.foodOfferWaitsForAuthor(m.offer, m.senderDeviceId)
        && food.applyReceivedFoodOffer(m.offer, m.senderDeviceId),
      filed: () => food.loadFoodOffers(G).some((o) => o.title === "Spaghetti" && o.cookDeviceId === A_HANDY),
    });
    await kreisFaehrt({
      kind: "meal", queue: "meal", ops: kreis.mealSuggestionReceipts,
      make: () => meal.buildMealSuggestion([{ name: "Abendessen", from: "18:30", to: "19:15" }], anna),
      park: (r, s, ob) => meal.addMealSuggestionPending(r, s, ob),
      wire: (suggestion) => ({ _t: "meal_suggestion_post", suggestion }),
      recv: (m, line) => proven(m, line) && meal.isMealSuggestionSenderKnown(m.senderDeviceId)
        && meal.applyReceivedMealSuggestion(m.suggestion, m.senderDeviceId),
      filed: () => meal.openMealSuggestions().some((s) => s.meals?.[0]?.name === "Abendessen"),
    });
    await kreisFaehrt({
      kind: "poll", queue: "poll", ops: kreis.pollReceipts,
      make: () => poll.createPoll(G, { question: "Wann?", options: ["Sa", "So"], multi: false }, anna),
      park: (r, p, ob) => poll.addPollPending(r, p, ob),
      wire: (pl) => ({ _t: "poll_post", poll: pl }),
      recv: (m, line) => proven(m, line) && poll.isPollSenderMember(m.poll.groupId, m.senderDeviceId)
        && !poll.isPollRefused(m.poll, m.senderDeviceId) && !poll.pollWaitsForCreator(m.poll, m.senderDeviceId)
        && poll.applyReceivedPoll(m.poll, m.senderDeviceId),
      filed: () => poll.loadPolls(G).some((p) => p.question === "Wann?" && p.createdBy === A_HANDY),
    });
    await kreisFaehrt({
      kind: "timetable", queue: "timetable", ops: kreis.timetableReceipts,
      make: () => tt.createTimetablePlan(G, "Klasse 3b", anna),
      park: (r, p, ob) => tt.addTimetablePending(r, p, ob),
      wire: (plan) => ({ _t: "timetable_plan", plan }),
      recv: (m, line) => proven(m, line) && tt.isTimetableSenderMember(m.plan.groupId, m.senderDeviceId)
        && !tt.isTimetablePlanRefused(m.plan, m.senderDeviceId) && !tt.timetablePlanWaitsForCreator(m.plan, m.senderDeviceId)
        && tt.applyReceivedTimetablePlan(m.plan, m.senderDeviceId),
      filed: () => tt.loadTimetablePlans(G).some((p) => p.name === "Klasse 3b" && p.createdBy === A_HANDY),
    });
    await kreisFaehrt({
      kind: "cost", queue: "cost", ops: kreis.costReceipts,
      make: () => cost.createExpense(G, { note: "Kohle", amountCents: 1200, payerDeviceId: A_HANDY, payerName: "Anna",
        participants: [{ deviceId: A_HANDY, name: "Anna" }, { deviceId: EMPF, name: "Ben" }], splitMode: "equal" }, anna),
      park: (r, e, ob) => cost.addCostPending(r, "expense", e, ob),
      wire: (p) => ({ _t: "cost_item", kind: p.kind, item: p.item }),
      recv: (m, line) => proven(m, line) && cost.isCostSenderMember(m.item.groupId, m.senderDeviceId)
        && !cost.costItemRefusal(m.kind, m.item, m.senderDeviceId) && cost.applyReceivedCostItem(m.kind, m.item, m.senderDeviceId),
      filed: () => cost.loadExpenses(G).some((e) => e.note === "Kohle" && e.payerDeviceId === A_HANDY),
    });
    await kreisFaehrt({
      kind: "budget", queue: "budget", ops: kreis.budgetReceipts,
      make: () => budget.addBudgetExpense({ groupId: G, memberDeviceId: A_HANDY, amountCents: 500, note: "Eis" }),
      park: (r, e, ob) => budget.addBudgetPending(r, { kind: "entry", item: e }, ob),
      wire: (p) => ({ _t: "budget_item", kind: p.kind, item: p.item }),
      recv: (m, line) => proven(m, line) && budget.isBudgetSenderMember(m.item.groupId, m.senderDeviceId)
        && !budget.isBudgetItemMalformed(m.kind, m.item) && budget.applyReceivedBudgetItem(m.kind, m.item, m.senderDeviceId),
      filed: () => budget.loadBudgetLedger(G, A_HANDY).some((e) => e.note === "Eis"),
    });

    // Der Kreis-LEBENSLAUF (4348b): eine Namensaenderung, die Annas Handy fuer Ben
    // vorgemerkt hat. Sein Nachsende-Lauf steht im Hook (`flushGroupEvents`), das
    // Paket baut er mit `groupEventForSend` — das Tablet sendet es als SICH SELBST:
    // der Empfaenger bindet den Absender genau an die Leitung (Schritt 1 seines
    // Empfangs) und liest die Rolle konto-weit (Schritt 2).
    {
      const ge = await import("../src/app/lib/group-event-pending.ts");
      welt("absender");
      alsA(A_HANDY);
      const evt = { _t: "group_event", action: "meta_updated", groupId: G, senderDeviceId: A_HANDY, name: "Grill 2", ts: fresh() };
      ok(ge.addGroupEventPending(raumH, EMPF, evt, "ob-19-timeline") === true, "19 timeline a1: das Handy merkt die Namensaenderung fuer Ben vor");
      const order = q.loadQueueOrders(EMPF, "circle", "timeline")[0];
      ok(!!order && order.createdBy === A_HANDY && order.kind === "group-timeline", "19 timeline a2: … als Auftrag im Topf (Familie circle, Zeile group-timeline)");
      alsA(A_TABLET);
      const amTablet = ge.loadGroupEventPending(raumT);
      ok(amTablet.length === 1 && receiptOf(amTablet[0]).ackId === "ob-19-timeline", "19 timeline a3: das Tablet findet ihn unter SEINEM Raum, mit der Kennung des Handys");
      const raus = [];
      await flushReceiptQueue({
        roomId: raumT, ops: kreis.groupEventReceipts, peerAcknowledges: true, items: amTablet,
        send: async (item, ob) => { raus.push(ge.groupEventForSend(item, A_TABLET, ob)); return true; },
        clearOnSendOk: () => { throw new Error("cleared by own send ok"); },
      });
      const paket = raus[0];
      ok(raus.length === 1 && paket._ob === "ob-19-timeline" && paket.name === "Grill 2",
         "19 timeline a4: der Nachsende-Lauf des Tablets schickt das Ereignis genau einmal, mit derselben Kennung");
      ok(paket?.senderDeviceId === A_TABLET, "19 timeline a5: … als das TABLET (sein eigenes Geraet), nicht als das Handy");
      welt("empf19-pinboard");
      // Schritt (1) des Empfangs: der Absender ist genau die Leitung; Schritt (2): die Rolle konto-weit.
      const bindet = (p, line) => line === p.senderDeviceId;
      const mitglied = (p) => [{ deviceId: EMPF }, { deviceId: A_HANDY }].some((m) => m.deviceId === p.senderDeviceId || isSenderAccountProven(m.deviceId, p.senderDeviceId));
      ok(bindet(paket, A_TABLET) && mitglied(paket), "19 timeline b1: ueber die Tablet-Leitung haelt Schritt 1, und Schritt 2 findet Annas Mitglieds-Eintrag");
      ok(!bindet({ ...paket, senderDeviceId: A_HANDY }, A_TABLET),
         "19 timeline b2 Gegenprobe: truege das Paket den ERZEUGER, fiele es an Schritt 1 durch — darum sendet das Tablet als es selbst");
      ok(!mitglied({ ...paket, senderDeviceId: FREMD2 }), "19 timeline b3 Gegenprobe: ein fremdes Geraet findet keinen Mitglieds-Eintrag");
      welt("absender");
      alsA(A_TABLET);
      ok(kreis.removeCirclePendingByAckIds(raumT, ["ob-19-timeline"]) === 1, "19 timeline c1: die Quittung auf der Tablet-Leitung raeumt den Eintrag");
      alsA(A_HANDY);
      ok(ge.loadGroupEventPending(raumH).length === 0, "19 timeline c2: … fuer BEIDE Geraete");
      // Der Umzug: die alte Warteschlange je Leitung geht einmal in den Topf.
      localStorage.setItem(`aregoland_group_event_pending_${raumH}`, JSON.stringify([{ key: `left:${G}`, evt: { action: "left", groupId: G, senderDeviceId: A_HANDY }, _receipt: { ackId: "ob-19-tl-alt" } }]));
      ok(kreis.migrateLegacyCircleQueues() === 1 && localStorage.getItem(`aregoland_group_event_pending_${raumH}`) === null
         && receiptOf(ge.loadGroupEventPending(raumH)[0]).ackId === "ob-19-tl-alt",
         "19 timeline m: der alte Schluessel geht einmal in den Topf, mit seiner Kennung");
      ge.removeGroupEventPendingForGroup(G);
      ok(ge.loadGroupEventPending(raumH).length === 0, "19 timeline g: der Austritt raeumt die Ereignisse dieses Kreises aus dem Topf");
    }

    // Der Bereichs-SCHALTER (4348d): welche Bereiche Annas Kreis anbietet —
    // nur die Eigentuemerin schaltet (3329at). Der echte Speicher legt ihn in
    // den Topf (Zeile group-area-switch), das Tablet stellt ihn zu, Ben legt
    // ihn ab, weil Annas Konto die Eigentuemerin ist.
    {
      const ga = await import("../src/app/lib/group-areas.ts");
      const { mayChangeGroupAreas } = await import("../src/app/lib/group-area-gate.ts");
      const GS = "KREIS19S";
      welt("absender");
      alsA(A_HANDY);
      const schalter = { groupId: GS, enabled: ["polls", "events"], updatedAt: fresh(), setBy: A_HANDY };
      ok(ga.addGroupAreasPending(raumH, schalter, "ob-19-areas") === true, "19 areas a1: das Handy merkt den Bereichs-Stand fuer Ben vor");
      const order = q.loadQueueOrders(EMPF, "circle", "areas")[0];
      ok(!!order && order.createdBy === A_HANDY && order.kind === "group-area-switch", "19 areas a2: … als Auftrag im Topf (Zeile group-area-switch)");
      alsA(A_TABLET);
      const amTablet = kreis.areaSwitchReceipts.load(raumT);
      ok(amTablet.length === 1 && receiptOf(amTablet[0]).ackId === "ob-19-areas", "19 areas a3: das Tablet findet ihn unter SEINEM Raum, mit der Kennung des Handys");
      const raus = [];
      await flushReceiptQueue({
        roomId: raumT, ops: kreis.areaSwitchReceipts, peerAcknowledges: true, items: amTablet,
        send: async (config, ob) => { raus.push({ _t: "group_areas", senderDeviceId: A_TABLET, config, _ob: ob }); return true; },
        clearOnSendOk: () => { throw new Error("cleared by own send ok"); },
      });
      const paket = raus[0];
      ok(raus.length === 1 && paket._ob === "ob-19-areas" && !("_receipt" in paket.config), "19 areas a4: das Tablet schickt ihn genau einmal, mit derselben Kennung, ohne Marken");
      welt("empf19-areas");
      if (store.size === 0) await empfaenger("empf19-areas", {}, () => {
        chats.savePersistedChat({ id: GS, name: "Schalter", avatarUrl: "", isGroup: true, lastMessage: "", time: "", sortKey: 1, unreadCount: 0, roomId: GS });
        saveGroupMembers(GS, [{ deviceId: A_HANDY, role: "owner", name: "Anna" }, { deviceId: EMPF, role: "member", name: "Ben" }]);
      });
      const nimmt = (p, line) => isSenderAccountProven(p.senderDeviceId, line) && mayChangeGroupAreas(p.config.groupId, p.senderDeviceId)
        && ga.applyIncomingGroupAreaConfig(p.config, p.senderDeviceId);
      ok(nimmt(structuredClone(paket), FREMD2) === false, "19 areas b0 Gegenprobe: ueber eine FREMDE Leitung faellt er durch");
      ok(nimmt(structuredClone(paket), A_TABLET) === true, "19 areas b1: ueber die Tablet-Leitung nimmt Ben ihn an — Annas Konto ist die Eigentuemerin");
      ok(ga.enabledGroupAreas(GS).includes("polls"), "19 areas b2: … und der Kreis bietet bei Ben jetzt die Abstimmung an");
      welt("absender");
      alsA(A_TABLET);
      ok(kreis.removeCirclePendingByAckIds(raumT, ["ob-19-areas"]) === 1, "19 areas c1: die Quittung auf der Tablet-Leitung raeumt den Eintrag");
      alsA(A_HANDY);
      ok(ga.loadGroupAreasPending(raumH).length === 0, "19 areas c2: … fuer BEIDE Geraete");
    }

    // Die MOMENTE (4348c): Post, Herz, Kommentar und Rueckzug eines Moments von
    // Anna. Der wartende Post liegt OHNE Empfaenger-Liste im Topf (sie kommt beim
    // Lesen aus dem Feed, der auf meine Geraete reist); das Tablet stellt alle
    // vier zu, Ben legt sie unter Anna ab.
    {
      const mo = await import("../src/app/lib/moments.ts");
      const GM = "KREIS19M";
      const moment = { id: "mom-19", groupId: GM, authorDeviceId: A_HANDY, authorName: "Anna", text: "Sonne", createdAt: fresh(), updatedAt: fresh(),
        recipients: [{ deviceId: EMPF, name: "Ben" }] };
      const feedKey = "aregoland_moments";
      welt("absender");
      alsA(A_HANDY);
      localStorage.setItem(feedKey, JSON.stringify([moment]));
      const arten = [
        { kind: "post", item: { kind: "post", momentId: moment.id, moment } },
        { kind: "react", item: { kind: "react", momentId: moment.id, msg: { _t: "moment_react", momentId: moment.id, deviceId: A_HANDY, name: "Anna", on: true, at: fresh() } } },
        { kind: "comment", item: { kind: "comment", momentId: moment.id, msg: { _t: "moment_comment", momentId: moment.id, comment: { id: "cm-19", authorDeviceId: A_HANDY, authorName: "Anna", text: "Schoen", createdAt: fresh() } } } },
        { kind: "revoke", item: { kind: "revoke", momentId: moment.id, groupId: GM, msg: { _t: "moment_revoke", momentId: moment.id, authorDeviceId: A_HANDY, deletedAt: fresh() } } },
      ];
      welt("empf19-moment");
      if (store.size === 0) await empfaenger("empf19-moment", {}, () => {
        chats.savePersistedChat({ id: GM, name: "Momente", avatarUrl: "", isGroup: true, lastMessage: "", time: "", sortKey: 1, unreadCount: 0, roomId: GM });
        saveGroupMembers(GM, [{ deviceId: A_HANDY, role: "owner", name: "Anna" }, { deviceId: EMPF, role: "member", name: "Ben" }]);
      });
      const nimmt = {
        post: async (m, line) => !!(await mo.applyReceivedMoment(m, line)),
        react: async (m, line) => mo.applyMomentReaction(m, line),
        comment: async (m, line) => mo.applyMomentComment(m, line),
        revoke: async (m, line) => mo.applyRemoteMomentRevoke(m, line),
      };
      const liegt = {
        post: () => mo.loadMoments().some((m) => m.id === moment.id && m.authorDeviceId === A_HANDY),
        react: () => !!mo.loadMoments().find((m) => m.id === moment.id)?.hearts?.some?.((h) => h.deviceId === A_HANDY && h.on !== false),
        comment: () => !!mo.loadMoments().find((m) => m.id === moment.id)?.comments?.some?.((c) => c.id === "cm-19" && c.authorDeviceId === A_HANDY),
        revoke: () => !mo.loadMoments().some((m) => m.id === moment.id),
      };
      for (const { kind, item } of arten) {
        welt("absender");
        alsA(A_HANDY);
        const ob = `ob-19-mom-${kind}`;
        ok(mo.addMomentPending(raumH, item, ob) === true, `19 moment ${kind} a1: das Handy merkt ihn fuer Ben vor`);
        const order = q.loadQueueOrders(EMPF, "circle", "moment").find((o) => o.order.item?.kind === kind);
        ok(!!order && order.createdBy === A_HANDY && order.kind === "group-moment", `19 moment ${kind} a2: … als Auftrag im Topf (Zeile group-moment)`);
        if (kind === "post") ok(order && !("recipients" in order.order.item.moment), "19 moment post a2b: der Post liegt OHNE Empfaenger-Liste im Topf");
        alsA(A_TABLET);
        const amTablet = kreis.momentReceipts.load(raumT).filter((x) => x.kind === kind);
        ok(amTablet.length === 1 && receiptOf(amTablet[0]).ackId === ob, `19 moment ${kind} a3: das Tablet findet ihn, mit der Kennung des Handys`);
        if (kind === "post") ok(amTablet[0]?.moment?.recipients?.[0]?.deviceId === EMPF, "19 moment post a3b: … mit der Empfaenger-Liste aus dem Feed");
        const raus = [];
        await flushReceiptQueue({
          roomId: raumT, ops: kreis.momentReceipts, peerAcknowledges: true, items: amTablet,
          send: async (x, obId) => { raus.push({ x, ob: obId }); return true; },
          clearOnSendOk: () => { throw new Error("cleared by own send ok"); },
        });
        ok(raus.length === 1 && raus[0].ob === ob, `19 moment ${kind} a4: das Tablet schickt ihn genau einmal, mit derselben Kennung`);
        const paket = raus[0] ? (kind === "post" ? raus[0].x.moment : { ...raus[0].x.msg, _ob: ob }) : null;
        welt("empf19-moment");
        ok(!!paket && (await nimmt[kind](structuredClone(paket), FREMD2)) === false, `19 moment ${kind} b0 Gegenprobe: ueber eine FREMDE Leitung faellt er durch`);
        ok(!!paket && (await nimmt[kind](structuredClone(paket), A_TABLET)) === true, `19 moment ${kind} b1: ueber die Tablet-Leitung legt Ben ihn ab`);
        ok(liegt[kind](), `19 moment ${kind} b2: … unter Anna`);
        welt("absender");
        alsA(A_TABLET);
        ok(kreis.removeCirclePendingByAckIds(raumT, [ob]) >= 1, `19 moment ${kind} c1: die Quittung auf der Tablet-Leitung raeumt den Eintrag`);
        alsA(A_HANDY);
        ok(!mo.loadMomentPending(raumH).some((x) => x.kind === kind), `19 moment ${kind} c2: … fuer BEIDE Geraete`);
      }
    }

    // Regel 3 und die Bremse — dieselben wie fuer jede Familie des Topfs.
    welt("absender");
    alsA(A_HANDY);
    const e9 = pin.addOwnPinboardEntry(G, { text: "Nur vom Handy" }, anna);
    pin.addPinboardPending(raumH, e9, "ob-19-gate");
    q.forgetTarget(EMPF, () => false);
    pin.addPinboardPending(raumH, e9, "ob-19-gate");
    alsA(A_TABLET);
    let raus = 0;
    const lauf = (raum) => flushReceiptQueue({
      roomId: raum, ops: kreis.pinboardReceipts, peerAcknowledges: true, items: kreis.pinboardReceipts.load(raum),
      send: async () => { raus++; return true; }, clearOnSendOk: () => {},
    });
    await lauf(raumT);
    ok(raus === 0, "19z1 Gegenprobe Regel 3: ohne beglaubigte Vorstellung schickt das Tablet NICHTS — der Eintrag bleibt beim Erzeuger");
    alsA(A_HANDY);
    await lauf(raumH);
    ok(raus === 1, "19z2: das Handy (Erzeuger) schickt ihn wie bisher");
    q.noteIntroduced(EMPF, true);
    alsA(A_TABLET);
    await lauf(raumT);
    ok(raus === 1, "19z3 Bremse: das Tablet sieht den Versuch des Handys zum ersten Mal und setzt diese Runde aus");
    alsA(A_HANDY);
    const gegen = pin.loadPinboardPending(raumH)[0];
    ok(receiptOf(gegen).attempts === 1 && kreis.pinboardReceipts.bumpAttempts(raumH, "ob-19-gate") === 2,
       "19z4: der Zaehler liest sich aus dem Topf und zaehlt dort weiter");
    alsA(A_TABLET);
    ok(receiptOf(pin.loadPinboardPending(raumT)[0]).attempts === 2, "19z5: … und das Tablet sieht dieselbe Summe");
    // „Erneut senden" hebt die Frist — eine neue Runde, der Zaehler von vorn.
    const frist = Date.now() - 1;
    kreis.pinboardReceipts.endTrying(raumT, "ob-19-gate", frist);
    ok(q.loadQueueOrders(EMPF, "circle", "pinboard")[0]?.triesUntil === frist, "19z6: das Ende des Versuchens steht im Topf (`triesUntil`), fuer jedes Geraet");
    ok(kreis.pinboardReceipts.reopenEnded(raumT, () => true) === 1, "19z7: „Erneut senden\" oeffnet ihn wieder");
    const neu = q.loadQueueOrders(EMPF, "circle", "pinboard")[0];
    ok(neu.round === 1 && q.attemptsOf(neu) === 0 && neu.triesUntil > Date.now(),
       "19z8: … als neue Runde mit frischer Frist und Zaehler null — sie gewinnt ueber eine aeltere Abschrift");
    kreis.removeCirclePendingByAckIds(raumT, ["ob-19-gate"]);

    // Der Umzug: der alte Raum-Schluessel geht einmal in den Topf, mit seinen Marken.
    alsA(A_HANDY);
    const alt = { ...pin.addOwnPinboardEntry(G, { text: "Von vorher" }, anna),
      _receipt: { ackId: "ob-19-alt", attempts: 3, triesUntil: Date.now() + 3_600_000 } };
    localStorage.setItem(`aregoland_pinboard_pending_${raumH}`, JSON.stringify([alt]));
    localStorage.setItem("aregoland_pinboard_pending_kein-raum", JSON.stringify([alt]));
    ok(kreis.migrateLegacyCircleQueues() === 1, "19m1: der Umzug hebt den einen wartenden Eintrag");
    ok(localStorage.getItem(`aregoland_pinboard_pending_${raumH}`) === null, "19m2: … und loescht den alten Schluessel");
    ok(localStorage.getItem("aregoland_pinboard_pending_kein-raum") !== null, "19m3: ein Schluessel ohne Paar-Raum dieses Kontos bleibt liegen, statt still verworfen zu werden");
    const gehoben = q.loadQueueOrders(EMPF, "circle", "pinboard")[0];
    ok(gehoben?.receipt && receiptOf(pin.loadPinboardPending(raumH)[0]).ackId === "ob-19-alt" && q.attemptsOf(gehoben) === 3
       && gehoben.triesUntil === alt._receipt.triesUntil,
       "19m4: Kennung, Zaehler und Frist ziehen mit — ein Umzug ist kein neuer Versand");
    ok(kreis.migrateLegacyCircleQueues() === 0 && q.loadQueueOrders(EMPF, "circle", "pinboard").length === 1, "19m5: ein zweiter Start hebt nichts doppelt");
    localStorage.removeItem("aregoland_pinboard_pending_kein-raum");
    kreis.removeCirclePendingByAckIds(raumH, ["ob-19-alt"]);

    // Der eigene Austritt raeumt die wartenden Eintraege DIESES Kreises aus dem Topf — die eines anderen bleiben.
    pin.addPinboardPending(raumH, pin.addOwnPinboardEntry(G, { text: "Weg" }, anna), "ob-19-g1");
    pin.addPinboardPending(raumH, pin.addOwnPinboardEntry("KREIS19B", { text: "Bleibt" }, anna), "ob-19-g2");
    pin.removeGroupPinboardLocal(G);
    const rest = pin.loadPinboardPending(raumH);
    ok(rest.length === 1 && rest[0].groupId === "KREIS19B" && q.loadQueueOrders(EMPF, "circle", "pinboard").length === 1,
       "19g: der Austritt aus einem Kreis nimmt nur SEINE wartenden Eintraege aus dem Topf");
    kreis.removeCirclePendingByAckIds(raumH, ["ob-19-g2"]);
  }

  // ── 20) DIE CHAT-SIGNALE IM TOPF (4349) ───────────────────────────────────
  //
  // Bearbeiten, Loeschen einer Nachricht und „Fuer beide loeschen" lagen bis
  // 4349 auf DIESEM Geraet (oder gar nicht: das Loeschen hatte keine
  // Warteschlange). Jetzt liegen sie im Topf (Familie `chat`, `chat-signals.ts`)
  // — dieselben drei Haelften wie in 18/19:
  //   a) das Handy legt ueber den ECHTEN Speicher an, das Tablet laesst den
  //      ECHTEN Nachsende-Lauf (`flushReceiptQueue`) ueber SEINEN Raum laufen;
  //   b) der Empfaenger nimmt es ueber die Tablet-Leitung an
  //      (`chat-signals-receive.ts`) und aendert die Nachricht des AUTORS — in
  //      der Unterhaltung, in der sie liegt; eine fremde Leitung trifft sie nicht;
  //   c) die Quittung auf der Tablet-Leitung raeumt den Auftrag fuer beide.
  {
    const sig = await import("../src/app/lib/chat-signals.ts");
    const rx = await import("../src/app/lib/chat-signals-receive.ts");
    const chats = await import("../src/app/lib/chats.ts");
    const { flushReceiptQueue, receiptOf } = await import("../src/app/lib/circle-receipts.ts");
    const nachricht = (id, sender, text) => ({ id, text, sender, timestamp: OLD, status: "delivered", type: "text" });
    const raumF = [FREMD2, EMPF].sort().join(":");

    /** Eine Sorte: anlegen (Handy), zustellen (Tablet), annehmen (Ben), raeumen. */
    async function signal({ name, queue, ops, park, ob, wire, recv, seed, filed }) {
      welt("absender");
      alsA(A_HANDY);
      ok(park() === true, `20 ${name} a1: das Handy legt das Signal fuer Ben an`);
      const order = q.loadQueueOrders(EMPF, "chat", queue)[0];
      ok(!!order && order.createdBy === A_HANDY && order.family === "chat" && order.kind === ops.kind,
        `20 ${name} a2: … als Auftrag im Topf (Familie chat, Zeile ${ops.kind})`);
      ok(!q.isCircleOrder(order), `20 ${name} a3: … und kein Kreis-Auftrag (ein entfernter Kontakt nimmt ihn mit)`);
      alsA(A_TABLET);
      const amTablet = ops.load(raumT);
      ok(amTablet.length === 1 && receiptOf(amTablet[0]).ackId === ob, `20 ${name} a4: das Tablet findet ihn unter SEINEM Raum, mit der Kennung des Handys`);
      const raus = [];
      await flushReceiptQueue({
        roomId: raumT, ops, peerAcknowledges: true, items: amTablet,
        send: async (item, o) => { raus.push({ ...wire(item), _ob: o }); return true; },
        clearOnSendOk: () => { throw new Error("cleared by own send ok"); },
      });
      const paket = raus[0];
      ok(raus.length === 1 && paket._ob === ob && !("_receipt" in paket), `20 ${name} a5: das Tablet schickt es genau einmal, mit derselben Kennung, ohne Marken`);
      welt(`empf20-${name}`);
      if (store.size === 0) await empfaenger(`empf20-${name}`, {}, () => { chats.saveHistory(raumH, seed()); });
      const fremd = recv(structuredClone(paket), raumF);
      ok(fremd.verdict.filed !== "yes" || !fremd.changed, `20 ${name} b0 Gegenprobe: ueber eine FREMDE Leitung trifft es Annas Nachricht nicht`);
      const an = recv(structuredClone(paket), raumT);
      ok(an.verdict.filed === "yes" && an.roomId === raumH, `20 ${name} b1: ueber die Tablet-Leitung legt Ben es ab — in Annas Unterhaltung (${an.roomId === raumH ? "ja" : an.roomId})`);
      ok(filed(), `20 ${name} b2: … und die Nachricht des AUTORS ist geaendert`);
      welt("absender");
      alsA(A_TABLET);
      ok(sig.removeChatSignalsByAckIds(raumT, [ob]) === 1, `20 ${name} c1: die Quittung auf der Tablet-Leitung raeumt den Eintrag`);
      alsA(A_HANDY);
      ok(ops.load(raumH).length === 0, `20 ${name} c2: … fuer BEIDE Geraete`);
    }

    await signal({
      name: "edit", queue: "edit", ops: sig.editReceipts, ob: "ob-20-edit",
      park: () => sig.addEditPending(raumH, "m20", "neuer Text", "ob-20-edit"),
      wire: (item) => ({ msgId: item.msgId, text: item.text }),
      recv: (p, line) => rx.applyIncomingEdit(line, p.msgId, p.text),
      seed: () => [nachricht("m20", "them", "alter Text")],
      filed: () => chats.loadHistory(raumH).find((m) => m.id === "m20")?.text === "neuer Text",
    });
    // Das eigene Wort ist nicht das des Absenders: eine Korrektur fuer MEINE
    // Nachricht legt Ben nicht ab — und quittiert das als endgueltig.
    {
      welt("empf20-edit");
      chats.saveHistory(raumH, [...chats.loadHistory(raumH), nachricht("m20me", "me", "von Ben")]);
      const v = rx.applyIncomingEdit(raumT, "m20me", "umgeschrieben");
      ok(v.verdict.filed === "never" && chats.loadHistory(raumH).find((m) => m.id === "m20me")?.text === "von Ben",
        "20 edit d1: eine Korrektur fuer Bens EIGENE Nachricht aendert nichts (bis 4349 haette sie es)");
      const fehlt = rx.applyIncomingEdit(raumT, "m20-kommt-noch", "x");
      ok(fehlt.verdict.filed === "not-yet", "20 edit d2: fuer eine Nachricht, die noch nicht da ist, keine Quittung — die Korrektur kommt wieder");
    }

    await signal({
      name: "delete", queue: "delete", ops: sig.deleteReceipts, ob: "ob-20-del",
      park: () => sig.addDeletePending(raumH, "m20d", "ob-20-del"),
      wire: (item) => ({ msgId: item.msgId }),
      recv: (p, line) => rx.applyIncomingDelete(line, p.msgId),
      seed: () => [nachricht("m20d", "them", "weg damit"), nachricht("m20k", "them", "bleibt")],
      filed: () => !chats.loadHistory(raumH).some((m) => m.id === "m20d") && chats.loadHistory(raumH).some((m) => m.id === "m20k"),
    });

    await signal({
      name: "clear", queue: "clear", ops: sig.chatClearReceipts, ob: "ob-20-clear",
      park: () => sig.savePendingChatClear(raumH, "ob-20-clear"),
      wire: () => ({ roomId: raumT }),
      recv: (p, line) => (line === raumF ? { verdict: { filed: "no" }, changed: false, roomId: raumF } : rx.applyIncomingChatClear(line)),
      seed: () => [nachricht("m20c", "them", "alles weg")],
      filed: () => chats.loadHistory(raumH).length === 0,
    });

    // Eine Gegenseite VOR 4349 quittiert nicht: der eigene Sende-Erfolg raeumt, wie bisher.
    welt("absender");
    alsA(A_HANDY);
    sig.addEditPending(raumH, "m20alt", "fuer alte App");
    let geraeumt = 0;
    await flushReceiptQueue({
      roomId: raumH, ops: sig.editReceipts, peerAcknowledges: false, items: sig.loadEditPending(raumH),
      send: async (_item, o) => o === null,
      clearOnSendOk: (item) => { geraeumt++; sig.removeEditPending(raumH, item.msgId); },
    });
    ok(geraeumt === 1 && sig.loadEditPending(raumH).length === 0, "20 alt: gegen eine App vor 4349 geht es ohne Kennung hinaus und raeumt beim Senden");

    // Der Umzug: die alte Korrektur-Warteschlange und die alte „Fuer beide loeschen"-Marke gehen einmal in den Topf.
    localStorage.setItem(`aregoland_edit_pending_${raumH}`, JSON.stringify([{ msgId: "m20u", text: "vorher" }]));
    localStorage.setItem(`aregoland_pend_clear_${raumH}`, "1");
    ok(sig.migrateLegacyChatSignals() === 2, "20m1: der Umzug hebt die Korrektur und die Marke");
    ok(localStorage.getItem(`aregoland_edit_pending_${raumH}`) === null && localStorage.getItem(`aregoland_pend_clear_${raumH}`) === null,
      "20m2: … und loescht die alten Schluessel");
    ok(sig.loadEditPending(raumH).some((x) => x.msgId === "m20u" && x.text === "vorher") && sig.hasPendingChatClear(raumH),
      "20m3: beide liegen jetzt im Topf");
    ok(sig.migrateLegacyChatSignals() === 0, "20m4: ein zweiter Start hebt nichts doppelt");
    q.forgetTarget(EMPF, () => false);
    ok(q.loadOrdersOfFamily("chat").length === 0, "20f: das Entfernen der Person nimmt die Chat-Signale mit");
  }

  // ── 21) DIE VERLAUF-RUECKHOLUNG IM TOPF (4349b) ────────────────────────────
  //
  // Die Frage eines leeren Geraets und das Ja des Kontakts lagen bis 4349b je
  // auf dem Geraet, das sie schrieb. Jetzt sind sie Auftraege des Topfs (Familie
  // `chat`, Schlangen `restore-ask` / `restore-grant`):
  //   Frage: das Handy fragt, das Tablet stellt zu — die Frage nennt das HANDY,
  //     Ben bindet sie an Annas Konto und antwortet dem Handy, eine fremde Leitung
  //     faellt durch;
  //   Ja: Anna (Handy) sagt Ja zu Bens Frage, das Tablet stellt zu und baut die
  //     Pakete aus SEINER Abschrift des Chats; Ben legt den Verlauf ab und
  //     quittiert erst das vollstaendige — die Quittung raeumt fuer beide.
  {
    const sig = await import("../src/app/lib/chat-signals.ts");
    const rx = await import("../src/app/lib/chat-signals-receive.ts");
    const hr = await import("../src/app/lib/history-restore.ts");
    const chats = await import("../src/app/lib/chats.ts");
    const { flushReceiptQueue, receiptOf } = await import("../src/app/lib/circle-receipts.ts");
    const nachricht = (id, sender, text) => ({ id, text, sender, timestamp: OLD, status: "delivered", type: "text" });
    const raumF = [FREMD2, EMPF].sort().join(":");

    // Frage. Part 20 forgot Ben at its end — the phone introduces us again (rule 3).
    welt("absender");
    alsA(A_HANDY);
    q.noteIntroduced(EMPF, true);
    ok(sig.addRestoreAskPending(raumH, { requestId: "rq21", askedBy: A_HANDY }, "ob-21-ask") === true, "21 ask a1: das Handy legt seine Frage fuer Ben an");
    const askOrder = q.loadQueueOrders(EMPF, "chat", "restore-ask")[0];
    ok(!!askOrder && askOrder.kind === "history-restore-ask" && askOrder.createdBy === A_HANDY, "21 ask a2: … als Auftrag im Topf (Zeile history-restore-ask)");
    alsA(A_TABLET);
    const fragen = [];
    await flushReceiptQueue({
      roomId: raumT, ops: sig.restoreAskReceipts, peerAcknowledges: true, items: sig.restoreAskReceipts.load(raumT),
      send: async (item, o) => { fragen.push({ fromDeviceId: item.askedBy, requestId: item.requestId, _ob: o }); return true; },
      clearOnSendOk: () => { throw new Error("cleared by own send ok"); },
    });
    ok(fragen.length === 1 && fragen[0]._ob === "ob-21-ask" && fragen[0].fromDeviceId === A_HANDY,
      "21 ask a3: das Tablet stellt sie zu — mit der Kennung des Handys, und sie nennt das HANDY als Fragenden");
    welt("empf21");
    if (store.size === 0) await empfaenger("empf21", {}, () => {});
    ok(rx.restoreAskerRoom(raumF, A_HANDY) === null, "21 ask b0 Gegenprobe: ueber eine FREMDE Leitung wird Annas Handy nicht angenommen");
    const gebunden = rx.restoreAskerRoom(raumT, A_HANDY);
    ok(gebunden?.asker === A_HANDY && gebunden?.roomId === raumH, "21 ask b1: ueber die Tablet-Leitung bindet Ben die Frage an Annas Konto — die Antwort geht an das HANDY");
    welt("absender");
    alsA(A_TABLET);
    ok(sig.removeChatSignalsByAckIds(raumT, ["ob-21-ask"]) === 1, "21 ask c1: die Quittung auf der Tablet-Leitung raeumt die Frage");
    alsA(A_HANDY);
    ok(sig.loadRestoreAskPending(raumH).length === 0, "21 ask c2: … fuer BEIDE Geraete");

    // Ja
    welt("absender");
    alsA(A_HANDY);
    ok(sig.addRestoreGrantPending(raumH, { requestId: "rq21g", grantedAt: Date.now() }, "ob-21-grant") === true, "21 grant a1: Annas Handy legt sein Ja fuer Bens Geraet an");
    const grantOrder = q.loadQueueOrders(EMPF, "chat", "restore-grant")[0];
    ok(!!grantOrder && grantOrder.kind === "history-restore-grant" && JSON.stringify(grantOrder.order).length < 400,
      "21 grant a2: … als Auftrag im Topf, OHNE Nachrichten (er bleibt klein)");
    alsA(A_TABLET);
    // Die Abschrift des Tablets: sein Chat mit Ben (wie ihn der Spiegel ihm gab).
    chats.saveHistory(raumT, [nachricht("g1", "me", "Anna sagt hallo"), nachricht("g2", "them", "Ben antwortet")], { mirror: false });
    const pakete = [];
    await flushReceiptQueue({
      roomId: raumT, ops: sig.restoreGrantReceipts, peerAcknowledges: true, items: sig.restoreGrantReceipts.load(raumT),
      send: async (item, o) => {
        const teile = hr.buildRestorePackets(raumT);
        teile.forEach((m, idx) => pakete.push({ requestId: item.requestId, idx, total: teile.length, messages: m, _ob: o }));
        return true;
      },
      clearOnSendOk: () => { throw new Error("cleared by own send ok"); },
    });
    ok(pakete.length === 1 && pakete[0]._ob === "ob-21-grant" && pakete[0].messages.length === 2,
      "21 grant a3: das Tablet baut die Pakete aus SEINER Abschrift und schickt sie mit der Kennung des Handys");
    welt("empf21");
    hr.noteRestoreAsk(raumH, raumH);
    ok(hr.isRestoreAskOpen(rx.chatRoomOfLine(raumT), "rq21g") === false, "21 grant b0 Gegenprobe: eine Antwort auf eine andere Anfrage passt nicht");
    const offen = JSON.parse(localStorage.getItem(`aregoland_history_restore_ask_${raumH}`));
    localStorage.setItem(`aregoland_history_restore_ask_${raumH}`, JSON.stringify({ ...offen, requestId: "rq21g" }));
    const kanon = rx.chatRoomOfLine(raumT);
    ok(kanon === raumH && hr.isRestoreAskOpen(kanon, "rq21g"), "21 grant b1: ueber die Tablet-Leitung findet Ben seine EIGENE offene Frage (in Annas Unterhaltung)");
    const r = hr.stageRestorePacketFull({ canonicalRoomId: kanon, ...pakete[0] });
    ok(r.complete && r.added === 2 && chats.loadHistory(raumH).find((m) => m.id === "g1")?.sender === "them",
      "21 grant b2: der Verlauf ist vollstaendig da (Seiten gedreht) — erst jetzt wird quittiert");
    welt("absender");
    alsA(A_TABLET);
    ok(sig.removeChatSignalsByAckIds(raumT, ["ob-21-grant"]) === 1, "21 grant c1: die Quittung raeumt das Ja");
    alsA(A_HANDY);
    ok(sig.loadRestoreGrantPending(raumH).length === 0 && hr.loadRestoreGrant(raumH) === null, "21 grant c2: … fuer BEIDE Geraete");

    // Der Umzug: ein altes Ja geht einmal in den Topf.
    localStorage.setItem(`aregoland_history_restore_grant_${raumH}`, JSON.stringify({ requestId: "rq21m", canonicalRoomId: raumH, grantedAt: Date.now() }));
    ok(hr.migrateLegacyRestore() === 1 && hr.loadRestoreGrant(raumH)?.requestId === "rq21m"
      && localStorage.getItem(`aregoland_history_restore_grant_${raumH}`) === null, "21m: das alte Ja zieht einmal in den Topf");
    q.forgetTarget(EMPF, () => false);
  }

  // ── 22) DIE GEMEINSAMEN TERMINE ZURUECK (4349c) ────────────────────────────
  //
  // Bens leeres Geraet hat gefragt; Annas Handy schuldet ihm die gemeinsamen
  // Termine. Bis 4349c lag der Auftrag im Speicher des Kerns auf dem Handy;
  // jetzt ist er ein Auftrag des Topfs (Schlange `resync`), ohne Termine: das
  // Tablet stellt zu und baut die Pakete aus SEINEM Kalender — ein Termin, den
  // das Handy organisiert, gehoert Annas Konto und reist mit. Ben legt ihn ab.
  {
    const sig = await import("../src/app/lib/chat-signals.ts");
    const cr = await import("../src/app/lib/calendar-resync.ts");
    const { flushReceiptQueue, receiptOf } = await import("../src/app/lib/circle-receipts.ts");
    welt("absender");
    alsA(A_HANDY);
    q.noteIntroduced(EMPF, true);
    // Annas Geraete kennen einander (der Geraete-Abgleich): beide sind „ich".
    localStorage.setItem("aregoland_device_sync_known_devices", JSON.stringify([A_HANDY, A_TABLET]));
    const tag = new Date(Date.now() + 3 * 86_400_000);
    const iso = `${tag.getFullYear()}-${String(tag.getMonth() + 1).padStart(2, "0")}-${String(tag.getDate()).padStart(2, "0")}`;
    localStorage.setItem("aregoland_calendar_events", JSON.stringify([
      { id: "e22", title: "Kino", date: iso, startTime: "20:00", duration: "2h", reminder: "none", color: "blue",
        organizerDeviceId: A_HANDY, invitees: [{ deviceId: EMPF, displayName: "Ben", status: "accepted" }] },
    ]));
    ok(sig.addCalendarResyncPending(raumH, { requestId: "rq22", createdAt: Date.now() }, "ob-22") === true, "22 a1: das Handy legt den Termin-Ruecklauf fuer Bens Geraet an");
    const order = q.loadQueueOrders(EMPF, "chat", "resync")[0];
    ok(!!order && order.kind === "calendar-resync" && !JSON.stringify(order.order).includes("Kino"), "22 a2: … als Auftrag im Topf, OHNE Termine");
    alsA(A_TABLET);
    const amTablet = sig.calendarResyncReceipts.load(raumT);
    ok(amTablet.length === 1 && receiptOf(amTablet[0]).ackId === "ob-22", "22 a3: das Tablet findet ihn unter SEINEM Raum, mit der Kennung des Handys");
    const pakete = [];
    await flushReceiptQueue({
      roomId: raumT, ops: sig.calendarResyncReceipts, peerAcknowledges: true, items: amTablet,
      send: async (item, o) => (await cr.sendCalendarResyncPackets({
        requestId: item.requestId, peerId: EMPF, myDeviceId: A_TABLET, myName: "Anna",
        send: async (p) => { pakete.push({ ...p, _ob: o }); return true; },
      })) === "done",
      clearOnSendOk: () => { throw new Error("cleared by own send ok"); },
    });
    const einladungen = pakete.flatMap((p) => p.invites);
    ok(pakete.length >= 1 && pakete.every((p) => p._ob === "ob-22") && einladungen.some((i) => i.eventId === "e22"),
      "22 a4: das Tablet baut die Pakete aus SEINEM Kalender — der Termin des Handys reist mit, unter der Kennung des Handys");
    welt("empf22");
    if (store.size === 0) await empfaenger("empf22", {}, () => {
      localStorage.setItem("aregoland_calendar_invitations", JSON.stringify([]));
    });
    ok(cr.applyResyncInvites({ invites: structuredClone(einladungen), peerId: FREMD2 }) === 0, "22 b0 Gegenprobe: ueber eine FREMDE Leitung legt Ben nichts an");
    ok(cr.applyResyncInvites({ invites: structuredClone(einladungen), peerId: A_TABLET }) === 1, "22 b1: ueber die Tablet-Leitung legt Ben die Einladung an — der Organisator ist Annas Konto");
    welt("absender");
    alsA(A_TABLET);
    ok(sig.removeChatSignalsByAckIds(raumT, ["ob-22"]) === 1, "22 c1: die Quittung (mit dem letzten Paket) raeumt den Auftrag");
    alsA(A_HANDY);
    ok(cr.loadCalendarResync(raumH) === null, "22 c2: … fuer BEIDE Geraete");
    q.forgetTarget(EMPF, () => false);
  }

  // ── 23) BUCHUNG UND ABWESENHEIT EINES HAUSES IM TOPF (4350a) ───────────────
  //
  // Bis 4350a lag eine Haus-Buchung (6.12) oder -Abwesenheit (6.11) nur auf dem
  // Geraet, das sie schrieb (`aregoland_booking_pending_<raum>`), ohne Quittung
  // und ohne Frist. Jetzt ist sie ein Auftrag des Topfs (Familie `house`):
  //   a) das Handy legt sie ueber den ECHTEN Speicher an, das Tablet laesst den
  //      ECHTEN Nachsende-Lauf ueber SEINEN Raum laufen — die Nachricht spricht
  //      weiter fuer das Handy (`memberId` / `reportedBy`), mit dessen Kennung;
  //   b) der Empfaenger nimmt sie ueber die Tablet-Leitung an, weil das Tablet
  //      ein belegtes Geraet desselben Kontos ist — ueber eine FREMDE Leitung nicht;
  //   c) die Quittung auf der Tablet-Leitung raeumt den Auftrag fuer beide.
  {
    const bp = await import("../src/app/lib/booking-pending.ts");
    const ap = await import("../src/app/lib/absence-pending.ts");
    const hr = await import("../src/app/lib/house-relay-pending.ts");
    const bs = await import("../src/app/lib/booking-sync.ts");
    const as = await import("../src/app/lib/absence-sync.ts");
    const { receiptOf } = await import("../src/app/lib/circle-receipts.ts");
    welt("absender");
    alsA(A_HANDY);
    q.noteIntroduced(EMPF, true);
    const leitungAus = (raus, ack) => ({
      sendBookingRelay: async (room, msg) => { raus.push({ room, msg }); return true; },
      sendAbsenceRelay: async (room, msg) => { raus.push({ room, msg }); return true; },
      peerSupportsHouseRelayAck: () => ack,
    });
    const sorten = [
      { name: "booking", mod: bp, add: bp.addBookingPending, load: bp.loadBookingPending, flush: bp.flushBookingPendingQueue,
        remove: bp.removeBookingPending, keyOf: bp.bookingPendingKey, fromPeer: bs.bookingRelayFromPeer, actor: bs.bookingRelayActor,
        msg: (who, slot = "s1") => ({ kind: "book_slot", spaceId: "HAUS23", templateId: "t23", slotId: slot, memberId: who }),
        migrate: bp.migrateLegacyBookingPending, prefix: "aregoland_booking_pending_" },
      { name: "absence", mod: ap, add: ap.addAbsencePending, load: ap.loadAbsencePending, flush: ap.flushAbsencePendingQueue,
        remove: ap.removeAbsencePending, keyOf: ap.absencePendingKey, fromPeer: as.absenceRelayFromPeer, actor: as.absenceRelayActor,
        msg: (who, id = "w1") => ({ kind: "withdraw", spaceId: "HAUS23", absenceId: id, reportedBy: who }),
        migrate: ap.migrateLegacyAbsencePending, prefix: "aregoland_absence_pending_" },
    ];
    for (const k of sorten) {
      welt("absender");
      alsA(A_HANDY);
      const ob = `ob-23-${k.name}`;
      const msg = k.msg(A_HANDY);
      ok(k.add(raumH, msg, ob) === true, `23 ${k.name} a1: das Handy legt die Nachricht fuer Bens Geraet an`);
      const order = q.loadQueueOrders(EMPF, "house", k.name)[0];
      ok(!!order && order.family === "house" && order.kind === k.name && order.createdBy === A_HANDY,
        `23 ${k.name} a2: … als Auftrag im Topf (Familie house, Zeile ${k.name})`);
      ok(q.isCircleOrder(order) === true, `23 ${k.name} a3: … der einem entfernten Kontakt NICHT mitgenommen wird (er dient dem Haus)`);
      alsA(A_TABLET);
      const amTablet = k.load(raumT);
      ok(amTablet.length === 1 && receiptOf(amTablet[0]).ackId === ob, `23 ${k.name} a4: das Tablet findet ihn unter SEINEM Raum, mit der Kennung des Handys`);
      const raus = [];
      await k.flush(leitungAus(raus, true), raumT);
      ok(raus.length === 1 && raus[0].msg._ob === ob && !("_receipt" in raus[0].msg) && k.actor(raus[0].msg) === A_HANDY,
        `23 ${k.name} a5: das Tablet schickt sie genau einmal, mit derselben Kennung, ohne Marken, im Namen des Handys`);
      ok(k.load(raumT).length === 1, `23 ${k.name} a6: … und sie bleibt liegen, bis die Quittung kommt`);
      const aufDemDraht = { ...raus[0].msg };
      delete aufDemDraht._ob;
      welt(`empf23-${k.name}`);
      if (store.size === 0) await empfaenger(`empf23-${k.name}`, {});
      ok(k.fromPeer(aufDemDraht, A_TABLET) === false, `23 ${k.name} b0: die alte Regel allein (Sprecher = Leitung) haette die Zustellung des Tablets verworfen`);
      ok(hr.houseRelaySpeaksFor(k.actor(aufDemDraht), A_TABLET) === true, `23 ${k.name} b1: ueber die Tablet-Leitung nimmt Ben sie an — das Tablet ist ein belegtes Geraet von Annas Konto`);
      ok(hr.houseRelaySpeaksFor(k.actor(aufDemDraht), FREMD2) === false, `23 ${k.name} b2 Gegenprobe: ueber eine FREMDE Leitung nicht — niemand bucht oder meldet in fremdem Namen`);
      ok(hr.houseRelaySpeaksFor("", A_TABLET) === false, `23 ${k.name} b3: eine Nachricht, die fuer niemanden spricht, nimmt er nicht an`);
      welt("absender");
      alsA(A_TABLET);
      ok(hr.removeHouseRelaysByAckIds(raumT, [ob]) === 1, `23 ${k.name} c1: die Quittung auf der Tablet-Leitung raeumt den Eintrag`);
      alsA(A_HANDY);
      ok(k.load(raumH).length === 0, `23 ${k.name} c2: … fuer BEIDE Geraete`);

      // Eine Gegenseite vor 4350a quittiert nicht: das Schwestergeraet stellt
      // dann nicht zu, und beim Erzeuger raeumt der eigene Sende-Erfolg.
      k.add(raumH, k.msg(A_HANDY, "alt"), `ob-23-${k.name}-alt`);
      alsA(A_TABLET);
      const vomTablet = [];
      await k.flush(leitungAus(vomTablet, false), raumT);
      ok(vomTablet.length === 0, `23 ${k.name} d1: zu einer Gegenseite ohne Quittung stellt das Tablet NICHT zu`);
      alsA(A_HANDY);
      const vomHandy = [];
      await k.flush(leitungAus(vomHandy, false), raumH);
      ok(vomHandy.length === 1 && !("_ob" in vomHandy[0].msg) && k.load(raumH).length === 0,
        `23 ${k.name} d2: … das Handy schickt sie ohne Kennung, und der Sende-Erfolg raeumt sie (wie vor 4350a)`);

      // Eine Aktion, ein Platz: die neuere ersetzt die aeltere; wer die
      // gesendete raeumt, laesst die inzwischen neuere liegen.
      const erst = k.msg(A_HANDY), dann = { ...k.msg(A_HANDY), note: "neu" };
      k.add(raumH, erst, null);
      k.add(raumH, dann, null);
      ok(k.load(raumH).length === 1, `23 ${k.name} e1: dieselbe Aktion zweimal — ein Eintrag`);
      k.remove(raumH, k.keyOf(erst), erst);
      ok(k.load(raumH).length === 1, `23 ${k.name} e2: die gesendete aeltere zu raeumen laesst die neuere liegen`);
      k.remove(raumH, k.keyOf(dann));
      ok(k.load(raumH).length === 0, `23 ${k.name} e3: ohne Nachricht geraeumt ist der Platz leer`);

      // Der Umzug: der alte Raum-Schluessel geht einmal in den Topf.
      localStorage.setItem(`${k.prefix}${raumH}`, JSON.stringify([{ key: k.keyOf(msg), msg }]));
      localStorage.setItem(`${k.prefix}kein-raum`, JSON.stringify([{ key: k.keyOf(msg), msg }]));
      ok(k.migrate() === 1 && localStorage.getItem(`${k.prefix}${raumH}`) === null, `23 ${k.name} m1: der alte Schluessel zieht einmal in den Topf`);
      ok(localStorage.getItem(`${k.prefix}kein-raum`) !== null, `23 ${k.name} m2: ein Schluessel ohne Paar-Raum dieses Kontos bleibt liegen`);
      ok(JSON.stringify(k.load(raumH)[0]?.msg) === JSON.stringify(msg) && k.migrate() === 0, `23 ${k.name} m3: … mit seiner Nachricht, und ein zweiter Start hebt nichts doppelt`);
      localStorage.removeItem(`${k.prefix}kein-raum`);
      k.remove(raumH, k.keyOf(msg));
    }
    q.forgetTarget(EMPF, () => false);
  }

  // ── 24) DIE RAUM-AUFGABEN EINES HAUSES IM TOPF (4350b) ────────────────────
  //
  // Bis 4350b lag eine Raum-Aufgabe (anlegen, aendern, kommentieren, entfernen)
  // nur auf dem Geraet, das sie schrieb (die Schlange des Kerns,
  // `aregoland_room_tasks_pending_<raum>`). Jetzt liegt sie im Topf (Familie
  // `house`, Schlange `room-task`, Zeilen `room-task` / `room-task-revoke`):
  //   a) das Handy legt sie an, das Tablet stellt sie ueber SEINEN Raum zu;
  //   b) Ben nimmt sie an, weil das Haus das Tablet als Geraet von Anna fuehrt —
  //      ueber eine FREMDE Leitung nicht;
  //   c) die Quittung raeumt sie fuer beide.
  {
    const rt = await import("../src/app/lib/room-task-pending.ts");
    const { receiptOf } = await import("../src/app/lib/circle-receipts.ts");
    const HAUS = "HAUS24";
    const aufgabe = (id, o = {}) => ({ id, spaceId: HAUS, title: "Aufraeumen", createdBy: A_HANDY, createdAt: "2026-02-01T00:00:00.000Z",
      updatedAt: "2026-02-01T00:00:00.000Z", status: "open", assignedTo: [], ...o });
    const up = (id, o) => ({ kind: "room_task_upsert", spaceId: HAUS, taskId: id, msg: { _t: "room_task_upsert", spaceId: HAUS, task: aufgabe(id, o) } });
    const rm = (id) => ({ kind: "room_task_remove", spaceId: HAUS, taskId: id, msg: { _t: "room_task_remove", spaceId: HAUS, taskId: id, removedAt: "2026-02-02T00:00:00.000Z" } });
    const leitung = (raus, ack) => ({
      sendRoomTaskUpsert: async (room, msg) => { raus.push(msg); return true; },
      sendRoomTaskRemove: async (room, msg) => { raus.push(msg); return true; },
      sendRoomTaskComment: async (room, msg) => { raus.push(msg); return true; },
      peerSupportsRoomTaskAck: () => ack,
    });
    welt("absender");
    alsA(A_HANDY);
    q.noteIntroduced(EMPF, true);
    ok(rt.addRoomTaskPending(raumH, up("rt24"), "ob-24") === true, "24 a1: das Handy legt die Raum-Aufgabe fuer Bens Geraet an");
    const order = q.loadQueueOrders(EMPF, "house", "room-task")[0];
    ok(!!order && order.kind === "room-task" && order.createdBy === A_HANDY && q.isCircleOrder(order) === true,
      "24 a2: … als Auftrag im Topf (Familie house, Zeile room-task), der beim Entfernen eines Kontakts bleibt");
    alsA(A_TABLET);
    const amTablet = rt.loadRoomTaskPending(raumT);
    ok(amTablet.length === 1 && receiptOf(amTablet[0]).ackId === "ob-24", "24 a3: das Tablet findet ihn unter SEINEM Raum, mit der Kennung des Handys");
    const raus = [];
    await rt.flushRoomTaskPendingQueue(leitung(raus, true), raumT);
    ok(raus.length === 1 && raus[0]._ob === "ob-24" && raus[0].task?.id === "rt24" && !("_receipt" in raus[0]),
      "24 a4: das Tablet schickt sie genau einmal, mit derselben Kennung, ohne Marken");
    // Ben: Mitglied des Hauses, Anna mit ihren zwei Geraeten im Haus-Verzeichnis.
    welt("empf24");
    localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: EMPF, displayName: "Ben", keyType: "jwk" }));
    localStorage.setItem("aregoland_spaces", JSON.stringify([{ id: HAUS, founderId: A_HANDY, members: [
      { deviceId: A_HANDY, role: "founder", memberDevices: { devices: [{ deviceId: A_HANDY }, { deviceId: A_TABLET }] } },
      { deviceId: EMPF, role: "member" },
    ] }]));
    const { _ob: _x, ...paket } = raus[0];
    void _x;
    ok(rt.handleRoomTaskUpsert(structuredClone(paket), FREMD2) === false, "24 b0 Gegenprobe: ueber eine FREMDE Leitung nimmt Ben sie nicht an");
    ok(rt.handleRoomTaskUpsert(structuredClone(paket), A_TABLET) === true, "24 b1: ueber die Tablet-Leitung nimmt Ben sie an — das Haus fuehrt das Tablet als Annas Geraet");
    welt("absender");
    alsA(A_TABLET);
    ok(rt.removeRoomTasksByAckIds(raumT, ["ob-24"]) === 1, "24 c1: die Quittung auf der Tablet-Leitung raeumt den Eintrag");
    alsA(A_HANDY);
    ok(rt.loadRoomTaskPending(raumH).length === 0, "24 c2: … fuer BEIDE Geraete");

    // Das Entfernen geht unter seiner eigenen Zeile (stiller Weckruf) und nimmt die wartende Aenderung mit.
    rt.addRoomTaskPending(raumH, up("rt24b"), "ob-24b");
    rt.addRoomTaskPending(raumH, rm("rt24b"), "ob-24c");
    const reste = q.loadQueueOrders(EMPF, "house", "room-task");
    ok(reste.length === 1 && reste[0].kind === "room-task-revoke", "24 d1: das Entfernen nimmt die wartende Aenderung mit und liegt unter `room-task-revoke`");
    // Eine Gegenseite vor 4350b: das Tablet stellt nicht zu, beim Handy raeumt der Sende-Erfolg.
    alsA(A_TABLET);
    const vomTablet = [];
    await rt.flushRoomTaskPendingQueue(leitung(vomTablet, false), raumT);
    ok(vomTablet.length === 0, "24 d2: zu einer Gegenseite ohne Quittung stellt das Tablet NICHT zu");
    alsA(A_HANDY);
    const vomHandy = [];
    await rt.flushRoomTaskPendingQueue(leitung(vomHandy, false), raumH);
    ok(vomHandy.length === 1 && !("_ob" in vomHandy[0]) && rt.loadRoomTaskPending(raumH).length === 0,
      "24 d3: … das Handy schickt sie ohne Kennung, und der Sende-Erfolg raeumt sie (wie vor 4350b)");

    // Der Umzug: der alte Raum-Schluessel des Kerns zieht einmal in den Topf.
    localStorage.setItem(`aregoland_room_tasks_pending_${raumH}`, JSON.stringify([up("rt24m")]));
    ok(rt.migrateLegacyRoomTaskPending() === 1 && localStorage.getItem(`aregoland_room_tasks_pending_${raumH}`) === null
      && rt.loadRoomTaskPending(raumH)[0]?.taskId === "rt24m" && rt.migrateLegacyRoomTaskPending() === 0,
      "24 m1: der alte Schluessel zieht einmal in den Topf, und ein zweiter Start hebt nichts doppelt");
    rt.removeRoomTaskPending(raumH, "room_task_upsert", `${HAUS}:rt24m`);
    q.forgetTarget(EMPF, () => false);
  }

  // ── 25) DIE EINKAUFSLISTE IM TOPF (4350c) ────────────────────────────────
  //
  // Bis 4350c lag die neueste Fassung der Haushalts-Liste nur auf dem Geraet,
  // das sie schrieb (`aregoland_shopping_pending_<raum>`, der Schluessel des
  // Kerns). Jetzt ist sie ein Auftrag des Topfs (Familie `house`, Schlange
  // `shopping`, Zeile `shopping-list`), eine Fassung je Leitung:
  //   a) das Handy legt sie an, das Tablet stellt sie ueber SEINEN Raum zu —
  //      die Nachricht nennt weiter das Handy als Absender;
  //   b) Ben bindet den Absender an das Konto der Tablet-Leitung, eine fremde nicht;
  //   c) die Quittung raeumt sie fuer beide.
  {
    const shop = await import("../src/app/lib/shopping-list.ts");
    const { isSenderAccountProven } = await import("../src/app/lib/task-invitations.ts");
    const { receiptOf } = await import("../src/app/lib/circle-receipts.ts");
    const liste = (name) => ({ items: [{ id: `m:${name}`, name, updatedAt: "2026-02-01T00:00:00.000Z" }], members: [] });
    const nachricht = (name) => ({ _t: "shopping_list_post", senderDeviceId: A_HANDY, payload: liste(name) });
    const leitung = (raus, ack) => ({ sendShoppingList: async (room, msg) => { raus.push(msg); return true; }, peerSupportsShoppingAck: () => ack });
    welt("absender");
    alsA(A_HANDY);
    q.noteIntroduced(EMPF, true);
    ok(shop.addShoppingPending(raumH, nachricht("Milch"), "ob-25") === true, "25 a1: das Handy legt die Liste fuer Bens Geraet an");
    const order = q.loadQueueOrders(EMPF, "house", "shopping")[0];
    ok(!!order && order.kind === "shopping-list" && order.createdBy === A_HANDY, "25 a2: … als Auftrag im Topf (Familie house, Zeile shopping-list)");
    alsA(A_TABLET);
    const amTablet = shop.loadShoppingPendingEntries(raumT);
    ok(amTablet.length === 1 && receiptOf(amTablet[0]).ackId === "ob-25", "25 a3: das Tablet findet sie unter SEINEM Raum, mit der Kennung des Handys");
    const raus = [];
    await shop.flushShoppingPendingQueue(leitung(raus, true), raumT);
    ok(raus.length === 1 && raus[0]._ob === "ob-25" && raus[0].senderDeviceId === A_HANDY && !("_receipt" in raus[0]),
      "25 a4: das Tablet schickt sie genau einmal, mit derselben Kennung, im Namen des Handys");
    welt("empf25");
    if (store.size === 0) await empfaenger("empf25", {});
    ok(isSenderAccountProven(A_HANDY, A_TABLET) === true, "25 b1: ueber die Tablet-Leitung bindet Ben den Absender (das Handy) an Annas Konto");
    ok(isSenderAccountProven(A_HANDY, FREMD2) === false, "25 b0 Gegenprobe: ueber eine FREMDE Leitung nicht");
    welt("absender");
    alsA(A_TABLET);
    ok(shop.removeShoppingByAckIds(raumT, ["ob-25"]) === 1, "25 c1: die Quittung auf der Tablet-Leitung raeumt den Eintrag");
    alsA(A_HANDY);
    ok(shop.loadShoppingPending(raumH).length === 0, "25 c2: … fuer BEIDE Geraete");

    // Eine Fassung je Leitung; wer die gesendete raeumt, laesst die inzwischen neuere liegen.
    shop.addShoppingPending(raumH, nachricht("Brot"), null);
    shop.addShoppingPending(raumH, nachricht("Butter"), null);
    ok(shop.loadShoppingPending(raumH).length === 1 && shop.loadShoppingPending(raumH)[0].items[0].name === "Butter", "25 e1: die neuere Fassung ersetzt die wartende");
    shop.removeShoppingPending(raumH, liste("Brot"));
    ok(shop.loadShoppingPending(raumH).length === 1, "25 e2: die gesendete aeltere zu raeumen laesst die neuere liegen");
    // Eine Gegenseite vor 4350c: das Tablet stellt nicht zu, beim Handy raeumt der Sende-Erfolg.
    alsA(A_TABLET);
    const vomTablet = [];
    await shop.flushShoppingPendingQueue(leitung(vomTablet, false), raumT);
    ok(vomTablet.length === 0, "25 d1: zu einer Gegenseite ohne Quittung stellt das Tablet NICHT zu");
    alsA(A_HANDY);
    const vomHandy = [];
    await shop.flushShoppingPendingQueue(leitung(vomHandy, false), raumH);
    ok(vomHandy.length === 1 && !("_ob" in vomHandy[0]) && shop.loadShoppingPending(raumH).length === 0,
      "25 d2: … das Handy schickt sie ohne Kennung, und der Sende-Erfolg raeumt sie (wie vor 4350c)");

    // Der Umzug: der alte Raum-Schluessel des Kerns (eine Liste von Fassungen) zieht einmal in den Topf.
    localStorage.setItem(`aregoland_shopping_pending_${raumH}`, JSON.stringify([liste("Alt")]));
    ok(shop.migrateLegacyShoppingPending() === 1 && localStorage.getItem(`aregoland_shopping_pending_${raumH}`) === null
      && shop.loadShoppingPendingEntries(raumH)[0]?.msg.senderDeviceId === A_HANDY && shop.migrateLegacyShoppingPending() === 0,
      "25 m1: der alte Schluessel zieht einmal in den Topf, als Nachricht dieses Geraets");
    shop.removeShoppingPending(raumH);
    q.forgetTarget(EMPF, () => false);
  }

  // ── 26) TASCHENGELD IM TOPF (4350d) ──────────────────────────────────────
  //
  // Bis 4350d lag ein Taschengeld-Paket (Einstellung, Buchung, Wunsch) nur auf
  // dem Geraet, das es schrieb (`aregoland_pocket_money_pending_<raum>`, der
  // Schluessel des Kerns). Jetzt ist es ein Auftrag des Topfs (Familie `house`,
  // Schlange `pocket-money`), mit denselben Platz-Regeln des Kerns:
  //   a) Annas Handy (Verwalterin) legt die Einstellung fuer Bens Geraet an, das
  //      Tablet stellt sie ueber SEINEN Raum zu — im Namen des Tablets;
  //   b) Ben erkennt im Tablet ein Geraet der Verwalterin (ueber ihr Konto), ein fremdes nicht;
  //   c) die Quittung raeumt sie fuer beide.
  {
    const pm = await import("../src/app/lib/pocket-money-requests.ts");
    const { isSenderAccountProven } = await import("../src/app/lib/task-invitations.ts");
    const { receiptOf } = await import("../src/app/lib/circle-receipts.ts");
    const cfg = (amount) => ({ childId: EMPF, amountCents: amount, rhythm: "weekly", weekday: 1, startDate: "2026-10-05", active: true, configuredBy: A_HANDY, updatedAt: `2026-10-05T00:00:0${amount % 10}.000Z`, history: [] });
    const leitung = (raus, ack) => ({ send: async (room, item, ob) => { raus.push({ item, ob }); return true; }, acknowledges: () => ack });
    welt("absender");
    alsA(A_HANDY);
    q.noteIntroduced(EMPF, true);
    ok(pm.addPocketMoneyPending(raumH, { kind: "config", config: cfg(500) }, "ob-26") === true, "26 a1: das Handy legt die Einstellung fuer Bens Geraet an");
    const order = q.loadQueueOrders(EMPF, "house", "pocket-money")[0];
    ok(!!order && order.kind === "pocket-money" && order.createdBy === A_HANDY, "26 a2: … als Auftrag im Topf (Familie house, Zeile pocket-money)");
    alsA(A_TABLET);
    const amTablet = pm.loadPocketMoneyPending(raumT);
    ok(amTablet.length === 1 && receiptOf(amTablet[0]).ackId === "ob-26", "26 a3: das Tablet findet ihn unter SEINEM Raum, mit der Kennung des Handys");
    const raus = [];
    await pm.flushPocketMoneyPendingQueue(leitung(raus, true), raumT);
    ok(raus.length === 1 && raus[0].ob === "ob-26" && raus[0].item.config.amountCents === 500 && !("_receipt" in raus[0].item),
      "26 a4: das Tablet schickt sie genau einmal, mit derselben Kennung, ohne Marken");
    welt("empf26");
    if (store.size === 0) await empfaenger("empf26", {});
    ok(isSenderAccountProven(A_HANDY, A_TABLET) === true, "26 b1: Ben erkennt im Tablet ein Geraet der Verwalterin (ueber ihr belegtes Konto)");
    ok(isSenderAccountProven(A_HANDY, FREMD2) === false, "26 b0 Gegenprobe: ein fremdes Geraet nicht");
    welt("absender");
    alsA(A_TABLET);
    ok(pm.removePocketMoneyByAckIds(raumT, ["ob-26"]) === 1, "26 c1: die Quittung auf der Tablet-Leitung raeumt den Eintrag");
    alsA(A_HANDY);
    ok(pm.loadPocketMoneyPending(raumH).length === 0, "26 c2: … fuer BEIDE Geraete");

    // Ein Platz je Kind: die neuere Einstellung ersetzt die wartende; die gesendete aeltere raeumt die neuere nicht.
    pm.addPocketMoneyPending(raumH, { kind: "config", config: cfg(300) }, null);
    pm.addPocketMoneyPending(raumH, { kind: "config", config: cfg(400) }, null);
    ok(pm.loadPocketMoneyPending(raumH).length === 1 && pm.loadPocketMoneyPending(raumH)[0].config.amountCents === 400, "26 e1: die neuere Einstellung ersetzt die wartende");
    // Eine Gegenseite vor 4350d: das Tablet stellt nicht zu, beim Handy raeumt der Sende-Erfolg.
    alsA(A_TABLET);
    const vomTablet = [];
    await pm.flushPocketMoneyPendingQueue(leitung(vomTablet, false), raumT);
    ok(vomTablet.length === 0, "26 d1: zu einer Gegenseite ohne Quittung stellt das Tablet NICHT zu");
    alsA(A_HANDY);
    const vomHandy = [];
    await pm.flushPocketMoneyPendingQueue(leitung(vomHandy, false), raumH);
    ok(vomHandy.length === 1 && vomHandy[0].ob === null && pm.loadPocketMoneyPending(raumH).length === 0,
      "26 d2: … das Handy schickt sie ohne Kennung, und der Sende-Erfolg raeumt sie (wie vor 4350d)");

    // Der Umzug: der alte Raum-Schluessel des Kerns zieht einmal in den Topf.
    localStorage.setItem(`aregoland_pocket_money_pending_${raumH}`, JSON.stringify([{ kind: "config", config: cfg(700) }]));
    ok(pm.migrateLegacyPocketMoneyPending() === 1 && localStorage.getItem(`aregoland_pocket_money_pending_${raumH}`) === null
      && pm.loadPocketMoneyPending(raumH)[0]?.config.amountCents === 700 && pm.migrateLegacyPocketMoneyPending() === 0,
      "26 m1: der alte Schluessel zieht einmal in den Topf, und ein zweiter Start hebt nichts doppelt");
    pm.removePocketMoneyPending(raumH, { kind: "config", config: cfg(700) });
    q.forgetTarget(EMPF, () => false);
  }

  // ── 27) DIE FAMILIEN-RUNDE IM TOPF (4350e) ──────────────────────────────
  //
  // Bis 4350e lag die Runde eines Kindes (seine Verwalter-Liste) nur auf dem
  // Geraet, das sie schrieb (`aregoland_family_round_pending_<raum>`). Jetzt ist
  // sie ein Auftrag des Topfs (Familie `house`, Schlange `family-round`), eine
  // Runde je Kind:
  //   a) Annas Handy (hier: das Kind) legt sie fuer Bens Geraet an, das Tablet
  //      stellt sie ueber SEINEN Raum zu — im Namen des Tablets;
  //   b) Ben bindet das Tablet an das Konto des Kindes, ein fremdes Geraet nicht;
  //   c) die Quittung raeumt sie fuer beide.
  {
    const fr = await import("../src/app/lib/family-round.ts");
    const { isSenderAccountProven } = await import("../src/app/lib/task-invitations.ts");
    const { receiptOf } = await import("../src/app/lib/circle-receipts.ts");
    const runde = (stamp) => ({ childId: A_HANDY, guardianIds: [EMPF], siblingIds: [], sentBy: A_HANDY, updatedAt: `2026-11-11T00:00:0${stamp}.000Z` });
    const leitung = (raus, ack) => ({ send: async (room, round, ob) => { raus.push({ round, ob }); return true; }, acknowledges: () => ack });
    welt("absender");
    alsA(A_HANDY);
    q.noteIntroduced(EMPF, true);
    ok(fr.addFamilyRoundPending(raumH, runde(1), "ob-27") === true, "27 a1: das Handy legt die Runde fuer Bens Geraet an");
    const order = q.loadQueueOrders(EMPF, "house", "family-round")[0];
    ok(!!order && order.kind === "family-round" && order.createdBy === A_HANDY, "27 a2: … als Auftrag im Topf (Familie house, Zeile family-round)");
    alsA(A_TABLET);
    const amTablet = fr.loadFamilyRoundPending(raumT);
    ok(amTablet.length === 1 && receiptOf(amTablet[0]).ackId === "ob-27", "27 a3: das Tablet findet sie unter SEINEM Raum, mit der Kennung des Handys");
    const raus = [];
    await fr.flushFamilyRoundPendingQueue(leitung(raus, true), raumT);
    ok(raus.length === 1 && raus[0].ob === "ob-27" && raus[0].round.childId === A_HANDY && !("_receipt" in raus[0].round),
      "27 a4: das Tablet schickt sie genau einmal, mit derselben Kennung, ohne Marken");
    welt("empf27");
    if (store.size === 0) await empfaenger("empf27", {});
    ok(isSenderAccountProven(A_HANDY, A_TABLET) === true, "27 b1: Ben bindet das Tablet an das Konto des Kindes");
    ok(isSenderAccountProven(A_HANDY, FREMD2) === false, "27 b0 Gegenprobe: ein fremdes Geraet nicht");
    welt("absender");
    alsA(A_TABLET);
    ok(fr.removeFamilyRoundByAckIds(raumT, ["ob-27"]) === 1, "27 c1: die Quittung auf der Tablet-Leitung raeumt den Eintrag");
    alsA(A_HANDY);
    ok(fr.loadFamilyRoundPending(raumH).length === 0, "27 c2: … fuer BEIDE Geraete");

    // Eine Runde je Kind; die gesendete aeltere raeumt die neuere nicht.
    fr.addFamilyRoundPending(raumH, runde(2), null);
    fr.addFamilyRoundPending(raumH, runde(3), null);
    ok(fr.loadFamilyRoundPending(raumH).length === 1 && fr.loadFamilyRoundPending(raumH)[0].updatedAt.endsWith("03.000Z"), "27 e1: die neuere Runde ersetzt die wartende");
    fr.removeFamilyRoundPending(raumH, runde(2));
    ok(fr.loadFamilyRoundPending(raumH).length === 1, "27 e2: die gesendete aeltere zu raeumen laesst die neuere liegen");
    // Eine Gegenseite vor 4350e: das Tablet stellt nicht zu, beim Handy raeumt der Sende-Erfolg.
    alsA(A_TABLET);
    const vomTablet = [];
    await fr.flushFamilyRoundPendingQueue(leitung(vomTablet, false), raumT);
    ok(vomTablet.length === 0, "27 d1: zu einer Gegenseite ohne Quittung stellt das Tablet NICHT zu");
    alsA(A_HANDY);
    const vomHandy = [];
    await fr.flushFamilyRoundPendingQueue(leitung(vomHandy, false), raumH);
    ok(vomHandy.length === 1 && vomHandy[0].ob === null && fr.loadFamilyRoundPending(raumH).length === 0,
      "27 d2: … das Handy schickt sie ohne Kennung, und der Sende-Erfolg raeumt sie (wie vor 4350e)");

    // Der Umzug: der alte Raum-Schluessel des Kerns zieht einmal in den Topf.
    localStorage.setItem(`aregoland_family_round_pending_${raumH}`, JSON.stringify([runde(4)]));
    ok(fr.migrateLegacyFamilyRoundPending() === 1 && localStorage.getItem(`aregoland_family_round_pending_${raumH}`) === null
      && fr.loadFamilyRoundPending(raumH)[0]?.updatedAt.endsWith("04.000Z") && fr.migrateLegacyFamilyRoundPending() === 0,
      "27 m1: der alte Schluessel zieht einmal in den Topf, und ein zweiter Start hebt nichts doppelt");
    fr.removeFamilyRoundPending(raumH, runde(4));
    q.forgetTarget(EMPF, () => false);
  }
}

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
