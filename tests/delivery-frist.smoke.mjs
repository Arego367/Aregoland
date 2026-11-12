// Die Frist-Spalte der Zustell-Tuer (1831, Card 0.80 — S2, P16, P9, A20).
//
// WAS SIE ERSETZT. Bis hierher gab die Tabelle auf „wann hoert das Versuchen
// auf?" keine Antwort, und das war nicht dasselbe wie „es hoert nie auf": gegen
// eine Gegenseite, die verbunden ist und schweigt, war nach acht Durchlaeufen
// Schluss — still, und bei einer Datei waren die Bytes dann weg, weil die
// Datei-Warteschlange der Byte-Speicher ist (gemessen, Tester 1801s §2,
// Developer 1801t §6). Nur der ehrlich Abwesende hatte keine Frist. Drei
// Mechaniken mit drei Verhalten, keine davon sichtbar.
//
// DIE ZUSICHERUNGEN, die dieser Lauf haelt und die sonst niemand haelt:
//
//   1. **Die Spalte passt zur Haltbarkeit.** Eine Sorte, die gar nicht wartet,
//      hat keine Frist; eine, die wartet, hat eine — und die Zeilen OHNE
//      Quittungs-Weg tragen keinen Deckel. Der Uebersetzer erzwingt, dass die
//      Spalte DASTEHT; dass sie das Richtige sagt, kann er nicht.
//   2. **Gestempelt wird beim Vormerken, einmal.** Eine Frist, die bei jedem
//      Lesen neu vom Jetzt aus gerechnet wuerde, liefe nie ab — und ein
//      zweites Vormerken derselben Kennung darf sie nicht verlaengern.
//   3. **Abgelaufen heisst: nichts geht mehr hinaus — und der Eintrag bleibt
//      liegen.** Das ist die eigentliche Umkehr von 1831: bis dahin verschwand
//      er still. Gemessen am ECHTEN Flush, nicht am Feld.
//   4. **Der Deckel wirft nichts mehr weg.** Er beendet das Versuchen und
//      schreibt dasselbe Feld wie die Uhr.
//   5. **Das Nein einer Sperre beendet das Versuchen in ALLEN Warteschlangen,
//      sofort** — und nimmt nichts weg, die Datei-Bytes eingeschlossen
//      („erneut senden" braucht sie). Seit 1874 ist die Kontakt-Anfrage die
//      fuenfte: sie fuehrt je Ziel-Gerät statt je Raum und ging darum vorbei.
//   6. **Der Abwesende kippt NICHT vor der Frist.** Ohne diese Gegenprobe
//      hiesse Fall 5 nur, dass irgendwann irgendetwas endet.
//   7. **Kein Grund im Zustand.** Nach dem Nein steht in keinem Eintrag, WELCHER
//      der drei Ausloeser es war — eine Oberflaeche koennte ihn sonst spaeter
//      doch zeigen (**P9**).
//   8. **Statisch: keine Warteschlange faellt aus dem Nein heraus.** Wer eine
//      fuenfte baut und sie in `delivery-refusal.ts` vergisst, sendet gegen eine
//      Sperre weiter — dagegen steht kein Uebersetzer. Beide Seiten werden aus
//      dem Quelltext ABGELEITET, nicht abgeschrieben.
//   9. **Das Nein hat mehr als eine Quelle** (1831n). Die Sperre ist nur die
//      erste; ein GELOESCHTES KONTO, ein AUSGETRETENES MITGLIED und die eigenen
//      WEGGEFALLENEN BYTES sind ebenso sicher. Alle vier enden gleich — Frist
//      auf jetzt, Eintrag bleibt liegen —, und die Bedingung, ohne die das
//      gefaehrlich waere, wird mitgemessen: **nur ein EINDEUTIGES Nein zaehlt.**
//      Eine unklare Antwort (404, Netzfehler, Zeitablauf) laesst die Sendung
//      weiter warten; ein voreiliges „nicht zugestellt" naehme dem Absender
//      etwas, das noch angekommen waere (**P16**).
//  10. **Ein Wieder-Einreihen OHNE Aenderung setzt nichts zurueck** (1831r).
//      Zwei Wege reihen wieder ein, und nur einer laesst die Frist stehen:
//      `enqueueOrder` ruehrt einen stehenden Auftrag nicht an,
//      `addCalendarPending`/`addTaskPending` loeschen und legen neu an — die
//      Frist beginnt dort von vorn. Das ist richtig, WEIL eine Bearbeitung ein
//      neuer Versand ist (**S2**). Gaebe es einen Weg, der einen GESPEICHERTEN
//      Eintrag unveraendert wieder einreiht und dabei jedes Mal durchlaeuft,
//      liefen die sieben Tage nie ab — die ewig wachsende Liste, gegen die S2
//      gebaut wurde, waere zurueck (**P16**). Die Aufrufstellen werden aus dem
//      Quelltext ABGELEITET; was heute erlaubt ist, steht als kurze, benannte
//      Liste daneben, und jede neue Stelle macht den Lauf rot.
//  11. **Ein Umzug ist kein neuer Versand — die Frist zieht mit** (1831t). Die
//      drei einmaligen Umzuege der alten, geraete-lokalen Warteschlangen tragen
//      die schon gestempelte Frist hinueber, genau wie sie den Versuchs-Zaehler
//      hinuebertragen. Sonst hiesse die oeffentliche Zusage „sieben Tage, plus
//      sieben bei jedem Umbau" (**R6**, **P16**). Zwei Kanten dagegen, dass es
//      in die andere Richtung kippt: nur HERUNTERziehen, nie darueber hinaus —
//      und ein Bestands-Eintrag OHNE Frist bekommt seine weiterhin ab jetzt
//      (**S15**), denn dort gibt es nichts mitzunehmen. Alles drei GEFAHREN,
//      ueber die echten Umzugs-Funktionen.
//  12. **Jede wartende Art bekommt die Frist ihrer Zeile gestempelt** (1874).
//      Zwischen dem Eintrag und seiner Zeile steht eine Zuordnung, und faellt
//      eine Art dort auf `null` zurueck, ist sie still wieder ohne Frist — kein
//      Uebersetzer sieht das, denn `null` muss ein gueltiger Wert bleiben (eine
//      neue Art darf ohne Zeile beginnen, **A17**). Gemessen am ECHTEN
//      Vormerken, Art fuer Art, mit der Gegenprobe an einer erfundenen Art.
//
// ER LIEST MIT `readFileSync`, NICHT mit einer baumweiten Suche: ein NUL-Byte
// macht eine `.ts`-Datei fuer ripgrep zur Binaerdatei (Card 0.56).
//
// Laeuft als:  npx tsx tests/delivery-frist.smoke.mjs
import { webcrypto } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { warnPoint } from "./gate-warn-point.mjs";
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).
if (!globalThis.crypto) globalThis.crypto = webcrypto;

const __dirname = dirname(fileURLToPath(import.meta.url));
const LIB = resolve(__dirname, "../src/app/lib");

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
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}
if (typeof globalThis.Event !== "function") {
  globalThis.Event = class Event { constructor(type) { this.type = type; } };
}

// IndexedDB-Eigenbau — dasselbe Muster wie `delivery-ask.smoke.mjs` (**A13**),
// damit die Datei-Warteschlange laeuft statt an einem fehlenden `indexedDB` zu
// werfen. Sie ist hier kein Beiwerk: sie IST der Byte-Speicher, um den es geht.
const rows = new Map();
const idbStore = {
  // Zwei Argumente, und das ist kein Detail: `rawPut` legt ein ARRAY unter dem
  // Raum ab (`store.put(files, roomId)`) — ein Speicher, der nur `v.id` liest,
  // legt es unter `undefined` ab und gibt beim Lesen leer zurueck. Dann misst
  // der Datei-Fall nichts und sieht trotzdem gruen aus.
  put: (v, k) => { rows.set(k ?? v?.id, v); return {}; },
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

// Steuerbare Uhr — die Frist ist eine Uhr, und sieben Tage wartet niemand ab.
let jetzt = 1_790_000_000_000;
const echteUhr = Date.now.bind(Date);
Date.now = () => jetzt;

let failed = 0;
const ok = (c, m) => { if (!c) { console.error("FAIL:", m); failed++; } else console.log("ok:", m); };

const ICH = "a1a1a1a1a1a1a1a1a1a1a1a1";
const DU = "bbbbbbbbbbbbbbbbbbbbbbbb";
const RAUM = [ICH, DU].sort().join(":");
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ICH, keyType: "jwk" }));

// 4098: the calendar invitations and their queue rules run in the core's cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const pipeline = await import("../src/app/lib/delivery-pipeline.ts");
const chats = await import("../src/app/lib/chats.ts");
const kalender = await import("../src/app/lib/calendar-invitations.ts");
const aufgaben = await import("../src/app/lib/task-invitations.ts");
const abweisung = await import("../src/app/lib/delivery-refusal.ts");
const kontakt = await import("../src/app/lib/contact-outbox.ts");

const TAG = 24 * 60 * 60 * 1000;

// ── 1) Die Spalte passt zur Haltbarkeit ─────────────────────────────────────
{
  const zeilen = Object.entries(pipeline.DELIVERY_RULES);
  ok(zeilen.length >= 16, `Vorbedingung: die Tabelle hat ihre Zeilen (${zeilen.length})`);

  const wartetNicht = zeilen.filter(([, r]) => r.durability.parkAt === "none").map(([k]) => k);
  const ohneFrist = zeilen.filter(([, r]) => r.expiry.ends === "nothing-waits").map(([k]) => k);
  ok(wartetNicht.length > 0 && ohneFrist.length > 0,
     `Vorbedingung: es gibt beide Sorten (${wartetNicht.length} ohne Warten, ${zeilen.length - ohneFrist.length} mit Frist)`);
  ok(wartetNicht.sort().join(",") === ohneFrist.sort().join(","),
     `wer nicht wartet, hat keine Frist — und wer wartet, hat eine (${ohneFrist.join(", ")})`);

  const leereBegruendung = zeilen.filter(([, r]) => !r.expiry.why || r.expiry.why.trim().length < 40);
  ok(leereBegruendung.length === 0,
     `jede Zeile traegt einen Grund, keine Formalie (${leereBegruendung.map(([k]) => k).join(", ") || "keine leere"})`);

  const ohneZahl = zeilen.filter(([, r]) => r.expiry.ends === "deadline" && !(r.expiry.afterMs > 0));
  ok(ohneZahl.length === 0, "keine Zeile mit Frist ohne Zahl");

  ok(pipeline.DELIVERY_RULES.message.expiry.afterMs === 7 * TAG,
     "die Nachricht wartet sieben Tage (Aras, 1801w)");
  ok(pipeline.triesUntilFor("message", 1_000) === 1_000 + 7 * TAG,
     "…und die Tuer rechnet die Frist ab dem Vormerken");
  ok(pipeline.triesUntilFor("call") === null,
     "Gegenprobe: eine Sorte, die nicht wartet, bekommt gar keine Frist");

  // DER DECKEL HAENGT AN DER SORTE, NICHT AN `clearedBy` — und seit 1975 traegt
  // ihn JEDE Zeile mit Frist, weil keine mehr ohne Quittungs-Weg dasteht. Die
  // Beziehung ist damit die Gegenrichtung derselben Frage: die Menge ohne Deckel
  // ist genau die Menge ohne Frist, und beide sind genau die, die nicht warten.
  // Bis 1975 hiess derselbe Halt „acht Zeilen tragen keinen Deckel, und es sind
  // genau die acht auf `own-send-ok`" — der Umbau hat die eine Seite geleert,
  // nicht die Frage.
  // 4351a: named exceptions that wait without the cap — the Haus file to a
  // member (`space-file-copy`, 4350g): its entry lies in the core's own outbox
  // (`cross_owner_outbox.rs`, at most 50 copies, 30 days) and is posted over
  // `/space-sync`, which answers ok whether a target is online or not, so no
  // post is a counted run. Named here, so a second one does not slip in.
  // 4351k: and the contact request and recommendation — posted to the server,
  // whose answer is the only count; a software-key account re-posts at every
  // own connect (`flushContactOutbox`), there is no run to cap.
  const OHNE_DECKEL_MIT_FRIST = ["space-file-copy", "contact-request", "contact-share"];
  const ohneDeckel = zeilen
    .filter(([, r]) => r.expiry.quietAfter === null || r.expiry.quietAfter === undefined)
    .map(([k]) => k).filter((k) => !OHNE_DECKEL_MIT_FRIST.includes(k)).sort();
  ok(OHNE_DECKEL_MIT_FRIST.every((k) => pipeline.DELIVERY_RULES[k]?.expiry.ends === "deadline"),
     "die eine benannte Ausnahme wartet wirklich mit Frist");
  ok(ohneDeckel.join(",") === wartetNicht.slice().sort().join(","),
     `ohne Deckel steht genau, wer gar nicht wartet (${ohneDeckel.join(", ") || "keine"})`);
  // Und die Gegenprobe, dass dieser Vergleich Unterschiede ueberhaupt sieht:
  // die Zeilen MIT Frist tragen alle einen Deckel, und es sind mehr als null.
  const mitDeckel = zeilen.filter(([, r]) => r.expiry.ends === "deadline" && r.expiry.quietAfter === 8).map(([k]) => k);
  ok(mitDeckel.length === zeilen.length - ohneDeckel.length - OHNE_DECKEL_MIT_FRIST.length && mitDeckel.length > 0,
     `jede Zeile mit Frist traegt den Deckel 8 (${mitDeckel.length} von ${zeilen.length})`);
  // 1975: KEINE Zeile raeumt mehr auf den eigenen Sende-Erfolg hin — weder ganz
  // (`own-send-ok`) noch gegenueber einer quittierenden Gegenseite. Was uebrig
  // bleibt, ist „gegenueber einer Gegenseite OHNE Quittung", und das ist eine
  // Aussage ueber das ZIEL, nicht ueber die Zeile.
  const nochOwnSendOk = zeilen.filter(([, r]) => r.durability.parkAt !== "none" && r.durability.clearedBy === "own-send-ok").map(([k]) => k);
  ok(nochOwnSendOk.length === 0,
     `keine Zeile glaubt mehr dem eigenen Sende-Erfolg (${nochOwnSendOk.join(", ") || "keine"})`);
  const jeZiel = zeilen.filter(([k]) => pipeline.clearedByFor(k, false) === "own-send-ok").map(([k]) => k);
  ok(jeZiel.length > 0,
     `Gegenprobe: gegenueber einer Gegenseite OHNE Quittung raeumt weiter der Sende-Erfolg (${jeZiel.length} Zeilen)`);
  ok(pipeline.quietAfterFor("message") === 8, "die Nachricht traegt den Deckel 8");
  ok(pipeline.longestDeadlineMs() === 7 * TAG, "die laengste Frist der Tabelle sind die sieben Tage");
}

// ── 2) Gestempelt wird beim Vormerken, einmal ───────────────────────────────
{
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ICH, keyType: "jwk" }));
  chats.savePendingMessage(RAUM, "m-1", "Hallo");
  const erst = chats.loadPendingMessages(RAUM)[0];
  ok(erst?.triesUntil === jetzt + 7 * TAG, "die Frist steht beim Vormerken im Eintrag");

  jetzt += 3 * TAG;
  chats.savePendingMessage(RAUM, "m-1", "Hallo nochmal");
  ok(chats.loadPendingMessages(RAUM)[0]?.triesUntil === erst.triesUntil,
     "ein zweites Vormerken derselben Kennung verlaengert sie NICHT (sonst liefe sie nie ab)");
}

// ── 3) Der Abwesende kippt nicht vor der Frist ──────────────────────────────
{
  ok(pipeline.tryingEnded(chats.loadPendingMessages(RAUM)[0]?.triesUntil) === false,
     "nach drei Tagen ohne die Gegenseite liegt die Nachricht weiter bei mir");
  jetzt += 4 * TAG - 1;
  ok(pipeline.tryingEnded(chats.loadPendingMessages(RAUM)[0]?.triesUntil) === false,
     "…eine Millisekunde vor Ablauf immer noch");
  jetzt += 1;
  ok(pipeline.tryingEnded(chats.loadPendingMessages(RAUM)[0]?.triesUntil) === true,
     "…und mit dem siebten Tag ist das Versuchen vorbei");
  ok(chats.loadPendingMessages(RAUM).length === 1,
     "ABER SIE LIEGT NOCH DA — sie verschwindet nicht mehr still (**P16**)");
  ok(chats.loadPendingMessages(RAUM)[0]?.text === "Hallo",
     "…samt ihrem Inhalt, denn „erneut senden“ braucht ihn");
  ok(pipeline.tryingEnded(undefined) === false,
     "Gegenprobe: ein Eintrag ganz ohne Frist gilt NICHT als abgelaufen (Bestand vor 1831)");
}

// ── 4) Abgelaufen heisst: nichts geht mehr hinaus ───────────────────────────
//
// Am ECHTEN Flush gemessen, mit einem Manager, der jeden Versuch mitzaehlt.
// Genommen ist der Aufgaben-Flush, weil er als Funktion aufrufbar ist; der
// Termin-Flush steht in `termin-haltbarkeit.smoke.mjs`, der Text-Flush haengt
// im Haken und wird dort gemessen, wo er steht.
{
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ICH, keyType: "jwk" }));
  let versuche = 0;
  // Ein Manager, der jeden Versuch mitzaehlt und sonst nichts kann. `false` bei
  // der Nachfrage-Faehigkeit ist kein Detail: mit `true` wartete der Flush auf
  // eine Antwort, die in diesem Lauf niemand gibt.
  const manager = {
    peerSupportsHaveAsk: () => false,
    // 1975: die Gegenseite quittiert diese Sorten — sonst raeumte der
    // Sende-Erfolg den Eintrag, und der Deckel haette nichts zu zaehlen.
    peerSupportsPlanAck: () => true,
    sendTaskInvite: async () => { versuche++; return true; },
  };

  kalender.addCalendarPending(RAUM, {
    kind: "invite", eventId: "ev-1", ackId: "ob-1",
    invite: { _t: "calendar_invite", event: { id: "ev-1" } },
  });
  aufgaben.addTaskPending(RAUM, {
    kind: "task_invite", taskId: "t-1", ackId: "ob-2",
    msg: { _t: "task_invite", task: { id: "t-1" } },
  });

  await aufgaben.flushTaskPendingQueue(manager, RAUM);
  ok(versuche === 1, `Vorbedingung: innerhalb der Frist geht die Aufgabe hinaus (${versuche})`);

  jetzt += 7 * TAG + 1;
  const vorher = versuche;
  await aufgaben.flushTaskPendingQueue(manager, RAUM);
  await aufgaben.flushTaskPendingQueue(manager, RAUM);
  ok(versuche === vorher, `nach Ablauf geht NICHTS mehr hinaus (${versuche} Versuche, unveraendert)`);
  ok(aufgaben.loadTaskPending(RAUM).length === 1,
     "…und der Eintrag liegt weiter beim Absender");
}

// ── 5) Das Nein beendet das Versuchen in ALLEN Warteschlangen ──────────────
//
// 1874: die fuenfte ist die Kontakt-Anfrage. Sie fuehrt je ZIEL-Gerät statt je
// Raum und hing darum nicht am Nein — eine Anfrage an jemanden, der den
// Absender gesperrt hat, klopfte weiter, bis ihre Frist ablief (**S2**).
{
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ICH, keyType: "jwk" }));

  chats.savePendingMessage(RAUM, "m-2", "Text");
  await chats.savePendingFile(RAUM, { msgId: "f-2", fileData: "QUJD", fileName: "bild.jpg", fileMime: "image/jpeg" });
  kalender.addCalendarPending(RAUM, {
    kind: "invite", eventId: "ev-2", ackId: "ob-3",
    invite: { _t: "calendar_invite", event: { id: "ev-2" } },
  });
  aufgaben.addTaskPending(RAUM, {
    kind: "task_invite", taskId: "t-2", ackId: "ob-4",
    msg: { _t: "task_invite", task: { id: "t-2" } },
  });
  kontakt.addContactOutbox({ kind: "contact-request", targetDeviceId: DU, queuedAt: jetzt });

  const liegtNoch = async () => [
    chats.loadPendingMessages(RAUM)[0]?.triesUntil,
    (await chats.loadPendingFiles(RAUM))[0]?.triesUntil,
    kalender.loadCalendarPending(RAUM)[0]?.triesUntil,
    aufgaben.loadTaskPending(RAUM)[0]?.triesUntil,
    kontakt.loadContactOutbox()[0]?.triesUntil,
  ];

  const vorDemNein = await liegtNoch();
  ok(vorDemNein.every((t) => pipeline.tryingEnded(t) === false),
     `Vorbedingung: alle fuenf warten noch (${vorDemNein.length} Eintraege)`);

  // Abgewartet wird AM NEIN selbst, nicht an einer geratenen Wartezeit und
  // schon gar nicht an einem eigenen Aufruf der Datei-Warteschlange: der taete
  // die Arbeit, die hier gemessen werden soll.
  await abweisung.endTryingForRoom(RAUM);

  const nachDemNein = await liegtNoch();
  ok(nachDemNein.every((t) => pipeline.tryingEnded(t) === true),
     "DAS NEIN BEENDET DAS VERSUCHEN IN ALLEN FUENF — sofort, nicht nach sieben Tagen (**S2**)");

  ok(chats.loadPendingMessages(RAUM).length === 1
     && kalender.loadCalendarPending(RAUM).length === 1
     && aufgaben.loadTaskPending(RAUM).length === 1
     && kontakt.loadContactOutbox().length === 1,
     "…und nimmt nichts weg: alles liegt weiter beim Absender");
  ok(kontakt.laufendeContactOutbox().length === 0,
     "…die Kontakt-Anfrage wird nicht mehr versucht, obwohl sie liegt");
  const datei = (await chats.loadPendingFiles(RAUM))[0];
  // 4352b: the order names its medium; the bytes lie in the media store.
  const dateiBytes = datei?.mediaId ? await (await import("../src/app/lib/chat-media.ts")).getChatMediaBlob(datei.mediaId) : null;
  ok(!!dateiBytes && (await dateiBytes.text()) === "ABC",
     "…DIE DATEI-BYTES EINGESCHLOSSEN — bis 1831 waren sie am Deckel weg (1801t §6)");

  // 7) Kein Grund im Zustand. Nach dem Nein steht in keinem Eintrag, WELCHER
  // Ausloeser es war — sonst koennte eine Oberflaeche ihn spaeter doch zeigen.
  const felder = new Set();
  for (const e of [chats.loadPendingMessages(RAUM)[0], datei,
                   kalender.loadCalendarPending(RAUM)[0], aufgaben.loadTaskPending(RAUM)[0]]) {
    for (const k of Object.keys(e ?? {})) felder.add(k);
  }
  const verraeter = [...felder].filter((k) => /grund|reason|blocked|blockiert|refus|gesperrt|abgewiesen/i.test(k));
  ok(verraeter.length === 0,
     `kein Grund im Zustand — kein Feld, das die Sperre benennt (${[...felder].join(", ")})`);

  // Und die Gegenprobe zum Nein: ein ANDERER Raum bleibt unberuehrt.
  const RAUM_C = [ICH, "cccccccccccccccccccccccc"].sort().join(":");
  chats.savePendingMessage(RAUM_C, "m-3", "Anderer");
  await abweisung.endTryingForRoom(RAUM);
  ok(pipeline.tryingEnded(chats.loadPendingMessages(RAUM_C)[0]?.triesUntil) === false,
     "Gegenprobe: ein anderer Paar-Raum bleibt unberuehrt — das Nein gilt einer Leitung");
}

// ── 8) Statisch: keine Warteschlange faellt aus dem Nein heraus ─────────────
{
  const dateien = readdirSync(LIB).filter((f) => f.endsWith(".ts"));
  // Jede Warteschlange meldet sich mit einem Setzer `set…Deadlines(`. Das ist
  // die ABGELEITETE Seite: sie wird nicht hier aufgezaehlt, sondern gefunden.
  const setzer = new Map(); // Name -> Datei
  for (const f of dateien) {
    const text = readFileSync(resolve(LIB, f), "utf8");
    for (const m of text.matchAll(/export function (set\w*Deadlines)\s*\(/g)) setzer.set(m[1], f);
  }
  warnPoint(setzer.size >= 3, `Vorbedingung: die Warteschlangen melden sich (${[...setzer.keys()].join(", ")})`);

  const neinText = readFileSync(resolve(LIB, "delivery-refusal.ts"), "utf8");
  // Abgedeckt ist, was das Nein selbst ruft — und was eine so gerufene Datei
  // ihrerseits ruft (der Topf-Setzer haengt hinter dem Raum-Setzer).
  const abgedeckt = new Set([...setzer.keys()].filter((n) => new RegExp(`\\b${n}\\s*\\(`).test(neinText)));
  for (const runde of [0, 1]) {
    void runde;
    for (const [name, datei] of setzer) {
      if (abgedeckt.has(name)) continue;
      for (const [erreicht, aus] of setzer) {
        if (!abgedeckt.has(erreicht) || aus === datei) continue;
        if (new RegExp(`\\b${name}\\s*\\(`).test(readFileSync(resolve(LIB, aus), "utf8"))) abgedeckt.add(name);
      }
    }
  }
  const vergessen = [...setzer.keys()].filter((n) => !abgedeckt.has(n));
  warnPoint(vergessen.length === 0,
     `jede Warteschlange haengt am Nein — keine vergessen (${vergessen.join(", ") || "keine"})`);
}

// ── 9) Das Nein hat mehr als eine Quelle (1831n) ────────────────────────────
//
// 9a wird GEFAHREN (der Stau-Lauf ist eine Funktion), 9b und 9c sind
// QUELLTEXT-HALTE: die beiden Faelle liegen im Nachsende-Zweig des React-Hakens
// und sind von hier nicht aufrufbar — dieselbe Form, in der auch
// `kreis-haltbarkeit.smoke.mjs` den Haken misst (**A13**). Gefahren ist dort
// nichts, und das steht hier, statt dass jemand den Halt fuer eine Runde haelt.

// 9a) Gelöschtes Konto — nur ein eindeutiges Nein zaehlt.
//
// DREI KONTAKTE IN EINEM LAUF, drei Antworten. Warum nicht nacheinander mit
// vorgeschobener Uhr: die Wieder-Frage-Sperre ist sieben Tage lang, und das ist
// genau die Frist selbst — ein Lauf, der die Uhr dazwischen vorschiebt, misst am
// Ende die Uhr und haelt sie fuer das Nein. Drei Kontakte trennen die Aussagen
// sauber, ohne die Uhr ueber die Frist zu heben.
{
  store.clear();
  rows.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ICH, keyType: "jwk" }));
  const stau = await import("../src/app/lib/outbox-stall-check.ts");

  const UNKLAR = "cdcdcdcdcdcdcdcdcdcdcdcd";   // antwortet 404
  const STUMM  = "dededededededededededede";   // antwortet gar nicht (Netzfehler)
  const WEG    = "efefefefefefefefefefefef";   // antwortet 410
  const raumVon = (peer) => [ICH, peer].sort().join(":");
  const RAEUME = [UNKLAR, STUMM, WEG].map(raumVon);

  for (const peer of [UNKLAR, STUMM, WEG]) {
    const r = raumVon(peer);
    chats.savePendingMessage(r, `m-${peer.slice(0, 4)}`, "Wartet");
    await chats.savePendingFile(r, { msgId: `f-${peer.slice(0, 4)}`, fileData: "QUJD", fileName: "bild.jpg", fileMime: "image/jpeg" });
    kalender.addCalendarPending(r, {
      kind: "invite", eventId: `ev-${peer.slice(0, 4)}`, ackId: `ob-${peer.slice(0, 4)}`,
      invite: { _t: "calendar_invite", event: { id: `ev-${peer.slice(0, 4)}` } },
    });
  }

  const zustand = async (peer) => {
    const r = raumVon(peer);
    return [
      chats.loadPendingMessages(r)[0]?.triesUntil,
      (await chats.loadPendingFiles(r))[0]?.triesUntil,
      kalender.loadCalendarPending(r)[0]?.triesUntil,
    ];
  };
  const wartetNoch = async (peer) => (await zustand(peer)).every((t) => pipeline.tryingEnded(t) === false);
  const vorbei = async (peer) => (await zustand(peer)).every((t) => pipeline.tryingEnded(t) === true);

  // Uhr der drei starten, dann ueber den Stau schieben — aber unter der Frist
  // bleiben, sonst misst der Lauf hinterher die Uhr statt das Nein.
  await stau.checkStalledOutboxAccounts(RAEUME, ICH);
  jetzt += stau.STALL_AFTER_MS + 1;
  ok(stau.STALL_AFTER_MS < pipeline.SEVEN_DAYS_MS,
     "Vorbedingung: der Stau schlaegt VOR der Frist an — sonst gaebe es diesen Fall gar nicht");

  let gefragt = 0;
  globalThis.fetch = async (url) => {
    gefragt++;
    const id = String(url).split("/").pop();
    if (id === STUMM) throw new Error("Netz weg");
    return { status: id === WEG ? 410 : 404 };
  };
  stau.resetOutboxStallSession();
  await stau.checkStalledOutboxAccounts(RAEUME, ICH);
  ok(gefragt === 3, `Vorbedingung: nach dem Stau wird jeder der drei genau einmal gefragt (${gefragt})`);

  // DIE GEGENPROBEN ZUERST, und sie sind die wichtigeren: eine Antwort, die
  // nicht genau „gibt es nicht" heisst, darf NICHTS beenden.
  ok(await wartetNoch(UNKLAR),
     "eine UNKLARE Antwort (404) beendet nichts — im Zweifel wartet die Sendung (**P16**)");
  ok(await wartetNoch(STUMM),
     "…und ein Netzfehler ebenso wenig");

  ok(await vorbei(WEG),
     "ein GELOESCHTES Konto beendet das Versuchen — und zwar fuer ALLES, was an diesen Kontakt wartet");
  ok(chats.loadPendingMessages(raumVon(WEG)).length === 1
     && kalender.loadCalendarPending(raumVon(WEG)).length === 1
     && !!(await chats.loadPendingFiles(raumVon(WEG)))[0]?.mediaId,
     "…und nimmt nichts weg, die Datei-Bytes eingeschlossen");
  delete globalThis.fetch;
}

// 9b/9c) Ausgetretenes Mitglied und weggefallene eigene Bytes — Quelltext.
{
  const flush = readFileSync(resolve(LIB, "../hooks/use-p2p-handlers.ts"), "utf8");

  // Der Halt haengt an der MITGLIEDS-PRUEFUNG selbst, nicht am Namen der
  // Funktion, die danach aufgerufen wird — sonst ginge er bei einer reinen
  // Umbenennung rot, ohne dass etwas kaputt waere.
  const mitgliedsZweige = [...flush.matchAll(/!members\.some\(\(m\) => m\.deviceId === \w+\)\) \{([\s\S]{0,900}?)continue;/g)]
    .map((m) => m[1]);
  warnPoint(mitgliedsZweige.length === 2,
     `Vorbedingung: beide Mitglieds-Pruefungen sind gefunden (Text und Datei, ${mitgliedsZweige.length})`);
  warnPoint(mitgliedsZweige.every((z) => !/\.push\(/.test(z)),
     "ein ausgetretenes Mitglied fuellt KEINE Entfern-Liste mehr — aus dem Verschwinden eines Eintrags wuerde beim Absender ein „zugestellt“ (**P16**)");
  warnPoint(mitgliedsZweige.every((z) => /Trying\(/.test(z)),
     "…es beendet stattdessen das Versuchen, wie die Sperre es tut");

  // Und die eigenen Bytes: beide `!source`-Zweige (Kreis und 1:1).
  const byteZweige = [...flush.matchAll(/if \(!source\) \{([\s\S]{0,600}?)continue;/g)].map((m) => m[1]);
  warnPoint(byteZweige.length === 2,
     `Vorbedingung: beide Bytes-weg-Zweige sind gefunden (${byteZweige.length})`);
  warnPoint(byteZweige.every((z) => !/\.push\(/.test(z)),
     "eine Datei ohne Bytes fliegt nicht mehr still weg");
  warnPoint(byteZweige.every((z) => /Trying\(/.test(z)),
     "…sondern hoert auf zu versuchen und bleibt liegen");

  // Die Gegenprobe zu beidem: die Entfern-Listen, die es noch GIBT, sind die
  // eine, die bleiben darf — „gesendet = raus" gegen eine Gegenseite ohne
  // Quittung. Ohne diese Zeile hiesse „kein push" vielleicht nur, dass jemand
  // den ganzen Zweig geloescht hat.
  warnPoint(/removePendingMessages\(roomId, cappedRemove\)/.test(flush)
     && /removePendingFiles\(roomId, fileRemoveNow\)/.test(flush),
     "Gegenprobe: der eine Fall, der entfernen DARF, entfernt weiter");
  warnPoint(!/\bconst expired: string\[\]/.test(flush) && !/\bconst fileExpired: string\[\]/.test(flush),
     "…und die zwei Verfalls-Listen gibt es gar nicht mehr");
}

// ── 10) Ein Wieder-Einreihen ohne Aenderung setzt nichts zurueck ────────────
//
// WAS DIESER ABSCHNITT HAELT UND WAS NICHT. Er kann nicht sehen, ob ein Aufrufer
// etwas GEAENDERT hat — das weiss nur der Mensch, der auf Speichern drueckt.
// Was er halten kann, ist die Menge der Stellen, die ueberhaupt wieder
// einreihen: heute sind das die Ereignis-Behandler der Sende-Haken (eine
// Menschen-Handlung, also ein neuer Versand) und die zwei EINMALIGEN Umzuege der
// alten, geraete-lokalen Warteschlangen. Kommt eine Stelle dazu — ein
// Wiederaufnahme-Lauf, ein Nachsende-Durchgang, ein Start-Effekt —, wird dieser
// Lauf rot, und dann entscheidet ein Mensch, ob die Frist mitwandern soll.
{
  const dateien = [];
  const sammeln = (ordner) => {
    for (const f of readdirSync(ordner, { withFileTypes: true })) {
      if (f.isDirectory()) sammeln(resolve(ordner, f.name));
      else if (/\.tsx?$/.test(f.name)) dateien.push(resolve(ordner, f.name));
    }
  };
  sammeln(resolve(LIB, ".."));   // src/app — Haken, Bausteine, Bibliothek
  warnPoint(dateien.length > 100, `Vorbedingung: der Baum ist gelesen (${dateien.length} Dateien)`);

  // Die ABGELEITETE Seite: jede Aufrufstelle der zwei Wieder-Einreih-Funktionen.
  const stellen = [];
  for (const f of dateien) {
    const text = readFileSync(f, "utf8");
    for (const m of text.matchAll(/\b(addCalendarPending|addTaskPending)\s*\(/g)) {
      // Die Erklaerung selbst ist keine Aufrufstelle.
      const zeile = text.slice(text.lastIndexOf("\n", m.index) + 1, text.indexOf("\n", m.index));
      if (/^\s*(\*|\/\/)/.test(zeile) || /export function/.test(zeile)) continue;
      stellen.push({ datei: f.slice(f.lastIndexOf("/app/") + 5), zeile: zeile.trim().slice(0, 70) });
    }
  }
  warnPoint(stellen.length >= 10, `Vorbedingung: die Aufrufstellen sind gefunden (${stellen.length})`);

  // Die BENANNTE Seite, kurz und mit Grund. Nicht die Stellen sind aufgezaehlt,
  // sondern die zwei Sorten von Ort, an denen sie stehen duerfen.
  const erlaubt = (st) =>
    // 1. Die Sende-Haken: dort haengt jeder Aufruf in einem `aregoland-send-*`-
    //    Behandler oder im `park` einer Zustellung — beides eine Handlung.
    st.datei === "hooks/use-calendar-sync-outbox.ts"
    // 2. Die zwei einmaligen Umzuege. Sie lesen den ALTEN localStorage-Schluessel,
    //    nicht die Warteschlange, und loeschen ihn danach.
    || st.datei === "lib/calendar-invitations.ts"
    || st.datei === "lib/task-invitations.ts";
  const fremd = stellen.filter((st) => !erlaubt(st));
  warnPoint(fremd.length === 0,
     `kein neuer Weg reiht wieder ein (${fremd.map((f) => `${f.datei}: ${f.zeile}`).join(" | ") || "keiner"})`);

  // Und die Gegenprobe, ohne die die Zeile darueber nichts hiesse: in den zwei
  // Bibliotheks-Dateien darf der Aufruf NUR im Umzug stehen. Sonst waere
  // „erlaubt" ein Freibrief fuer die ganze Datei — und genau dort liegt der
  // Nachsende-Lauf daneben.
  for (const datei of ["calendar-invitations.ts", "task-invitations.ts"]) {
    const text = readFileSync(resolve(LIB, datei), "utf8");
    const umzug = text.slice(text.search(/export function migrateLegacy\w+Queue/));
    warnPoint(umzug.length > 0, `Vorbedingung: der Umzug in ${datei} ist gefunden`);
    const ausserhalb = text.slice(0, text.search(/export function migrateLegacy\w+Queue/));
    warnPoint(!/\n\s+add(Calendar|Task)Pending\s*\(/.test(ausserhalb),
       `in ${datei} reiht nur der Umzug wieder ein — nicht der Nachsende-Lauf daneben`);
  }

  // Und die eine Zusicherung, die sich WIRKLICH fahren laesst: der Weg, der die
  // Frist stehen lassen MUSS, laesst sie stehen. Ohne ihn waere der Rest oben
  // eine Aussage ueber Orte statt ueber Verhalten.
  store.clear();
  rows.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ICH, keyType: "jwk" }));
  chats.savePendingMessage(RAUM, "m-10", "Hallo");
  const erst = chats.loadPendingMessages(RAUM)[0]?.triesUntil;
  jetzt += 2 * TAG;
  chats.savePendingMessage(RAUM, "m-10", "Hallo");
  ok(chats.loadPendingMessages(RAUM)[0]?.triesUntil === erst,
     "der Weg, der einen stehenden Auftrag nicht anruehrt, laesst auch seine Frist stehen");
}

// ── 11) Ein Umzug ist kein neuer Versand — die Frist zieht mit ──────────────
//
// GEFAHREN, ueber die echten Umzugs-Funktionen: der alte, geraete-lokale
// Schluessel wird geschrieben, der Umzug laeuft, und danach wird der Auftrag im
// Topf befragt. Drei Faelle je Warteschlange, und der dritte ist der, ohne den
// die ersten beiden nichts hiessen.
{
  const faelle = [
    {
      name: "Text",
      schluessel: (raum) => `aregoland_pend_${raum}`,
      eintrag: (frist) => [{ msgId: "u-1", text: "Wartet", ...(frist === null ? {} : { triesUntil: frist }) }],
      umzug: () => chats.migrateLegacyTextQueue(),
      lesen: (raum) => chats.loadPendingMessages(raum)[0]?.triesUntil,
    },
    {
      name: "Termin",
      schluessel: (raum) => `aregoland_calendar_pending_${raum}`,
      eintrag: (frist) => [{
        kind: "invite", eventId: "u-ev", ackId: "u-ob",
        invite: { _t: "calendar_invite", event: { id: "u-ev" } },
        ...(frist === null ? {} : { triesUntil: frist }),
      }],
      umzug: () => kalender.migrateLegacyCalendarQueue(),
      lesen: (raum) => kalender.loadCalendarPending(raum)[0]?.triesUntil,
    },
    {
      name: "Aufgabe",
      schluessel: (raum) => `aregoland_tasks_pending_${raum}`,
      eintrag: (frist) => [{
        kind: "task_invite", taskId: "u-t", ackId: "u-ob2",
        msg: { _t: "task_invite", task: { id: "u-t" } },
        ...(frist === null ? {} : { triesUntil: frist }),
      }],
      umzug: () => aufgaben.migrateLegacyTaskQueue(),
      lesen: (raum) => aufgaben.loadTaskPending(raum)[0]?.triesUntil,
    },
  ];

  const frisch = () => {
    store.clear();
    rows.clear();
    localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ICH, keyType: "jwk" }));
  };

  for (const fall of faelle) {
    // a) Eine LAUFENDE Frist zieht mit — sie wird nicht auf jetzt + sieben Tage
    //    gehoben. Die alte laeuft in zwei Tagen ab, die frische wuerde in sieben.
    frisch();
    const laeuftAb = jetzt + 2 * TAG;
    localStorage.setItem(fall.schluessel(RAUM), JSON.stringify(fall.eintrag(laeuftAb)));
    ok(fall.umzug() === 1, `Vorbedingung: der ${fall.name}-Umzug hebt genau einen Eintrag`);
    ok(fall.lesen(RAUM) === laeuftAb,
       `${fall.name}: die laufende Frist zieht mit — kein Umbau schenkt ihr sieben frische Tage`);

    // b) Und sie wird nie nach HINTEN geschoben. Eine alte Frist, die weiter weg
    //    liegt als die frische, darf den Eintrag nicht laenger warten lassen.
    frisch();
    const zuWeit = jetzt + 99 * TAG;
    localStorage.setItem(fall.schluessel(RAUM), JSON.stringify(fall.eintrag(zuWeit)));
    fall.umzug();
    ok(fall.lesen(RAUM) === jetzt + 7 * TAG,
       `${fall.name}: eine weiter entfernte Frist wird NICHT uebernommen — nur herunter, nie darueber hinaus`);

    // c) Die Gegenprobe, ohne die a) nur hiesse „irgendeine Zahl steht da": ein
    //    Bestands-Eintrag OHNE Frist bekommt seine ab jetzt (**S15**).
    frisch();
    localStorage.setItem(fall.schluessel(RAUM), JSON.stringify(fall.eintrag(null)));
    fall.umzug();
    ok(fall.lesen(RAUM) === jetzt + 7 * TAG,
       `${fall.name}: ein Eintrag ohne Frist bekommt seine ab jetzt — dort gibt es nichts mitzunehmen`);
  }
}

// ── 12) JEDE wartende Art bekommt ihre Frist gestempelt (1874) ─────────────
//
// Die Frist haengt an der ZEILE, und zwischen dem Eintrag in der Warteschlange
// und seiner Zeile steht eine Zuordnung (`deliveryKindOfPendingCalendar`,
// `deliveryKindOfPendingTask`). Faellt eine Art dort auf `null` zurueck, ist sie
// still wieder ohne Frist — kein Uebersetzer sieht das, denn `null` ist ein
// gueltiger Rueckgabewert und muss es bleiben (eine neue Art darf ohne Zeile
// beginnen). Gemessen wird darum am ECHTEN Vormerken, Art fuer Art: was in
// dieser Warteschlange liegt, traegt eine Frist.
//
// Bis 1874 trugen zwoelf davon keine, und das hiess nicht „sieben Tage
// anderswo", sondern: das Versuchen endete nie (gemessen 1874c).
{
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ICH, keyType: "jwk" }));
  const bis = jetzt + 7 * TAG;

  const terminArten = [
    { kind: "invite", eventId: "e1", ackId: "ob-1", invite: { _t: "calendar_invite", eventId: "e1" } },
    { kind: "invite_cancel", eventId: "e2", ackId: "ob-2", cancel: { _t: "calendar_invite_cancel", eventId: "e2" } },
    { kind: "rsvp", eventId: "e3", rsvp: { _t: "calendar_rsvp", eventId: "e3" } },
    { kind: "proposal", proposalId: "p1", proposal: { _t: "calendar_proposal", proposalId: "p1" } },
    { kind: "proposal_response", proposalId: "p2", response: { _t: "calendar_proposal_response", proposalId: "p2" } },
    { kind: "event_alternative_proposal", proposalId: "g1", message: { _t: "event_alternative_proposal", proposalId: "g1" } },
  ];
  for (const item of terminArten) kalender.addCalendarPending(RAUM, item);
  const termine = kalender.loadCalendarPending(RAUM);
  ok(termine.length === terminArten.length,
     `Vorbedingung: jede Termin-Art liegt (${termine.length}/${terminArten.length})`);
  const terminOhne = termine.filter((i) => i.triesUntil !== bis).map((i) => i.kind);
  ok(terminOhne.length === 0,
     `jede wartende Termin-Art traegt die Frist ihrer Zeile${terminOhne.length ? " — OHNE: " + terminOhne.join(", ") : ""}`);

  const aufgabenArten = [
    { kind: "task_invite", taskId: "t1", ackId: "ob-3", msg: { _t: "task_invite", taskId: "t1" } },
    { kind: "task_list_invite", listId: "l1", ackId: "ob-4", msg: { _t: "task_list_invite", listId: "l1" } },
    { kind: "task_invite_revoke", taskId: "t2", ackId: "ob-5", msg: { _t: "task_invite_revoke", taskId: "t2" } },
    { kind: "task_list_invite_revoke", listId: "l2", ackId: "ob-6", msg: { _t: "task_list_invite_revoke", listId: "l2" } },
    { kind: "task_status_update", taskId: "t3", ackId: "ob-7", msg: { _t: "task_status_update", taskId: "t3" } },
    { kind: "task_list_item_status", listId: "l3", taskId: "t4", ackId: "ob-8", msg: { _t: "task_list_item_status" } },
    { kind: "task_invite_decline", taskId: "t5", ackId: "ob-9", msg: { _t: "task_invite_decline", taskId: "t5" } },
    { kind: "task_approval_report", taskId: "t6", msg: { _t: "task_approval_report", taskId: "t6" } },
    { kind: "task_approval_decision", taskId: "t7", memberDeviceId: DU, msg: { _t: "task_approval_decision" } },
    { kind: "family_reward", msg: { _t: "family_reward", award: { id: "aw1" } } },
  ];
  for (const item of aufgabenArten) aufgaben.addTaskPending(RAUM, item);
  const alle = aufgaben.loadTaskPending(RAUM);
  ok(alle.length === aufgabenArten.length,
     `Vorbedingung: jede Aufgaben-Art liegt (${alle.length}/${aufgabenArten.length})`);
  const aufgabenOhne = alle.filter((i) => i.triesUntil !== bis).map((i) => i.kind);
  ok(aufgabenOhne.length === 0,
     `jede wartende Aufgaben-Art traegt die Frist ihrer Zeile${aufgabenOhne.length ? " — OHNE: " + aufgabenOhne.join(", ") : ""}`);

  // Die Gegenprobe, ohne die beides nur hiesse „irgendeine Zahl steht da":
  // eine Art, die ihre Zeile NICHT findet, bekommt weiterhin keine Frist.
  aufgaben.addTaskPending(RAUM, { kind: "gibtesnicht", taskId: "t8", msg: {} });
  const fremd = aufgaben.loadTaskPending(RAUM).find((i) => i.kind === "gibtesnicht");
  ok(fremd !== undefined && fremd.triesUntil === undefined,
     "Gegenprobe: eine Art ohne Zeile bekommt weiterhin KEINE Frist — geraten wird nichts (**A17**)");
}

Date.now = echteUhr;
if (failed > 0) { console.error(`\n${failed} FEHLER`); process.exit(1); }
console.log("\nAlle Pruefungen gruen");
