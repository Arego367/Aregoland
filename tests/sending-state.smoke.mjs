// Der Zustand einer Sendung (1834, Card 0.89 — P16, P9, S2, A20).
//
// WAS ER HAELT, und was sonst niemand haelt:
//
//   1. **Drei Zustaende, kein vierter, kein Grund.** Die Union `SendingState`
//      wird aus dem Quelltext gelesen und muss genau drei Glieder haben; jedes
//      Ergebnis der Faltung ist eines davon oder `null` und traegt kein zweites
//      Feld. Das Sendungs-Buch nimmt kein Feld an, das nicht in seiner
//      geschlossenen Liste steht — ein `reason`, der auf der Leitung
//      mitkommt, liegt danach nirgends.
//   2. **Ein Haken nur auf eine echte Quittung.** `noteSendingReached` wird aus
//      dem Quelltext abgeleitet, und jede Aufrufstelle muss im Rumpf eines der
//      zwei Quittungs-Handler stehen (`onDeliveryAck`, `onPacketAck`). Ein
//      dritter Schreiber macht den Lauf rot. Dazu: keine Stelle, die ein
//      Zeichen zeichnet oder liest, fasst `.status` an — das Feld steht an drei
//      Stellen ohne jede Quittung auf „delivered".
//   3. **Die Schwelle (1834ad).** Geraete → Person (eines quittiert = erreicht,
//      alle beendet = beendet), Personen → Sendung (eine beendet → X, sonst
//      eine wartet → Uhr, sonst eine unbekannt → nichts, sonst alle erreicht →
//      Haken). Mit den Gegenproben, ohne die die Regeln nur hiessen, dass
//      irgendetwas herauskommt: erreicht bleibt erreicht, auch wenn das
//      Tablet-Auftrag am siebten Tag endet; ein Ziel, dessen Auftrag der eigene
//      Sende-Erfolg geraeumt hat, haelt den Haken zurueck; eine ALTE Quittung
//      (Termin bearbeitet) zaehlt nicht fuer die neue Fassung; eine nie
//      verbuchte Sendung wird nie „zugestellt".
//   4. **Das Buch ueber zwei Geraete.** Eine Quittung, die das Schwestergeraet
//      notiert hat, geht hinter einem eigenen Schreiben nicht verloren; eine
//      Neu-Vormerkung (neue Quittungs-Kennung) gewinnt; `done` gewinnt.
//   5. **Die Frist ueber zwei Geraete** (1834ac Q2). Innerhalb einer Runde gewinnt
//      die fruehere Frist (sonst hebt ein Schwestergeraet ein Nein zurueck auf
//      die Uhr); eine hoehere Runde — „erneut senden" — gewinnt ganz. Und
//      `resendOrder` oeffnet nur, was wirklich beendet ist.
//   6. **Die liegengebliebene Einladung** (1834ac Q4): eine Ausladung raeumt die
//      wartende Einladung desselben Termins fuer dieses Ziel — und nur diese.
//   7. **Die Datei ohne Bytes** (1834w). Nur dort steht ein Grund: eine nicht
//      zugestellte Datei, deren eigene Bytes weg sind, landet in `bytesGone`.
//      Eine Datei MIT Bytes und ein nicht zugestellter Text landen dort nicht
//      (Gegenproben). Und im Chat steht vor dem „Erneut senden" die Weiche auf
//      `bytesGone` — ohne sie boete das Menue einen Eintrag an, der nichts tut.
//
// MUTANTEN, von Hand gefahren beim Bau (je rot, heil gruen):
//   M1 `SendingState` um `"refused"` erweitert                 → 1 Halt (1a)
//   M2 Faltung: `any reached → delivered` statt „alle"          → 4 Halte (3c, 3d, 3e, 3g)
//   M3 Faltung: erreicht wird nach „beendet" geprueft          → 1 Halt (3b)
//   M4 `noteSendingReached` zusaetzlich neben dem Flush-`cappedRemove` → 1 Halt (2a)
//   M5 `SendingSign` liest ein `.status`                       → 1 Halt (2c)
//   M6 `applyUpsert` uebernimmt das eingehende Objekt ungefiltert → 1 Halt (1c)
//   M7 `mergeRound`: `Math.max` statt `Math.min`                → 4 Halte (5a, 5b0, 5b1, 5b)
//   M8 `mergeRound`: Runde wird nicht verglichen                → 2 Halte (5b, 5c)
//   M9 `addCalendarPending` ohne das Raeumen der Einladung      → 1 Halt (6a)
//   M10 `readChatSendingStates` setzt `bytesGone` bei jeder X-Datei → 1 Halt (7b)
//   M11 die `bytesGone`-Weiche im ChatScreen entfernt           → 1 Halt (7d)
//   2076 (Abschnitt 8, je ein Lauf):
//   M12 Erst-Einladung bei jeder Aenderung neu vorgemerkt       → 2 Halte (8n, 8o)
//   M13 Erst-Einladung nie als erreicht notiert                → 2 Halte (8n, 8o)
//   M14 Nachklang ohne Gnade (unbekannt → sofort weg)           → 3 Halte (8d, 8e, 8f)
//   M15 Termin-Zeile faltet die Ausladung nicht mit            → 1 Halt (8o)
//   8o haengt an 8n (dasselbe Wort), darum sind M12/M13 dort beide rot.
//   2076r/s:
//   M16 Kehrer in alter Form (nur chat/invite/answer)          → 5 Halte (8r–8v)
//   M17 Kehrer ohne die Nachklang-Schnappschuesse              → 2 Halte (8s, 8u)
//   M18 verwaiste Listen-Aufgabe nicht als frei gezaehlt       → 1 Halt (8w)
//   2076aq:
//   M19 die Welle liest aus dem Topf wieder nur Text            → 2 Halte (9a, 9b)
//   2755 (Abschnitt 10):
//   M20 Aufgaben-Zeile faltet die weitergeschickten Zustaende nicht → 4 Halte (10c, 10d, 10e, 10j)
//   M21 Erst-Einladung der Aufgabe bei jeder Aenderung neu vorgemerkt → 1 Halt (10i)
//   2754 (Abschnitt 11):
//   M22 Quittungs-Handler notiert die Kreis-Sendung nicht           → 11b (kein Haken)
//   M23 Gruppen-Zeile faltet alle Auftraege als EINE Sendung        → 11f
//   M24 `reopenEnded` oeffnet auch, was noch versucht wird          → 11e2
//   M25 Menschen-Zeile ohne die Aufgaben-Einladung                  → 11h
//   M26 Nachsende-Lauf gibt offline Vorgemerktem keine Kennung      → 11l, 11m
//
// ER LIEST MIT `readFileSync`, NICHT mit einer baumweiten Suche: ein NUL-Byte
// macht eine `.ts`-Datei fuer ripgrep zur Binaerdatei (Card 0.56).
//
// Laeuft als:  npx tsx tests/sending-state.smoke.mjs
import { webcrypto } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve, relative, join } from "node:path";
import { warnPoint } from "./gate-warn-point.mjs";
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).
if (!globalThis.crypto) globalThis.crypto = webcrypto;

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const SRC = resolve(ROOT, "src");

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

// IndexedDB-Eigenbau — dasselbe Muster wie `delivery-frist.smoke.mjs` (**A13**).
const rows = new Map();
const idbStore = {
  put: (v, k) => { rows.set(k ?? v?.id, v); return {}; },
  get: (k) => { const r = {}; queueMicrotask(() => { r.result = rows.get(k); r.onsuccess?.(); }); return r; },
  getKey: (k) => { const r = {}; queueMicrotask(() => { r.result = rows.has(k) ? k : undefined; r.onsuccess?.(); }); return r; },
  getAllKeys: () => { const r = {}; queueMicrotask(() => { r.result = [...rows.keys()]; r.onsuccess?.(); }); return r; },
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

let jetzt = 1_790_000_000_000;
Date.now = () => jetzt;

let failed = 0;
const ok = (c, m) => { if (!c) { console.error("FAIL:", m); failed++; } else console.log("ok:", m); };

const ICH = "a1a1a1a1a1a1a1a1a1a1a1a1";
const ANNA = "b1b1b1b1b1b1b1b1b1b1b1b1";
const ANNA_TABLET = "b2b2b2b2b2b2b2b2b2b2b2b2";
const BEN = "c1c1c1c1c1c1c1c1c1c1c1c1";
const CARL = "d1d1d1d1d1d1d1d1d1d1d1d1";
const raum = (a, b) => [a, b].sort().join(":");
const ichBin = () => localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ICH, keyType: "jwk" }));
/** Frischer Speicher — samt der eigenen Identitaet, ohne die kein Paar-Raum einer ist. */
const frisch = () => { store.clear(); ichBin(); };
ichBin();

const TAG = 24 * 60 * 60 * 1000;
// 3897a: card 5's event store and day frame, and card 11's Pinnwand and
// „Wer bringt was“ (read by the start sweep), run in the core's cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const zustand = await import("../src/app/lib/sending-state.ts");
const buch = await import("../src/app/lib/sending-ledger.ts");
const q = await import("../src/app/lib/delivery-queue.ts");
const chats = await import("../src/app/lib/chats.ts");
const kalender = await import("../src/app/lib/calendar-invitations.ts");
const lesen = await import("../src/app/lib/sending-read.ts");

const quelle = (p) => readFileSync(resolve(ROOT, p), "utf8");
function alleQuellen(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...alleQuellen(p));
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}
const QUELLEN = alleQuellen(SRC).map((p) => ({ datei: relative(ROOT, p), text: readFileSync(p, "utf8") }));
warnPoint(QUELLEN.length > 300, `Vorbedingung: der Baum ist gelesen (${QUELLEN.length} Dateien)`);

/** Ohne Kommentare — ein Satz ueber eine Funktion ist kein Aufruf. */
const ohneKommentare = (s) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`])\/\/[^\n]*/g, (m, a) => a + " ".repeat(m.length - a.length));

// ── 1) Drei Zustaende, kein vierter, kein Grund ─────────────────────────────
{
  const src = quelle("src/app/lib/sending-state.ts");
  const union = src.match(/export type SendingState\s*=\s*([^;]+);/)?.[1] ?? "";
  const glieder = union.split("|").map((s) => s.trim()).filter(Boolean);
  warnPoint(glieder.length === 3 && ["\"in-delivery\"", "\"delivered\"", "\"not-delivered\""].every((g) => glieder.includes(g)),
     `1a: SendingState hat genau drei Glieder (${glieder.join(" | ")})`);

  const samePerson = (a, b) => a === b || ([a, b].every((x) => x === ANNA || x === ANNA_TABLET));
  const orte = [ANNA, ANNA_TABLET, BEN];
  const faelle = [];
  for (const parked of [{}, { [ANNA]: "r", [ANNA_TABLET]: "r", [BEN]: "r" }]) {
    for (const reached of [{}, { [ANNA]: "r" }, { [BEN]: "r" }, { [ANNA]: "r", [BEN]: "r" }, { [ANNA_TABLET]: "alt" }]) {
      for (const offen of [[], [ANNA], [BEN], [ANNA, BEN]]) {
        for (const beendet of [[], [ANNA_TABLET], [BEN]]) {
          faelle.push({
            recipients: Object.keys(parked), parked, reached, samePerson, now: jetzt,
            orders: [...offen.map((t) => ({ target: t, triesUntil: jetzt + TAG })), ...beendet.map((t) => ({ target: t, triesUntil: jetzt - 1 }))],
          });
        }
      }
    }
  }
  const ergebnisse = faelle.map((f) => zustand.foldSendingState(f));
  const erlaubt = new Set(["in-delivery", "delivered", "not-delivered", null]);
  ok(ergebnisse.every((e) => erlaubt.has(e.state)), `1b: jedes Ergebnis ist einer der drei Zustaende oder keiner (${faelle.length} Faelle)`);
  ok(ergebnisse.every((e) => Object.keys(e).sort().join(",") === "nextChangeAt,state"),
     "1b2: und traegt kein Feld ausser Zustand und naechstem Wechsel — kein Grund");
  ok(new Set(ergebnisse.map((e) => e.state)).size === 4, "1b3 Gegenprobe: die Faelle erreichen wirklich alle vier Ausgaenge");
  void orte;

  frisch();
  buch.sendingLedgerPot.applyUpsert({ id: "chat:m-grund", parked: { [ANNA]: "m-grund" }, reached: {}, updatedAt: "2026-09-17T10:00:00.000Z", reason: "blocked", blockedBy: ANNA }, { live: true });
  const abgelegt = localStorage.getItem("aregoland_sending_ledger") ?? "";
  ok(abgelegt.includes("m-grund") && !abgelegt.includes("reason") && !abgelegt.includes("blocked"),
     "1c: ein Grund, der auf der Leitung mitkommt, liegt danach nirgends im Buch");
  const felder = (quelle("src/app/lib/sending-ledger.ts").match(/export interface SendingRecord \{([\s\S]*?)\n\}/)?.[1] ?? "")
    .replace(/\/\*[\s\S]*?\*\//g, "").match(/^\s*(\w+)\??:/gm)?.map((f) => f.replace(/[\s?:]/g, "")).sort() ?? [];
  warnPoint(felder.join(",") === "done,id,parked,reached,updatedAt", `1d: die Feld-Liste des Buchs ist geschlossen (${felder.join(", ")})`);
}

// ── 2) Ein Haken nur auf eine echte Quittung ────────────────────────────────
{
  const stellen = [];
  for (const { datei, text } of QUELLEN) {
    const roh = ohneKommentare(text);
    for (const m of roh.matchAll(/\bnoteSendingReached\s*\(/g)) {
      if (datei === "src/app/lib/sending-ledger.ts" && /export function noteSendingReached\s*\($/.test(roh.slice(0, m.index + m[0].length))) continue;
      stellen.push({ datei, at: m.index, roh });
    }
  }
  // Der Rumpf eines Quittungs-Handlers: von `manager.onDeliveryAck(` bzw.
  // `manager.onPacketAck(` bis zur schliessenden Klammer seines Aufrufs.
  const imHandler = ({ roh, at }) => {
    for (const name of ["onDeliveryAck", "onPacketAck"]) {
      for (const m of roh.matchAll(new RegExp(`manager\\.${name}\\(`, "g"))) {
        let tiefe = 0;
        for (let i = m.index + m[0].length - 1; i < roh.length; i++) {
          if (roh[i] === "(") tiefe++;
          else if (roh[i] === ")") { tiefe--; if (tiefe === 0) { if (at > m.index && at < i) return name; break; } }
        }
      }
    }
    return null;
  };
  const draussen = stellen.filter((s) => s.datei !== "src/app/hooks/use-p2p-handlers.ts" || !imHandler(s));
  warnPoint(stellen.length >= 3, `Vorbedingung: die Aufrufstellen sind gefunden (${stellen.length})`);
  warnPoint(draussen.length === 0,
     `2a: „erreicht" schreiben nur die zwei Quittungs-Handler (${draussen.map((s) => s.datei).join(", ") || "keine Stelle draussen"})`);
  const handler = new Set(stellen.map(imHandler).filter(Boolean));
  warnPoint(handler.has("onDeliveryAck") && handler.has("onPacketAck"), "2b: und zwar beide — Chat und Termin");

  const zeichnen = ["src/app/components/SendingSign.tsx", "src/app/components/SendingLine.tsx", "src/app/lib/sending-state.ts", "src/app/lib/sending-read.ts"];
  const liestStatus = zeichnen.filter((p) => /\.status\b|\bstatus\s*===/.test(ohneKommentare(quelle(p))));
  warnPoint(liestStatus.length === 0, `2c: keine Stelle, die ein Zeichen macht, liest \`.status\` (${liestStatus.join(", ") || "keine"})`);
  const chat = ohneKommentare(quelle("src/app/components/ChatScreen.tsx"));
  const zeichenQuellen = [...chat.matchAll(/<SendingSign state=\{([^}]*)\}/g)].map((m) => m[1].trim());
  warnPoint(zeichenQuellen.length >= 2 && zeichenQuellen.every((z) => z === "sendingStateOf(msg)" || z === "sendingState"),
     `2d: jedes Zeichen im Chat kommt aus dem Sendungs-Zustand (${zeichenQuellen.join(" · ")})`);
  const parkStellen = QUELLEN.flatMap(({ datei, text }) =>
    [...ohneKommentare(text).matchAll(/\bnoteSendingParked\s*\(/g)].map(() => datei))
    .filter((d) => d !== "src/app/lib/sending-ledger.ts");
  // 2076: the task queue's park grip joins — a task or list withdrawal has a
  // surface for its state (the Nachklang, 0.1.68), and a surface reads the ledger.
  // 2754: and the circle queues' one grip — a moment and an area object have a
  // place for their state too (the full view, the object line).
  const parkGriffe = new Set(["src/app/lib/chats.ts", "src/app/lib/calendar-invitations.ts", "src/app/lib/task-invitations.ts", "src/app/lib/circle-receipts.ts"]);
  warnPoint(parkStellen.length > 0 && parkStellen.every((d) => parkGriffe.has(d)),
     `2e: „vorgemerkt" schreiben nur die Park-Griffe der Warteschlangen (${[...new Set(parkStellen)].join(", ")})`);
}

// ── 3) Die Schwelle ─────────────────────────────────────────────────────────
{
  const samePerson = (a, b) => a === b || ([a, b].every((x) => x === ANNA || x === ANNA_TABLET));
  const falte = (o) => zustand.foldSendingState({ samePerson, now: jetzt, reached: {}, orders: [], ...o }).state;
  const offen = (t) => ({ target: t, triesUntil: jetzt + TAG });
  const aus = (t) => ({ target: t, triesUntil: jetzt - 1 });
  const zweiGeraete = { recipients: [ANNA, ANNA_TABLET], parked: { [ANNA]: "m", [ANNA_TABLET]: "m" } };

  ok(falte({ ...zweiGeraete, reached: { [ANNA]: "m" }, orders: [offen(ANNA_TABLET)] }) === "delivered",
     "3a: eine Person ist erreicht, sobald EINES ihrer Geraete quittiert — das Tablet in der Schublade haelt nichts auf");
  ok(falte({ ...zweiGeraete, reached: { [ANNA]: "m" }, orders: [aus(ANNA_TABLET)] }) === "delivered",
     "3b: ERREICHT BLEIBT ERREICHT — endet der Tablet-Auftrag am siebten Tag, kippt der Haken nicht auf X");
  ok(falte({ ...zweiGeraete, orders: [offen(ANNA), aus(ANNA_TABLET)] }) === "in-delivery",
     "3b2: beendet ist eine Person erst, wenn ALLE ihre Auftraege endeten");
  ok(falte({ ...zweiGeraete, orders: [aus(ANNA), aus(ANNA_TABLET)] }) === "not-delivered", "3b3: … dann X");

  const kreis = { recipients: [ANNA, BEN, CARL], parked: { [ANNA]: "k", [BEN]: "k", [CARL]: "k" } };
  ok(falte({ ...kreis, reached: { [ANNA]: "k", [BEN]: "k" }, orders: [offen(CARL)] }) === "in-delivery",
     "3c: im Kreis: solange einer aussteht, die Uhr — nicht der Haken");
  ok(falte({ ...kreis, reached: { [ANNA]: "k", [BEN]: "k" }, orders: [aus(CARL)] }) === "not-delivered",
     "3d: endet das Versuchen fuer einen, X — auch wenn die anderen ankamen");
  ok(falte({ ...kreis, reached: { [ANNA]: "k", [BEN]: "k" }, orders: [] }) === null,
     "3e: hat der eigene Sende-Erfolg den Eintrag eines Mitglieds geraeumt, weiss das Geraet es nicht — kein Zeichen, kein Haken");
  ok(falte({ ...kreis, reached: { [ANNA]: "k", [BEN]: "k", [CARL]: "k" } }) === "delivered",
     "3f Gegenprobe: erst wenn alle quittiert haben, der Haken");
  ok(falte({ ...kreis, reached: { [ANNA]: "k" }, orders: [aus(BEN), offen(CARL)] }) === "not-delivered",
     "3g: X geht vor Uhr");

  ok(falte({ recipients: [ANNA], parked: { [ANNA]: "neu" }, reached: { [ANNA]: "alt" }, orders: [offen(ANNA)] }) === "in-delivery",
     "3h: eine ALTE Quittung (vor der Bearbeitung) zaehlt nicht fuer die neue Fassung");
  ok(falte({ recipients: [], parked: {}, reached: { [ANNA]: "m" }, orders: [] }) === null,
     "3i: eine nie verbuchte Sendung wird nie „zugestellt\", auch mit Quittung");
  ok(falte({ recipients: [], parked: {}, orders: [aus(ANNA)] }) === "not-delivered",
     "3j Gegenprobe: … aber ihr liegender Auftrag sagt weiter Uhr oder X");
  ok(zustand.foldSendingState({ recipients: [ANNA], parked: { [ANNA]: "m" }, reached: {}, samePerson, now: jetzt, orders: [{ target: ANNA, triesUntil: jetzt + 5 }, { target: ANNA, triesUntil: jetzt + 9 }] }).nextChangeAt === jetzt + 5,
     "3k: der naechste Wechsel ist die frueheste laufende Frist — die Anzeige kippt auch ohne Schreiben");
  ok(falte({ recipients: [ANNA], parked: {}, reached: {}, done: true }) === "delivered", "3l: `done` ist zugestellt");
}

// ── 4) Das Buch ueber zwei Geraete ──────────────────────────────────────────
{
  frisch();
  buch.noteSendingParked("chat:m-4", ANNA, "m-4");
  buch.noteSendingParked("chat:m-4", BEN, "m-4");
  ok(JSON.stringify(buch.readSending("chat:m-4")?.parked) === JSON.stringify({ [ANNA]: "m-4", [BEN]: "m-4" }), "4a: vorgemerkt steht mit Quittungs-Kennung im Buch");
  const vomTablet = { id: "chat:m-4", parked: { [ANNA]: "m-4", [BEN]: "m-4" }, reached: { [BEN]: "m-4" }, updatedAt: "2020-01-01T00:00:00.000Z" };
  buch.noteSendingReached("chat:m-4", ANNA, "m-4");
  buch.sendingLedgerPot.applyUpsert(vomTablet, { live: true });
  const nach = buch.readSending("chat:m-4");
  ok(nach?.reached[ANNA] === "m-4" && nach?.reached[BEN] === "m-4",
     "4b: eine Quittung vom Schwestergeraet geht hinter der eigenen (juengeren) nicht verloren — und die eigene nicht hinter ihr");

  buch.noteSendingParked("invite:t-4", ANNA, "r-alt");
  buch.noteSendingReached("invite:t-4", ANNA, "r-alt");
  buch.noteSendingParked("invite:t-4", ANNA, "r-neu");
  ok(buch.readSending("invite:t-4")?.reached[ANNA] === undefined, "4c: eine Neu-Vormerkung (Termin bearbeitet) nimmt die alte Quittung weg");
  buch.sendingLedgerPot.applyUpsert({ id: "invite:t-4", parked: { [ANNA]: "r-alt" }, reached: { [ANNA]: "r-alt" }, updatedAt: "2020-01-01T00:00:00.000Z" }, { live: true });
  const t4 = buch.readSending("invite:t-4");
  ok(t4?.parked[ANNA] === "r-neu" && t4?.reached[ANNA] === undefined,
     "4d: eine aeltere Abschrift vom Schwestergeraet holt die alte Fassung nicht zurueck");

  buch.sendingLedgerPot.applyUpsert({ id: "chat:m-4", parked: {}, reached: {}, done: true, updatedAt: "2020-01-01T00:00:00.000Z" }, { live: true });
  ok(buch.readSending("chat:m-4")?.done === true, "4e: `done` gewinnt");
  buch.noteSendingParked("chat:m-4", CARL, "m-4");
  ok(buch.readSending("chat:m-4")?.done === true && !buch.readSending("chat:m-4")?.parked[CARL], "4f: und bleibt, was es ist");
}

// ── 5) Die Frist ueber zwei Geraete ─────────────────────────────────────────
{
  frisch();
  q.initDeliveryQueueSync();
  const r = raum(ICH, ANNA);
  chats.savePendingMessage(r, "m-5", "Hallo");
  const auftrag = q.loadOrders(ANNA).find((o) => o.receipt === "m-5");
  ok(!!auftrag && typeof auftrag.triesUntil === "number", "Vorbedingung: der Auftrag traegt eine Frist");
  chats.endPendingMessageTrying(r, "m-5", jetzt);
  const abschrift = { ...auftrag, attemptsBy: { [ANNA_TABLET]: 1 }, updatedAt: new Date(jetzt + 60_000).toISOString() };
  q.deliveryOrderPot.applyUpsert(abschrift, { live: true });
  ok(q.loadOrders(ANNA).find((o) => o.receipt === "m-5")?.triesUntil === jetzt,
     "5a: eine JUENGERE Abschrift von vor dem Nein hebt die Frist nicht zurueck (gleiche Runde → Math.min)");

  jetzt += 1000;
  ok(q.resendOrder(ANNA, "m-5", jetzt) === true, "5b0: erneut senden oeffnet den beendeten Auftrag");
  const neu = q.loadOrders(ANNA).find((o) => o.receipt === "m-5");
  ok(neu.round === 1 && neu.triesUntil === jetzt + 7 * TAG && Object.keys(neu.attemptsBy).length === 0,
     "5b1: … mit neuer Frist, Zaehler auf null und naechster Runde");
  q.deliveryOrderPot.applyUpsert({ ...auftrag, triesUntil: jetzt - 1000, updatedAt: new Date(jetzt + 120_000).toISOString() }, { live: true });
  ok(q.loadOrders(ANNA).find((o) => o.receipt === "m-5")?.triesUntil === jetzt + 7 * TAG,
     "5b: eine noch so junge Abschrift der ALTEN Runde nimmt das erneute Senden nicht zurueck");
  ok(q.resendOrder(ANNA, "m-5", jetzt) === false, "5c: ein Auftrag, der noch versucht, wird nicht erneut geoeffnet");
}

// ── 6) Die liegengebliebene Einladung ───────────────────────────────────────
{
  frisch();
  const r = raum(ICH, ANNA);
  kalender.addCalendarPending(r, { kind: "invite", eventId: "t-6", invite: { _t: "calendar_invite", eventId: "t-6" }, ackId: "ack-6" });
  kalender.addCalendarPending(r, { kind: "invite", eventId: "t-anders", invite: { _t: "calendar_invite", eventId: "t-anders" }, ackId: "ack-anders" });
  ok(buch.readSending("invite:t-6")?.parked[ANNA] === "ack-6", "Vorbedingung: die Einladung steht vorgemerkt im Buch");
  kalender.addCalendarPending(r, { kind: "invite_cancel", eventId: "t-6", cancel: { _t: "calendar_invite_cancel", eventId: "t-6" }, ackId: "ack-6c" });
  const liegt = kalender.loadCalendarPending(r).map((i) => `${i.kind}:${i.eventId}`).sort();
  ok(!liegt.includes("invite:t-6") && liegt.includes("invite_cancel:t-6"), "6a: die Ausladung raeumt die wartende Einladung desselben Termins");
  ok(liegt.includes("invite:t-anders"), "6b Gegenprobe: die Einladung eines ANDEREN Termins bleibt");
  const weg = kalender.removeCalendarPendingByAckIds(r, ["ack-anders", "ack-fremd"]);
  ok(weg.length === 1 && weg[0].receipt === "ack-anders" && weg[0].target === ANNA,
     "6c: die Quittung gibt genau zurueck, was sie wirklich geraeumt hat — der Handler notiert nur das");
}

// ── 7) Die Datei ohne Bytes ─────────────────────────────────────────────────
{
  frisch();
  rows.clear();
  const r = raum(ICH, ANNA);
  // 4352b: a waiting file names its medium; „bytes gone" = the medium is not in the store.
  await chats.savePendingFile(r, { msgId: "f-weg", mediaId: "cm-00000000000000ee", fileName: "a.jpg", fileMime: "image/jpeg" });
  await chats.savePendingFile(r, { msgId: "f-da", fileName: "b.jpg", fileMime: "image/jpeg", fileData: "AAAA" });
  chats.savePendingMessage(r, "t-x", "Text");
  await chats.endPendingFileTrying(r, "f-weg", jetzt);
  await chats.endPendingFileTrying(r, "f-da", jetzt);
  chats.endPendingMessageTrying(r, "t-x", jetzt);
  jetzt += 1;
  const gelesen = await lesen.readChatSendingStates(["f-weg", "f-da", "t-x"], jetzt);
  ok(gelesen.states.get("f-weg") === "not-delivered" && gelesen.states.get("f-da") === "not-delivered" && gelesen.states.get("t-x") === "not-delivered",
     "Vorbedingung: alle drei stehen auf X");
  ok(gelesen.bytesGone.has("f-weg"), "7a: die Datei, deren Bytes hier weg sind, traegt den Grund");
  ok(!gelesen.bytesGone.has("f-da") && !gelesen.bytesGone.has("t-x"),
     "7b: eine Datei MIT Bytes und ein Text tragen keinen — die anderen Wege in „nicht zugestellt\" bleiben ohne Satz");
  ok([...Object.keys(gelesen)].sort().join(",") === "bytesGone,nextChangeAt,states", "7c: der Grund steht neben dem Zustand, nicht in ihm");
  // 7d (2373c): the menu entry is not read as text order but DRIVEN — the
  // expression the chat bubble spreads first into its `actions` is cut out of
  // ChatScreen.tsx and evaluated for one message, with the bytes gone and with
  // the bytes there. A switch killed with its wording kept
  // (`false && sending.bytesGone.has(…)`) offers "resend" for a file without
  // bytes and turns this red.
  {
    const { ts, cut, drive } = await import("./harness/source-reader.mjs");
    const CHAT = "src/app/components/ChatScreen.tsx";
    const up = (n) => { let p = n.parent; while (p && ts.isParenthesizedExpression(p)) p = p.parent; return p; };
    const menu = cut(CHAT, (n) => {
      if (!ts.isConditionalExpression(n) || !/\bsendingStateOf\s*\(/.test(n.condition.getText())) return false;
      const spread = up(n);
      const attr = spread && ts.isSpreadElement(spread) && ts.isArrayLiteralExpression(spread.parent) && ts.isJsxExpression(spread.parent.parent)
        ? spread.parent.parent.parent : null;
      return !!attr && ts.isJsxAttribute(attr) && attr.name.getText() === "actions";
    });
    const resent = [];
    const eintraege = (zustand, weg, ausgetreten = false) => menu.text ? drive(menu.text, {
      sendingStateOf: () => zustand,
      msg: { id: "f-weg" },
      sending: { bytesGone: new Set(weg ? ["f-weg"] : []) },
      membershipEnded: ausgetreten,
      t: (k) => k,
      AlertCircle: "AlertCircle",
      RotateCw: "RotateCw",
      resendChatSending: (id) => { resent.push(id); },
    }, { name: CHAT }).value : null;
    const ohneBytes = eintraege("not-delivered", true);
    const mitBytes = eintraege("not-delivered", false);
    const unterwegs = eintraege("in-delivery", false);
    ok(Array.isArray(ohneBytes), "7d: precondition — the first entries of the bubble menu are found in ChatScreen.tsx");
    ok(Array.isArray(mitBytes) && mitBytes.length === 1 && mitBytes[0].id === "resend" && !mitBytes[0].disabled,
       "7d: counter-probe — a not-delivered message WITH bytes offers „Erneut senden\" (the driven expression runs)");
    mitBytes?.[0]?.onClick?.();
    ok(resent.length === 1 && resent[0] === "f-weg", "7d: and that entry really resends this message");
    ok(Array.isArray(ohneBytes) && ohneBytes.length === 1 && ohneBytes[0].id === "resend-bytes-gone" && ohneBytes[0].disabled === true,
       "7d: a file whose bytes are gone shows the locked reason INSTEAD of „Erneut senden\" — the switch decides first");
    ok(Array.isArray(unterwegs) && unterwegs.length === 0, "7d: a message still in delivery gets neither entry");
    // 7m (2759, card 0.1.78): taken out of the group, „Erneut senden" is
    // LOCKED, not missing, and carries the first sentence verbatim — whether
    // or not the bytes are still here (nothing would leave the device anyway).
    const ausgetreten = eintraege("not-delivered", false, true);
    ok(Array.isArray(ausgetreten) && ausgetreten.length === 1 && ausgetreten[0].disabled === true
       && ausgetreten[0].disabledLabel === "kreis.membershipEnded" && !ausgetreten[0].onClick,
       "7m: no longer a member — „Erneut senden\" is not locked with the membership sentence");
    const ausgetretenOhneBytes = eintraege("not-delivered", true, true);
    ok(Array.isArray(ausgetretenOhneBytes) && ausgetretenOhneBytes[0]?.disabledLabel === "kreis.membershipEnded",
       "7m: no longer a member — the membership sentence does not win over the bytes-gone reason (nothing would leave the device either way)");
  }

  const erneutOk = await import("../src/app/lib/sending-resend.ts").then((m) => m.resendChatSending("t-x", jetzt));
  ok(erneutOk.length === 1 && erneutOk[0] === r, "7e: „Erneut senden\" oeffnet den beendeten Text und nennt den Raum fuer den Nachsende-Lauf");
  const nachher = await lesen.readChatSendingStates(["t-x"], jetzt);
  ok(nachher.states.get("t-x") === "in-delivery", "7f: … und die Blase zeigt wieder die Uhr");
}

// ── 8) 2076: der Nachklang und die Zeile, die jede Sendung faltet ──────────
//
// Jeder Fall BEGINNT im Zustand, den das Ticket zeigt: etwas ist vorgemerkt
// und keine Quittung kam. Erst danach kommt die Quittung, die Frist, die Gnade.
{
  const aufgaben = await import("../src/app/lib/task-invitations.ts");
  const echo = await import("../src/app/lib/withdrawal-echo.ts");
  const bruecke = await import("../src/app/lib/calendar-withdrawn-bridge.ts");
  const rA = raum(ICH, ANNA), rB = raum(ICH, BEN);

  // 8a–c: die Absage eines Termins — vorgemerkt, beendet, erreicht.
  frisch();
  kalender.addCalendarPending(rA, { kind: "invite_cancel", eventId: "t-8", cancel: { _t: "calendar_invite_cancel", eventId: "t-8", origin: "deleted" }, ackId: "ack-8a" });
  kalender.addCalendarPending(rB, { kind: "invite_cancel", eventId: "t-8", cancel: { _t: "calendar_invite_cancel", eventId: "t-8", origin: "deleted" }, ackId: "ack-8b" });
  let w = lesen.readWithdrawalState("event", "t-8", jetzt);
  ok(w.state === "in-delivery" && w.recipients === 2, `8a: die vorgemerkte Absage steht in Zustellung, fuer zwei (${w.state}, ${w.recipients})`);
  q.setOrderDeadlines(ANNA, jetzt);
  jetzt += 1;
  w = lesen.readWithdrawalState("event", "t-8", jetzt);
  ok(w.state === "not-delivered" && w.endedTargets.join() === ANNA,
     `8b: endet sie fuer Anna, steht X — und „Erneut senden" geht nur an Anna (${w.state}, ${w.endedTargets.join()})`);
  for (const weg of kalender.removeCalendarPendingByAckIds(rB, ["ack-8b"])) {
    const id = kalender.sendingOfCalendarItem(weg.item);
    if (id) buch.noteSendingReached(id, weg.target, weg.receipt);
  }
  q.setOrderDeadlines(ANNA, jetzt + TAG);
  w = lesen.readWithdrawalState("event", "t-8", jetzt);
  ok(w.state === "not-delivered", "8c: Ben quittiert, Anna bleibt beendet — X bleibt, Ben faellt nicht auf Uhr zurueck");

  // 8d–g: der Nachklang selbst.
  frisch();
  const schnappschuss = { object: "event", id: "t-9", title: "Elternabend", at: jetzt, date: "2026-10-01", startTime: "19:00", duration: "1h",
    cancel: { eventId: "t-9", origin: "deleted", deletedAt: "2026-09-24T10:00:00.000Z" } };
  echo.noteWithdrawalEcho(schnappschuss);
  let gezeigt = echo.readShownEchoes(jetzt);
  ok(gezeigt.echoes.length === 0 && echo.loadWithdrawalEchoes().length === 1,
     "8d: noch nicht vorgemerkt — kein Zeichen, aber auch nicht weg (die Gnade nach dem Tippen)");
  kalender.addCalendarPending(rA, { kind: "invite_cancel", eventId: "t-9", cancel: { _t: "calendar_invite_cancel", eventId: "t-9" }, ackId: "ack-9" });
  gezeigt = echo.readShownEchoes(jetzt);
  ok(gezeigt.echoes.length === 1 && gezeigt.echoes[0].state === "in-delivery", "8e: vorgemerkt — der Nachklang steht mit Uhr");
  const eintrag = bruecke.withdrawnCalendarEntries(gezeigt.echoes);
  ok(eintrag.length === 1 && eintrag[0].withdrawal === "in-delivery" && eintrag[0].date === "2026-10-01"
     && bruecke.parseWithdrawnEventId(eintrag[0].id) === "t-9",
     "8f: im Kalender an seinem Tag, mit Zustand, und das Antippen findet ihn wieder");
  for (const weg of kalender.removeCalendarPendingByAckIds(rA, ["ack-9"])) {
    const id = kalender.sendingOfCalendarItem(weg.item);
    if (id) buch.noteSendingReached(id, weg.target, weg.receipt);
  }
  gezeigt = echo.readShownEchoes(jetzt);
  ok(gezeigt.echoes.length === 0 && echo.loadWithdrawalEchoes().length === 0, "8g: zugestellt — er geht, ohne „zugestellt\" zu melden, auch aus dem Speicher");

  // 8h: weiss das Geraet nichts mehr (kein Auftrag, keine Quittung), geht er nach der Gnade.
  frisch();
  echo.noteWithdrawalEcho({ ...schnappschuss, id: "t-10", at: jetzt });
  jetzt += echo.ECHO_GRACE_MS + 1;
  gezeigt = echo.readShownEchoes(jetzt);
  ok(gezeigt.echoes.length === 0 && echo.loadWithdrawalEchoes().length === 0,
     "8h: ohne jedes Wissen nach der Gnade — weg; ein durchgestrichener Termin ohne Zeichen sagte nichts Wahres");

  // 8i–j: die Aufgabe und die Liste — ihr Park-Griff schreibt ins Buch, ihre Quittung gibt zurueck, was ging.
  frisch();
  aufgaben.addTaskPending(rA, { kind: "task_invite_revoke", taskId: "a-1", ackId: "ack-a1", msg: { _t: "task_invite_revoke", taskId: "a-1" } });
  aufgaben.addTaskPending(rA, { kind: "task_list_invite_revoke", listId: "l-1", ackId: "ack-l1", msg: { _t: "task_list_invite_revoke", listId: "l-1" } });
  ok(lesen.readWithdrawalState("task", "a-1", jetzt).state === "in-delivery" && lesen.readWithdrawalState("task-list", "l-1", jetzt).state === "in-delivery",
     "8i: Rueckzug von Aufgabe und Liste stehen vorgemerkt in Zustellung");
  const wegA = aufgaben.removeTaskPendingByAckIds(rA, ["ack-a1", "ack-fremd"]);
  ok(wegA.length === 1 && wegA[0].receipt === "ack-a1" && aufgaben.sendingOfTaskItem(wegA[0].item) === buch.withdrawalSending("task", "a-1"),
     "8j: die Quittung gibt genau den Aufgaben-Rueckzug zurueck, den sie raeumte — und sein Buch-Eintrag ist der des Rueckzugs");
  for (const weg of wegA) buch.noteSendingReached(aufgaben.sendingOfTaskItem(weg.item), weg.target, weg.receipt);
  ok(lesen.readWithdrawalState("task", "a-1", jetzt).state === "delivered" && lesen.readWithdrawalState("task-list", "l-1", jetzt).state === "in-delivery",
     "8k: … die Aufgabe ist zugestellt, die Liste nicht — jede fuer sich");

  // 8l–o: die Zeile ueber den Eingeladenen — „Einladung" oder „Änderung".
  frisch();
  const termin = { id: "t-11", invitees: [{ deviceId: ANNA }] };
  kalender.addCalendarPending(rA, { kind: "invite", eventId: "t-11", invite: { _t: "calendar_invite", eventId: "t-11" }, ackId: "ack-11a" });
  let zeile = lesen.readInvitationState(termin, ICH, jetzt);
  ok(zeile.state === "in-delivery" && zeile.word === "invitation", `8l: die erste Einladung unterwegs — „Einladung" (${zeile.word})`);
  // Eine Aenderung, bevor die erste ankam: sie ersetzt den Auftrag, die Zeile spricht weiter von der Einladung.
  kalender.addCalendarPending(rA, { kind: "invite", eventId: "t-11", invite: { _t: "calendar_invite", eventId: "t-11" }, ackId: "ack-11b" });
  zeile = lesen.readInvitationState(termin, ICH, jetzt);
  ok(zeile.state === "in-delivery" && zeile.word === "invitation", `8m: geaendert, bevor die erste ankam — noch „Einladung" (${zeile.word})`);
  for (const weg of kalender.removeCalendarPendingByAckIds(rA, ["ack-11b"])) {
    buch.noteSendingReached(kalender.sendingOfCalendarItem(weg.item), weg.target, weg.receipt);
    const erste = weg.item.kind === "invite" ? kalender.firstInvitationReachedBy(weg.item.eventId, weg.target) : null;
    if (erste) buch.noteSendingReached(erste.sending, weg.target, erste.receipt);
  }
  zeile = lesen.readInvitationState(termin, ICH, jetzt);
  ok(zeile.state === "delivered" && zeile.word === "change", `8n: die neue Fassung kam an — damit auch die erste; es war eine „Änderung" (${zeile.word})`);
  kalender.addCalendarPending(rA, { kind: "invite", eventId: "t-11", invite: { _t: "calendar_invite", eventId: "t-11" }, ackId: "ack-11c" });
  kalender.addCalendarPending(rB, { kind: "invite_cancel", eventId: "t-11", cancel: { _t: "calendar_invite_cancel", eventId: "t-11", origin: "removed" }, ackId: "ack-11x" });
  q.setOrderDeadlines(BEN, jetzt);
  jetzt += 1;
  zeile = lesen.readInvitationState(termin, ICH, jetzt);
  ok(zeile.state === "not-delivered" && zeile.word === "change" && zeile.endedRemoved.join() === BEN && zeile.endedInvitees.length === 0,
     `8o: die Ausladung Bens endete — die Zeile faltet sie mit: X, „Änderung", und erneut gesendet wird nur die Ausladung an Ben (${zeile.state}, ${zeile.endedRemoved.join()})`);
  // Bestand: ein Termin ohne Erst-Eintrag behaelt sein Wort.
  frisch();
  buch.noteSendingParked("invite:t-alt", ANNA, "ack-alt");
  q.enqueueOrder("calendar", "calendar", ANNA, "ack-alt", { kind: "invite", eventId: "t-alt" });
  zeile = lesen.readInvitationState({ id: "t-alt", invitees: [{ deviceId: ANNA }] }, ICH, jetzt);
  ok(zeile.state === "in-delivery" && zeile.word === "invitation", `8p: ein Termin von vor dem Erst-Eintrag behaelt „Einladung" (**S15**) (${zeile.word})`);

  // 8q: wo eine freie Aufgabe steht, steht auch ihr Rueckzug.
  const heute = "2026-09-24";
  const steht = (e, d) => echo.withdrawnFreeTaskStandsOn(e, d, heute);
  ok(steht({ recurring: false }, heute) && !steht({ recurring: false }, "2026-09-25")
     && steht({ dueDate: "2026-09-20", recurring: false }, heute) && steht({ dueDate: "2026-09-30", recurring: false }, "2026-09-30")
     && !steht({ dueDate: "2026-09-30", recurring: false }, heute) && steht({ recurring: true }, heute) && !steht({ recurring: true }, "2026-09-30")
     && !steht({ listId: "l", recurring: false }, heute),
     "8q: der Rueckzug einer freien Aufgabe steht an den Tagen, an denen sie offen stuende — und nie, wenn sie in einer Liste war");

  // 8w (2076s): ist ihre Liste weg, steht der Rueckzug einer Listen-Aufgabe bei
  // den freien Aufgaben — dort, wohin das Loeschen einer Liste ihre Aufgaben legt.
  const lebend = new Set(["l-lebt"]);
  ok(steht({ listId: "l-weg", recurring: false }, heute) === false
     && echo.withdrawnFreeTaskStandsOn({ listId: "l-weg", recurring: false }, heute, heute, lebend)
     && !echo.withdrawnFreeTaskStandsOn({ listId: "l-lebt", recurring: false }, heute, heute, lebend)
     && !echo.withdrawnFreeTaskStandsOn({ listId: "l-weg", dueDate: "2026-09-30", recurring: false }, heute, heute, lebend),
     "8w: Liste weg → bei den freien Aufgaben (nach deren Tages-Regel); Liste lebt → in ihr; ohne Liste der Lebenden → wie bisher in der Liste");

  // 8r–u (2076r): der Start-Kehrer loescht nicht, was noch steht. Der Lauf
  // beginnt im gemessenen Fehlerzustand: die Datensaetze liegen, dann kehrt er.
  const kehrer = await import("../src/app/lib/sending-sweep.ts");
  const termine = await import("../src/app/lib/calendar-events-store.ts");
  const aufgabenSpeicher = await import("../src/app/lib/tasks.ts");
  frisch();
  localStorage.setItem(termine.CALENDAR_EVENTS_KEY, JSON.stringify([{ id: "t-steht", title: "T", date: "2026-10-01", startTime: "10:00", duration: "1h", reminder: "none", color: "blue" }]));
  localStorage.setItem(aufgabenSpeicher.TASKS_KEY, JSON.stringify([{ id: "a-steht", title: "A", status: "open" }]));
  buch.noteSendingParked("invite:t-steht", ANNA, "x1");
  buch.noteSendingParked("invite-first:t-steht", ANNA, "x0");
  buch.noteSendingParked(buch.withdrawalSending("event", "t-steht"), BEN, "x2");
  buch.noteSendingParked(buch.withdrawalSending("task", "a-steht"), BEN, "x3");
  // Ein geloeschter Termin mit Nachklang, und einer, dessen Absage nur noch als Auftrag wartet.
  echo.noteWithdrawalEcho({ ...schnappschuss, id: "t-nach", at: jetzt });
  buch.noteSendingParked(buch.withdrawalSending("event", "t-nach"), ANNA, "x4");
  kalender.addCalendarPending(rA, { kind: "invite_cancel", eventId: "t-auftrag", cancel: { _t: "calendar_invite_cancel", eventId: "t-auftrag" }, ackId: "x5" });
  aufgaben.addTaskPending(rA, { kind: "task_list_invite_revoke", listId: "l-auftrag", ackId: "x6", msg: { _t: "task_list_invite_revoke", listId: "l-auftrag" } });
  // Gegenprobe: nichts steht mehr dazu — Termin weg, kein Nachklang, kein Auftrag.
  buch.noteSendingParked("invite-first:t-weg", ANNA, "x7");
  buch.noteSendingParked(buch.withdrawalSending("task", "a-weg"), ANNA, "x8");
  const gekehrt = kehrer.sweepSendingLedgerAtStart();
  const da = (id) => buch.readSending(id) !== null;
  ok(da("invite-first:t-steht") && da(buch.withdrawalSending("event", "t-steht")),
     "8r: Erst-Einladung und Ausladungen eines stehenden Termins ueberleben den Kehrer — das Wort der Zeile bleibt");
  ok(da(buch.withdrawalSending("event", "t-nach")) && da(buch.withdrawalSending("event", "t-auftrag")) && da(buch.withdrawalSending("task-list", "l-auftrag")),
     "8s: ein Rueckzug ueberlebt, solange sein Nachklang oder sein Auftrag steht — „Erneut senden“ behaelt seine Ziele");
  ok(da(buch.withdrawalSending("task", "a-steht")), "8t: der Rueckzug-Datensatz einer stehenden Aufgabe bleibt (Ausladung aus ihr)");
  ok(!da("invite-first:t-weg") && !da(buch.withdrawalSending("task", "a-weg")) && gekehrt.removed === 2,
     `8u: Gegenprobe — was zu nichts mehr gehoert, kehrt er weiter weg (${gekehrt.removed} weg)`);
  const lesenNach = lesen.readWithdrawalState("event", "t-auftrag", jetzt);
  ok(lesenNach.recipients === 1, "8v: nach dem Kehren kennt der Rueckzug seine Ziele noch");
}

// ── 9) 2076aq: die Welle sieht jeden wartenden Auftrag, nicht nur Text ─────
//
// Gemessen am Tester (2076aq): ein Raum, in dem nur eine Termin-Absage wartete,
// kam nie in die Liste der Welle — also auch nie an den Weckruf beim
// Nachsenden. Der Lauf beginnt genau dort: Räume, in denen NUR Termin- oder
// Aufgaben-Aufträge liegen.
{
  const aufgaben9 = await import("../src/app/lib/task-invitations.ts");
  frisch();
  rows.clear();
  const rA = raum(ICH, ANNA), rB = raum(ICH, BEN), rC = raum(ICH, CARL);
  kalender.addCalendarPending(rA, { kind: "invite_cancel", eventId: "t-9a", cancel: { _t: "calendar_invite_cancel", eventId: "t-9a", origin: "deleted" }, ackId: "ack-9a" });
  aufgaben9.addTaskPending(rB, { kind: "task_invite_revoke", taskId: "a-9b", ackId: "ack-9b", msg: { _t: "task_invite_revoke", taskId: "a-9b" } });
  const liste = await chats.getRoomsWithPending();
  ok(liste.includes(rA), "9a: ein Raum mit nur einer Termin-Absage steht in der Liste der Welle");
  ok(liste.includes(rB), "9b: ein Raum mit nur einem Aufgaben-Rückzug auch");
  ok(!liste.includes(rC), "9c: Gegenprobe — ein Raum ohne Wartendes nicht");
  chats.savePendingMessage(rC, "m-9c", "Text");
  ok((await chats.getRoomsWithPending()).includes(rC), "9d: und Text wie bisher");
}

// ── 10) 2755: die Zeile ueber dem Mitglieder-Auswaehler faltet jede Sendung ─
//
// Jeder Fall beginnt wie das Ticket: vorgemerkt, keine Quittung. The receipt
// runs through the handler's own function (`taskReceiptsReached`, 2786e) — only
// the write of „reached" stays here, because the ledger lets the two receipt
// handlers alone write it (2a).
{
  const aufgaben = await import("../src/app/lib/task-invitations.ts");
  const nachsenden = await import("../src/app/lib/sending-resend.ts");
  const rA = raum(ICH, ANNA), rB = raum(ICH, BEN);
  const quittiere = (r, ids) => {
    for (const hit of aufgaben.taskReceiptsReached(r, ids)) buch.noteSendingReached(hit.sending, hit.target, hit.receipt);
  };
  const handlerQuelle = ohneKommentare(quelle("src/app/hooks/use-p2p-handlers.ts"));
  ok(/for \(const hit of taskReceiptsReached\(roomId, ackIds\)\) noteSendingReached\(hit\.sending, hit\.target, hit\.receipt\)/.test(handlerQuelle),
     "10-: the packet-receipt handler notes exactly what `taskReceiptsReached` returns — the wiring this section drives");
  const einladung = (r, ack) => aufgaben.addTaskPending(r, { kind: "task_invite", taskId: "a-20", ackId: ack, msg: { _t: "task_invite", taskId: "a-20" } });
  const mitglieder = [ICH, ANNA, BEN];

  frisch();
  einladung(rA, "ack-20a");
  einladung(rB, "ack-20b");
  let z = lesen.readTaskSendingState("task", "a-20", mitglieder, ICH, jetzt);
  ok(z.state === "in-delivery" && z.word === "invitation" && !z.hasEnded, `10a: die Einladung unterwegs — Uhr, „Einladung" (${z.state}, ${z.word})`);
  quittiere(rA, ["ack-20a"]);
  quittiere(rB, ["ack-20b"]);
  z = lesen.readTaskSendingState("task", "a-20", mitglieder, ICH, jetzt);
  ok(z.state === "delivered" && z.word === "invitation", `10b: beide quittiert, nichts geaendert — „Einladung zugestellt" (${z.state}, ${z.word})`);

  // Ein Status, den die Aufgabe weiterschickt: die Zeile faellt auf die Uhr, das Wort wird „Änderung".
  aufgaben.addTaskPending(rA, { kind: "task_status_update", taskId: "a-20", ackId: "ack-20s", msg: { _t: "task_status_update", taskId: "a-20" } });
  z = lesen.readTaskSendingState("task", "a-20", mitglieder, ICH, jetzt);
  ok(z.state === "in-delivery" && z.word === "change", `10c: „erledigt" unterwegs — die Zeile faltet ihn: Uhr, „Änderung" (${z.state}, ${z.word})`);
  q.setOrderDeadlines(ANNA, jetzt);
  jetzt += 1;
  z = lesen.readTaskSendingState("task", "a-20", mitglieder, ICH, jetzt);
  ok(z.state === "not-delivered" && z.word === "change" && z.hasEnded, `10d: der Status endete ohne Quittung — X, und „Erneut senden" hat etwas zu senden (${z.state})`);
  const raeume = nachsenden.resendTaskSendings("task", "a-20", mitglieder, jetzt);
  z = lesen.readTaskSendingState("task", "a-20", mitglieder, ICH, jetzt);
  ok(raeume.join() === rA && z.state === "in-delivery", `10e: „Erneut senden" oeffnet genau den beendeten Auftrag (an Anna) — wieder Uhr (${raeume.join()}, ${z.state})`);
  quittiere(rA, ["ack-20s"]);
  z = lesen.readTaskSendingState("task", "a-20", mitglieder, ICH, jetzt);
  ok(z.state === "delivered" && z.word === "change", `10f: quittiert — „Änderung zugestellt" (${z.state}, ${z.word})`);

  // Ein entferntes Mitglied: sein Rueckzug gehoert zur Zeile der lebenden Aufgabe.
  aufgaben.addTaskPending(rB, { kind: "task_invite_revoke", taskId: "a-20", ackId: "ack-20r", msg: { _t: "task_invite_revoke", taskId: "a-20" } });
  q.setOrderDeadlines(BEN, jetzt);
  jetzt += 1;
  z = lesen.readTaskSendingState("task", "a-20", [ICH, ANNA], ICH, jetzt);
  ok(z.state === "not-delivered" && z.hasEnded, `10g: die Ausladung Bens endete — die Zeile faltet sie mit: X (${z.state})`);

  // 2786e: „Erneut senden" reopens only what still fits the member list NOW.
  // Ben was taken back in: his ended un-invitation must not go out again.
  const zurueck = nachsenden.resendTaskSendings("task", "a-20", mitglieder, jetzt);
  ok(!zurueck.includes(rB), `10g3: Ben is a member again — his stale un-invitation is not reopened (${zurueck.join()})`);
  ok(nachsenden.resendTaskSendings("task", "a-20", [ICH, ANNA], jetzt).includes(rB),
     "10g4: counter-check — while Ben is out, his un-invitation is reopened");
  // A state that ended towards Anna, who has been taken out since: not reopened.
  aufgaben.addTaskPending(rA, { kind: "task_status_update", taskId: "a-20", ackId: "ack-20t", msg: { _t: "task_status_update", taskId: "a-20" } });
  q.setOrderDeadlines(ANNA, jetzt);
  jetzt += 1;
  ok(nachsenden.resendTaskSendings("task", "a-20", [ICH, BEN], jetzt).length === 0,
     "10g5: Anna was taken out — the state that ended towards her is not sent to her again");
  z = lesen.readTaskSendingState("task", "a-20", [ICH, BEN], ICH, jetzt);
  ok(!z.hasEnded, `10g6: … and the line offers no „Erneut senden" that would do nothing (${z.state}, ${z.hasEnded})`);
  ok(nachsenden.resendTaskSendings("task", "a-20", [ICH, ANNA], jetzt).includes(rA),
     "10g7: counter-check — with Anna a member, it is reopened");

  // Eine Aenderung, bevor die erste Einladung ankam, bleibt „Einladung".
  frisch();
  einladung(rA, "ack-21a");
  einladung(rA, "ack-21b");
  z = lesen.readTaskSendingState("task", "a-20", [ANNA], ICH, jetzt);
  ok(z.state === "in-delivery" && z.word === "invitation", `10h: geaendert, bevor die erste ankam — noch „Einladung" (${z.word})`);
  quittiere(rA, ["ack-21b"]);
  z = lesen.readTaskSendingState("task", "a-20", [ANNA], ICH, jetzt);
  ok(z.state === "delivered" && z.word === "change", `10i: die neue Fassung kam an — damit auch die erste; es war eine „Änderung" (${z.word})`);

  // Die Liste: ihre Eintraege sind je eine Sendung — die zweite macht die erste nicht stumm.
  frisch();
  aufgaben.addTaskPending(rA, { kind: "task_list_invite", listId: "l-20", ackId: "ack-l20", msg: { _t: "task_list_invite", listId: "l-20" } });
  quittiere(rA, ["ack-l20"]);
  aufgaben.addTaskPending(rA, { kind: "task_list_item_status", listId: "l-20", taskId: "e-1", ackId: "ack-e1", msg: { _t: "task_list_item_status", listId: "l-20", taskId: "e-1" } });
  aufgaben.addTaskPending(rA, { kind: "task_list_item_status", listId: "l-20", taskId: "e-2", ackId: "ack-e2", msg: { _t: "task_list_item_status", listId: "l-20", taskId: "e-2" } });
  q.setOrderDeadlines(ANNA, jetzt, "ack-e1");
  jetzt += 1;
  quittiere(rA, ["ack-e2"]);
  z = lesen.readTaskSendingState("task-list", "l-20", [ANNA], ICH, jetzt);
  ok(z.state === "not-delivered" && z.word === "change", `10j: Eintrag 2 kam an, Eintrag 1 endete — die Liste zeigt X, „Änderung" (${z.state}, ${z.word})`);
  ok(lesen.readTaskSendingState("task", "l-20", [ANNA], ICH, jetzt).state === null,
     "10k: Gegenprobe — eine Aufgabe gleicher Kennung liest die Liste nicht mit");

  // Bestand: eine Aufgabe ohne Erst-Eintrag behaelt ihr Wort; vor jedem Senden steht keine Zeile.
  frisch();
  buch.noteSendingParked(buch.taskInvitationSending("task", "a-alt"), ANNA, "ack-alt");
  q.enqueueOrder("task", "task", ANNA, "ack-alt", { kind: "task_invite", taskId: "a-alt" });
  z = lesen.readTaskSendingState("task", "a-alt", [ANNA], ICH, jetzt);
  ok(z.state === "in-delivery" && z.word === "invitation", `10l: eine Aufgabe von vor dem Erst-Eintrag behaelt „Einladung" (**S15**) (${z.word})`);
  ok(lesen.readTaskSendingState("task", "a-nie", [ANNA], ICH, jetzt).state === null, "10m: nichts gesendet — keine Zeile");

  // Der Kehrer behaelt, was die Zeile einer stehenden Aufgabe und Liste liest.
  const kehrer = await import("../src/app/lib/sending-sweep.ts");
  const speicher = await import("../src/app/lib/tasks.ts");
  frisch();
  localStorage.setItem(speicher.TASKS_KEY, JSON.stringify([{ id: "a-steht", title: "A", status: "open" }]));
  localStorage.setItem(speicher.TASK_LISTS_KEY, JSON.stringify([{ id: "l-steht", title: "L", items: [] }]));
  for (const id of [buch.taskInvitationSending("task", "a-steht"), buch.firstTaskInvitationSending("task", "a-steht"), buch.taskStatusSending("a-steht"),
    buch.taskInvitationSending("task-list", "l-steht"), buch.listItemStatusSending("l-steht", "e-1"),
    buch.taskStatusSending("a-weg"), buch.listItemStatusSending("l-weg", "e-1")]) buch.noteSendingParked(id, ANNA, "x");
  const gekehrt = kehrer.sweepSendingLedgerAtStart();
  const da = (id) => buch.readSending(id) !== null;
  ok(da(buch.taskInvitationSending("task", "a-steht")) && da(buch.firstTaskInvitationSending("task", "a-steht")) && da(buch.taskStatusSending("a-steht"))
     && da(buch.taskInvitationSending("task-list", "l-steht")) && da(buch.listItemStatusSending("l-steht", "e-1")),
     "10n: die Sendungen einer stehenden Aufgabe und Liste ueberleben den Kehrer");
  ok(!da(buch.taskStatusSending("a-weg")) && !da(buch.listItemStatusSending("l-weg", "e-1")) && gekehrt.removed === 2,
     `10o: Gegenprobe — die einer verschwundenen kehrt er weg (${gekehrt.removed} weg)`);
}

// ── 11) 2754: Sendungen ohne Blase — Kreis, Bereiche, Momente, Menschen ─────
//
// Die Quittung laeuft ueber denselben Weg wie im Handler: erst die Kreis-
// Sendungen lesen, die sie beantwortet, dann die Warteschlangen raeumen.
{
  const kreis = await import("../src/app/lib/circle-receipt-queues.ts");
  const pinnwand = await import("../src/app/lib/pinboard.ts");
  const umfrage = await import("../src/app/lib/poll.ts");
  const momente = await import("../src/app/lib/moments.ts");
  const nachsenden = await import("../src/app/lib/sending-resend.ts");
  const aufgaben = await import("../src/app/lib/task-invitations.ts");
  const G = "grp-2754", H = "grp-andere";
  const rA = raum(ICH, ANNA), rB = raum(ICH, BEN);
  const quittiere = (r, ids) => {
    for (const weg of kreis.circleSendingsAnsweredBy(r, ids)) buch.noteSendingReached(weg.sending, weg.target, weg.receipt);
    kreis.removeCirclePendingByAckIds(r, ids);
  };
  const eintrag = { id: "p-1", groupId: G, authorDeviceId: ICH, authorName: "Ich", text: "Tor 4711", order: 1, createdAt: "x", updatedAt: "x" };

  frisch();
  pinnwand.addPinboardPending(rA, eintrag, "ob-a");
  pinnwand.addPinboardPending(rB, eintrag, "ob-b");
  let o = lesen.readCircleObjectState("pinboard", "p-1", jetzt);
  let g = lesen.readCircleGroupStates(jetzt);
  ok(o.state === "in-delivery" && g.states.get(G) === "in-delivery", `11a: der Eintrag ist unterwegs — Uhr am Ding und in der Zeile ueber der Liste (${o.state}, ${g.states.get(G)})`);
  quittiere(rA, ["ob-a"]);
  quittiere(rB, ["ob-b"]);
  o = lesen.readCircleObjectState("pinboard", "p-1", jetzt);
  g = lesen.readCircleGroupStates(jetzt);
  ok(o.state === "delivered" && !g.states.has(G), `11b: beide quittiert — Haken am Ding, die Zeile ueber der Liste geht (${o.state}, ${g.states.get(G)})`);
  ok(lesen.readCircleObjectState("pinboard", "p-nie", jetzt).state === null, "11c: nichts gesendet — keine Zeile am Ding");

  // Ein Eintrag ohne Quittungs-Kennung (das Mitglied quittiert nicht): er haelt
  // den Haken zurueck, statt ihn falsch durchzulassen.
  frisch();
  pinnwand.addPinboardPending(rA, eintrag, "ob-a");
  pinnwand.addPinboardPending(rB, eintrag, null);
  quittiere(rA, ["ob-a"]);
  pinnwand.removePinboardPending(rB, "p-1", "x");
  ok(lesen.readCircleObjectState("pinboard", "p-1", jetzt).state === null, "11c2: Ben quittiert nicht — kein Haken, nur die Zeit (nichts)");

  // Die Frist endet: X am Ding und in der Zeile; „Erneut senden" oeffnet genau das Beendete.
  frisch();
  const frage = { id: "u-1", groupId: G, question: "Grill?", options: [], multi: false, votes: [], createdBy: ICH, createdAt: "x", updatedAt: "x" };
  umfrage.addPollPending(rA, frage, "ob-u");
  umfrage.addPollPending(rB, frage, "ob-u2");
  pinnwand.addPinboardPending(rB, eintrag, "ob-p");
  kreis.pollReceipts.endTrying(rA, "ob-u", jetzt);
  const fristBen = umfrage.loadPollPending(rB)[0]?._receipt?.triesUntil;
  jetzt += 1;
  o = lesen.readCircleObjectState("poll", "u-1", jetzt);
  g = lesen.readCircleGroupStates(jetzt);
  ok(o.state === "not-delivered" && o.hasEnded && g.states.get(G) === "not-delivered", `11d: die Abstimmung endete — X am Ding und X geht in der Zeile vor die Uhr (${o.state}, ${g.states.get(G)})`);
  const raeume = nachsenden.resendCircleObject("poll", "u-1", jetzt);
  o = lesen.readCircleObjectState("poll", "u-1", jetzt);
  ok(raeume.join() === rA && o.state === "in-delivery", `11e: „Erneut senden" am Ding oeffnet genau seinen Eintrag — wieder Uhr (${raeume.join()}, ${o.state})`);
  ok(raeume.length === 1 && umfrage.loadPollPending(rB)[0]?._receipt?.triesUntil === fristBen,
     "11e2: … und laesst den Eintrag an Ben, der noch versucht wird, in Ruhe (seine Frist bleibt)");

  // Die Zeile faltet je Sendung: ein Rueckzug, der an Anna endete, ist X, auch
  // wenn fuer Anna noch eine ANDERE Sendung laeuft.
  frisch();
  momente.addMomentPending(rA, { kind: "revoke", momentId: "m-9", msg: { _t: "moment_revoke", momentId: "m-9" }, groupId: G }, "ob-r");
  pinnwand.addPinboardPending(rA, eintrag, "ob-p");
  kreis.momentReceipts.endTrying(rA, "ob-r", jetzt);
  jetzt += 1;
  g = lesen.readCircleGroupStates(jetzt);
  ok(g.states.get(G) === "not-delivered", `11f: der Rueckzug endete, der Eintrag laeuft noch — die Zeile zeigt X (${g.states.get(G)})`);
  ok(!g.states.has(H), "11f2: Gegenprobe — eine andere Gruppe bleibt ohne Zeile");
  const gruppe = nachsenden.resendCircleGroup(G, jetzt);
  g = lesen.readCircleGroupStates(jetzt);
  ok(gruppe.join() === rA && g.states.get(G) === "in-delivery", `11g: „Erneut senden" in der Zeile oeffnet den Rueckzug — wieder Uhr (${gruppe.join()}, ${g.states.get(G)})`);

  // 4219 (0.1.68 „Nicht mehr senden"): das Beendete wird aufgegeben, das noch
  // Versuchte bleibt, und der Beleg des aufgegebenen Dings geht mit.
  frisch();
  umfrage.addPollPending(rA, frage, "ob-u");
  pinnwand.addPinboardPending(rB, eintrag, "ob-p");
  kreis.pollReceipts.endTrying(rA, "ob-u", jetzt);
  jetzt += 1;
  ok(lesen.readCircleGroupStates(jetzt).states.get(G) === "not-delivered", "11g2: die Abstimmung an Anna endete — X in der Zeile");
  const aufgegeben = nachsenden.giveUpCircleGroup(G, jetzt);
  g = lesen.readCircleGroupStates(jetzt);
  ok(aufgegeben === 1 && umfrage.loadPollPending(rA).length === 0 && pinnwand.loadPinboardPending(rB).length === 1,
     `11g3: „Nicht mehr senden" nimmt nur den beendeten Eintrag — der an Ben, der noch versucht wird, bleibt (${aufgegeben})`);
  ok(g.states.get(G) === "in-delivery", `11g4: … die Zeile hat kein X mehr (${g.states.get(G)})`);
  ok(lesen.readCircleObjectState("poll", "u-1", jetzt).state === null, "11g5: … und am Ding steht für die aufgegebene Sendung nichts mehr");
  ok(nachsenden.giveUpCircleGroup(H, jetzt) === 0 && pinnwand.loadPinboardPending(rB).length === 1, "11g6: Gegenprobe — eine andere Gruppe gibt nichts auf");

  // 4393 (Aras: „Nicht mehr senden" gedrückt, die Zeile steht wieder da): ein
  // Moment, den das Schwestergeraet noch fuehrt. Seit 4348c liegt er im
  // reisenden Topf — aufgegeben auf EINEM Geraet ist er auf allen weg, und eine
  // spaetere Abschrift der Schwester (neuerer Stempel, ihr eigener Versuch)
  // holt ihn nicht zurueck: die Loesch-Notiz ist endgueltig.
  frisch();
  const momentPost = { kind: "post", momentId: "m-4393", moment: { id: "m-4393", groupId: G, authorDeviceId: ICH, createdAt: "2026-11-05T12:00:00.000Z", updatedAt: "2026-11-05T12:00:00.000Z", recipients: [{ deviceId: ICH, name: "Ich" }, { deviceId: ANNA, name: "Anna" }] } };
  momente.addMomentPending(rA, momentPost, "ob-m4393");
  kreis.momentReceipts.endTrying(rA, "ob-m4393", jetzt);
  jetzt += 1;
  const momentAuftrag = q.loadOrdersOfFamily("circle").find((o) => o.order?.item?.momentId === "m-4393");
  ok(!!momentAuftrag && lesen.readCircleGroupStates(jetzt).states.get(G) === "not-delivered",
     "11g7: der Moment an Anna endete — er liegt als Auftrag im Topf, X in der Zeile");
  ok(nachsenden.giveUpCircleGroup(G, jetzt) === 1 && !lesen.readCircleGroupStates(jetzt).states.has(G),
     "11g8: „Nicht mehr senden“ nimmt ihn — die Zeile ist leer");
  q.deliveryOrderPot.applyUpsert({
    ...momentAuftrag, updatedAt: new Date(jetzt + 5_000).toISOString(), attemptsBy: { [ANNA_TABLET]: 1 },
  }, { live: true });
  ok(!q.loadOrdersOfFamily("circle").some((o) => o.order?.item?.momentId === "m-4393") && !lesen.readCircleGroupStates(jetzt).states.has(G),
     "11g9: eine spaetere Abschrift des Schwestergeraets holt den aufgegebenen Moment NICHT zurueck — die Zeile bleibt leer");

  // Die Aufgaben-Einladung stellt sich in die Menschen-Zeile.
  frisch();
  localStorage.setItem("aregoland_chats", JSON.stringify([{ id: ANNA, name: "Anna", avatarUrl: "", isGroup: false, lastMessage: "", time: "", sortKey: jetzt - TAG, unreadCount: 0, roomId: rA }]));
  aufgaben.addTaskPending(rA, { kind: "task_invite", taskId: "a-54", ackId: "ack-54", msg: { _t: "task_invite", taskId: "a-54" } });
  q.setOrderDeadlines(ANNA, jetzt);
  jetzt += 1;
  let menschen = await lesen.readUndeliveredChats(jetzt);
  ok(menschen.chatIds.has(ANNA), "11h: die Einladung an Anna endete — „Nicht zugestellt\" in ihrer Zeile");
  localStorage.setItem(`aregoland_msg_${rA}`, JSON.stringify([{ id: "m-anna", text: "hi", sender: "them", timestamp: "10:00" }]));
  // `queuedAt` steht auf der echten Uhr (`new Date()`), nicht auf der des Laufs.
  const eingereiht = Date.parse(q.loadOrdersOf(ANNA, "task")[0]?.queuedAt ?? "");
  localStorage.setItem("aregoland_chats", JSON.stringify([{ id: ANNA, name: "Anna", avatarUrl: "", isGroup: false, lastMessage: "hi", time: "", sortKey: eingereiht + 1000, unreadCount: 1, roomId: rA }]));
  menschen = await lesen.readUndeliveredChats(jetzt);
  ok(!menschen.chatIds.has(ANNA), "11i: Anna hat seither geschrieben — ihre Nachricht geht in der Zeile vor");

  // Vorgemerkt, waehrend die Leitung stand (das Mitglied war offline): die Tuer
  // wusste nicht, ob es quittiert, und gab keine Kennung. Der Nachsende-Lauf
  // gibt sie, sobald es quittiert — sonst raeumte der Sende-Erfolg den Eintrag
  // und am Ding stuende nie der Haken (0.1.68, Grillfest-Fall).
  const { flushReceiptQueue } = await import("../src/app/lib/circle-receipts.ts");
  frisch();
  pinnwand.addPinboardPending(rA, eintrag, null);
  pinnwand.addPinboardPending(rB, eintrag, null);
  ok(lesen.readCircleObjectState("pinboard", "p-1", jetzt).state === "in-delivery", "11k: offline vorgemerkt — Uhr am Ding");
  const gesendet = [];
  for (const r of [rA, rB]) {
    await flushReceiptQueue({
      roomId: r, ops: kreis.pinboardReceipts, peerAcknowledges: true, items: pinnwand.loadPinboardPending(r),
      send: async (_item, ob) => { gesendet.push([r, ob]); return true; },
      clearOnSendOk: (item) => pinnwand.removePinboardPending(r, item.id, item.updatedAt),
    });
  }
  ok(gesendet.length === 2 && gesendet.every(([, ob]) => typeof ob === "string" && ob)
     && lesen.readCircleObjectState("pinboard", "p-1", jetzt).state === "in-delivery",
     `11l: … beim Nachsenden an quittierende Mitglieder mit Kennung hinaus, der Eintrag bleibt (${JSON.stringify(gesendet)})`);
  for (const [r, ob] of gesendet) quittiere(r, [ob]);
  ok(lesen.readCircleObjectState("pinboard", "p-1", jetzt).state === "delivered", "11m: … und ihre Quittungen setzen den Haken");

  // Der Kehrer behaelt die Sendung eines stehenden Dings und kehrt die eines verschwundenen.
  const kehrer = await import("../src/app/lib/sending-sweep.ts");
  frisch();
  localStorage.setItem("aregoland_chats", JSON.stringify([{ id: G, name: "Grill", avatarUrl: "", isGroup: true, lastMessage: "", time: "", sortKey: 1, unreadCount: 0, roomId: G }]));
  localStorage.setItem(pinnwand.PINBOARD_KEY, JSON.stringify([eintrag]));
  buch.noteSendingParked(buch.circleSending("pinboard", "p-1"), ANNA, "x");
  buch.noteSendingParked(buch.circleSending("pinboard", "p-weg"), ANNA, "x");
  kehrer.sweepSendingLedgerAtStart();
  ok(buch.readSending(buch.circleSending("pinboard", "p-1")) !== null && buch.readSending(buch.circleSending("pinboard", "p-weg")) === null,
     "11j: der Kehrer behaelt die Sendung des stehenden Eintrags und kehrt die des verschwundenen");
}

if (failed > 0) {
  console.error(`\n${failed} Halt(e) rot.`);
  process.exit(1);
}
console.log("\nsending-state: alles gruen.");
