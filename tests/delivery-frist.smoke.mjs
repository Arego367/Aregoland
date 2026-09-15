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
//   5. **Das Nein einer Sperre beendet das Versuchen in ALLEN vier
//      Warteschlangen, sofort** — und nimmt nichts weg, die Datei-Bytes
//      eingeschlossen („erneut senden" braucht sie).
//   6. **Der Abwesende kippt NICHT vor der Frist.** Ohne diese Gegenprobe
//      hiesse Fall 5 nur, dass irgendwann irgendetwas endet.
//   7. **Kein Grund im Zustand.** Nach dem Nein steht in keinem Eintrag, WELCHER
//      der drei Ausloeser es war — eine Oberflaeche koennte ihn sonst spaeter
//      doch zeigen (**P9**).
//   8. **Statisch: keine Warteschlange faellt aus dem Nein heraus.** Wer eine
//      fuenfte baut und sie in `delivery-refusal.ts` vergisst, sendet gegen eine
//      Sperre weiter — dagegen steht kein Uebersetzer. Beide Seiten werden aus
//      dem Quelltext ABGELEITET, nicht abgeschrieben.
//
// ER LIEST MIT `readFileSync`, NICHT mit einer baumweiten Suche: ein NUL-Byte
// macht eine `.ts`-Datei fuer ripgrep zur Binaerdatei (Card 0.56).
//
// Laeuft als:  npx tsx tests/delivery-frist.smoke.mjs
import { webcrypto } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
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

const pipeline = await import("../src/app/lib/delivery-pipeline.ts");
const chats = await import("../src/app/lib/chats.ts");
const kalender = await import("../src/app/lib/calendar-invitations.ts");
const aufgaben = await import("../src/app/lib/task-invitations.ts");
const abweisung = await import("../src/app/lib/delivery-refusal.ts");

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

  // Der Deckel haengt an der Sorte, nicht mehr an `clearedBy` — und genau die
  // drei Zeilen ohne Quittungs-Weg tragen keinen. Ohne diese Gegenprobe hiesse
  // „acht" nur, dass irgendwo eine Acht steht.
  const ohneDeckel = zeilen
    .filter(([, r]) => r.expiry.ends === "deadline" && r.expiry.quietAfter === null)
    .map(([k]) => k).sort();
  const ohneQuittung = zeilen
    .filter(([, r]) => r.durability.parkAt !== "none" && r.durability.clearedBy === "own-send-ok")
    .map(([k]) => k).sort();
  ok(ohneDeckel.length > 0, `Vorbedingung: es gibt Zeilen ohne Deckel (${ohneDeckel.join(", ")})`);
  ok(ohneDeckel.join(",") === ohneQuittung.join(","),
     "ohne Quittungs-Weg kein Deckel — und mit Quittungs-Weg einer");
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

// ── 5) Das Nein beendet das Versuchen in allen vier Warteschlangen ──────────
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

  const liegtNoch = async () => [
    chats.loadPendingMessages(RAUM)[0]?.triesUntil,
    (await chats.loadPendingFiles(RAUM))[0]?.triesUntil,
    kalender.loadCalendarPending(RAUM)[0]?.triesUntil,
    aufgaben.loadTaskPending(RAUM)[0]?.triesUntil,
  ];

  const vorDemNein = await liegtNoch();
  ok(vorDemNein.every((t) => pipeline.tryingEnded(t) === false),
     `Vorbedingung: alle vier warten noch (${vorDemNein.length} Eintraege)`);

  // Abgewartet wird AM NEIN selbst, nicht an einer geratenen Wartezeit und
  // schon gar nicht an einem eigenen Aufruf der Datei-Warteschlange: der taete
  // die Arbeit, die hier gemessen werden soll.
  await abweisung.endTryingForRoom(RAUM);

  const nachDemNein = await liegtNoch();
  ok(nachDemNein.every((t) => pipeline.tryingEnded(t) === true),
     "DAS NEIN BEENDET DAS VERSUCHEN IN ALLEN VIER — sofort, nicht nach sieben Tagen (**S2**)");

  ok(chats.loadPendingMessages(RAUM).length === 1
     && kalender.loadCalendarPending(RAUM).length === 1
     && aufgaben.loadTaskPending(RAUM).length === 1,
     "…und nimmt nichts weg: alles liegt weiter beim Absender");
  const datei = (await chats.loadPendingFiles(RAUM))[0];
  ok(datei?.fileData === "QUJD",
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
  ok(setzer.size >= 3, `Vorbedingung: die Warteschlangen melden sich (${[...setzer.keys()].join(", ")})`);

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
  ok(vergessen.length === 0,
     `jede Warteschlange haengt am Nein — keine vergessen (${vergessen.join(", ") || "keine"})`);
}

Date.now = echteUhr;
if (failed > 0) { console.error(`\n${failed} FEHLER`); process.exit(1); }
console.log("\nAlle Pruefungen gruen");
