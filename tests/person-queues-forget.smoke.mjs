// Wer einen Menschen entfernt, schickt ihm nichts mehr (Deckblatt 1875).
//
// ANLASS: `internalRemoveContact` raeumte nur den Zustell-Topf (`forgetTarget`,
// 1817p). Alles, was nie in den Topf umgezogen ist, blieb liegen und ging beim
// naechsten Treffen hinaus: die Datei, die Korrektur, die Rueckhol-Frage und das
// Rueckhol-Ja, der Termin-Ruecklauf, ein „fuer beide loeschen", die
// Kontakt-Outbox. Die App hatte „entfernt" gesagt, und es war nicht wahr (P16);
// dazu lagen Daten ueber eine beendete Verbindung (R6).
//
// Was dieser Lauf festhaelt — jede Zeile mit Gegenprobe:
//   1. Das Entfernen raeumt jede dieser Warteschlangen an den Menschen.
//   2. GEGENRICHTUNG: ein anderer Kontakt behaelt alles.
//   3. Die Kreis-Datei an dasselbe Geraet bleibt — ein entfernter Kontakt kann
//      weiter im selben Kreis sein, und der Kreis stellt weiter zu.
//   4. Ein weiteres Geraet desselben Menschen ist keine eigene Kontakt-Zeile —
//      auch was dort wartet, geht (vorher stieg die Funktion davor aus).
//   5. Der Weg ueber den Geraete-Abgleich (Loesch-Notiz eines Schwestergeraets)
//      raeumt genauso.
//   6. GEGENRICHTUNG: wo nichts wartet, entsteht nichts.
//   7. App.tsx reicht das Raeumen im Modul-Rumpf herein, und contacts.ts
//      importiert die Warteschlangen nicht (das schloss einen Lade-Kreis).
//
// Gegenproben vor dem Eintragen (je im Baum belegt, danach zurueckgedreht):
//   Aufruf aus internalRemoveContact entfernt            -> rot (1, 4, 5)
//   Raeumen wieder HINTER den Frueh-Return               -> rot (4)
//   Datei-Raeumen nimmt auch die Kreis-Datei             -> rot (3, 5)
//   Kontakt-Outbox fuer ALLE Ziele geraeumt              -> rot (2)
//   Aufruf in App.tsx entfernt                           -> rot (7)
//
// Laeuft als:  npx tsx tests/person-queues-forget.smoke.mjs

// ── Browser-Ersatz ───────────────────────────────────────────────────────────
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
globalThis.dispatchEvent = () => true;
globalThis.Event = class { constructor(type) { this.type = type; } };
globalThis.CustomEvent = class extends globalThis.Event { constructor(type, init) { super(type); this.detail = init?.detail; } };

// IndexedDB — nur, was die Datei-Warteschlange nutzt: ein Speicher mit
// Schluessel ausserhalb des Werts, get/put/delete/getAllKeys, oncomplete.
const idb = new Map();
globalThis.indexedDB = {
  open: () => {
    const req = {};
    queueMicrotask(() => {
      const tables = new Set(idb.keys());
      const db = {
        objectStoreNames: { contains: (n) => tables.has(n) },
        createObjectStore: (n) => { if (!idb.has(n)) idb.set(n, new Map()); tables.add(n); },
        transaction: (name) => {
          if (!idb.has(name)) idb.set(name, new Map());
          const rows = idb.get(name);
          const tx = {};
          const later = (fn) => { const r = {}; queueMicrotask(() => { r.result = fn(); r.onsuccess?.(); }); return r; };
          tx.objectStore = () => ({
            get: (k) => later(() => (rows.has(k) ? structuredClone(rows.get(k)) : undefined)),
            getAllKeys: () => later(() => [...rows.keys()]),
            put: (v, k) => { rows.set(k, structuredClone(v)); },
            delete: (k) => { rows.delete(k); },
          });
          queueMicrotask(() => queueMicrotask(() => queueMicrotask(() => tx.oncomplete?.())));
          return tx;
        },
      };
      req.result = db;
      req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};

let failed = 0;
const ok = (c, m) => { if (c) console.log(`  ok  ${m}`); else { failed++; console.error(`  FEHLER  ${m}`); } };

const ICH = "a1a1a1a1a1a1a1a1a1a1a1a1";
const ANNA = "b1b1b1b1b1b1b1b1b1b1b1b1";        // Kontakt, wird entfernt
const ANNA_TABLET = "b2b2b2b2b2b2b2b2b2b2b2b2"; // Annas zweites Geraet — keine Kontakt-Zeile
const BEN = "c1c1c1c1c1c1c1c1c1c1c1c1";         // Kontakt, bleibt
const LEER = "d1d1d1d1d1d1d1d1d1d1d1d1";        // Kontakt ohne jede Warteschlange
const GRUPPE = "grp_kreis_1875";

const raum = (a, b) => [a, b].sort().join(":");

store.set("aregoland_identity", JSON.stringify({ deviceId: ICH, keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z" }));

const contacts = await import("../src/app/auth/contacts.ts");
const chats = await import("../src/app/lib/chats.ts");
const edit = await import("../src/app/lib/edit-pending.ts");
const restore = await import("../src/app/lib/history-restore.ts");
const resync = await import("../src/app/lib/calendar-resync.ts");
const outbox = await import("../src/app/lib/contact-outbox.ts");
const q = await import("../src/app/lib/delivery-queue.ts");
const { applySyncState } = await import("../src/app/lib/sync-engine.ts");
const { forgetPersonQueues } = await import("../src/app/lib/person-queues.ts");
q.initDeliveryQueueSync();
contacts.initContactSync();
// Derselbe Aufruf wie im Modul-Rumpf von App.tsx — Abschnitt 7 liest, dass er dort steht.
contacts.wirePersonQueues(forgetPersonQueues);

const kontakt = (deviceId, name) => ({
  deviceId, displayName: name, publicKeyJwk: { kty: "EC", crv: "P-256", x: "x", y: "y" }, addedAt: "2026-02-01T00:00:00.000Z",
});

/** Alles, was an ein Geraet warten kann — ueber die echten Einreih-Wege. */
async function saeen(target) {
  const r = raum(ICH, target);
  await chats.savePendingFile(r, { msgId: `f-${target}`, fileData: "AAAA", fileName: "a.txt", fileMime: "text/plain" });
  await chats.savePendingFile(r, { msgId: `g-${target}`, fileData: "BBBB", fileName: "b.txt", fileMime: "text/plain", groupId: GRUPPE });
  edit.addEditPending(r, `m-${target}`, "neu");
  restore.noteRestoreAsk(r, r);
  // Das „Ja" entsteht nur aus einer eingegangenen Frage; gesaet wird darum der
  // Eintrag selbst, unter dem Schluessel, den `loadRestoreGrant` liest.
  store.set(`aregoland_history_restore_grant_${r}`, JSON.stringify({ requestId: `rq-${target}`, canonicalRoomId: r, grantedAt: Date.now() }));
  resync.noteCalendarResync(r, `cr-${target}`);
  chats.savePendingChatClear(r);
  outbox.addContactOutbox({ kind: "sym-pairing", targetDeviceId: target, queuedAt: Date.now() });
  outbox.addContactOutbox({ kind: "contact-share", targetDeviceId: target, queuedAt: Date.now() });
  chats.savePendingMessage(r, `t-${target}`, "Hallo");
}

/** Was an ein Geraet wartet, je Warteschlange. */
async function stand(target) {
  const r = raum(ICH, target);
  const files = await chats.loadPendingFiles(r);
  return {
    datei: files.filter((f) => !f.groupId).length,
    kreisDatei: files.filter((f) => !!f.groupId).length,
    korrektur: edit.loadEditPending(r).length,
    frage: restore.loadRestoreAsk(r) ? 1 : 0,
    ja: restore.loadRestoreGrant(r) ? 1 : 0,
    terminRuecklauf: resync.loadCalendarResync(r) ? 1 : 0,
    fuerBeideLoeschen: chats.hasPendingChatClear(r) ? 1 : 0,
    kontaktOutbox: outbox.getContactOutboxForTarget(target).length,
    topf: q.loadOrders(target).length,
  };
}
const OHNE_KREIS = ["datei", "korrektur", "frage", "ja", "terminRuecklauf", "fuerBeideLoeschen", "topf"];

contacts.saveContact(kontakt(ANNA, "Anna"));
contacts.saveContact(kontakt(BEN, "Ben"));
contacts.saveContact(kontakt(LEER, "Leer"));
await saeen(ANNA);
await saeen(ANNA_TABLET);
await saeen(BEN);

// ── Vorbedingung: alles liegt wirklich ──────────────────────────────────────
// Ohne das maessen die Nullen unten nichts.
for (const [wer, id] of [["Anna", ANNA], ["Annas Tablet", ANNA_TABLET], ["Ben", BEN]]) {
  const s = await stand(id);
  ok(OHNE_KREIS.every((k) => s[k] >= 1) && s.kreisDatei === 1 && s.kontaktOutbox === 2,
    `Vorbedingung ${wer}: jede Warteschlange traegt etwas (${JSON.stringify(s)})`);
}

// ── 1. Entfernen raeumt jede Warteschlange an den Menschen ───────────────────
contacts.removeContact(ANNA);
await new Promise((r) => setTimeout(r, 20));
{
  const s = await stand(ANNA);
  for (const k of [...OHNE_KREIS, "kontaktOutbox"]) ok(s[k] === 0, `1: Anna entfernt → ${k} ist leer`);
  // ── 3. Die Kreis-Datei bleibt ─────────────────────────────────────────────
  ok(s.kreisDatei === 1, "3: die Kreis-Datei an Anna bleibt — der Kreis endet nicht mit dem Kontakt");
}

// ── 2. GEGENRICHTUNG: Ben behaelt alles ──────────────────────────────────────
{
  const s = await stand(BEN);
  ok(OHNE_KREIS.every((k) => s[k] >= 1) && s.kreisDatei === 1 && s.kontaktOutbox === 2,
    `2: Ben ist unberuehrt (${JSON.stringify(s)})`);
}

// ── 4. Annas Tablet — keine Kontakt-Zeile, trotzdem geraeumt ─────────────────
{
  ok(!contacts.loadContacts().some((c) => c.deviceId === ANNA_TABLET), "4: Vorbedingung — das Tablet ist keine Kontakt-Zeile");
  contacts.removeContact(ANNA_TABLET);
  await new Promise((r) => setTimeout(r, 20));
  const s = await stand(ANNA_TABLET);
  for (const k of [...OHNE_KREIS, "kontaktOutbox"]) ok(s[k] === 0, `4: Annas Tablet entfernt → ${k} ist leer`);
}

// ── 5. Ueber den Geraete-Abgleich: die Loesch-Notiz eines Schwestergeraets ───
{
  await saeen(BEN);
  await applySyncState({
    type: "sync_state", full: false, maxSeq: 0, pots: {},
    removes: { contact: [{ id: BEN, at: Date.now() }] },
    ts: new Date().toISOString(),
  }, "p2p");
  await new Promise((r) => setTimeout(r, 20));
  ok(!contacts.loadContacts().some((c) => c.deviceId === BEN), "5: Vorbedingung — die Loesch-Notiz hat Ben entfernt");
  const s = await stand(BEN);
  for (const k of [...OHNE_KREIS, "kontaktOutbox"]) ok(s[k] === 0, `5: ueber den Abgleich → ${k} ist leer`);
  ok(s.kreisDatei === 1, "5: und die Kreis-Datei bleibt auch hier");
}

// ── 6. GEGENRICHTUNG: wo nichts wartet, entsteht nichts ──────────────────────
{
  const queuePrefixes = [
    "aregoland_edit_pending_", "aregoland_history_restore_ask_", "aregoland_history_restore_grant_",
    "aregoland_calendar_resync_grant_", "aregoland_pend_clear_",
  ];
  const r = raum(ICH, LEER);
  const vorherIdb = [...(idb.get("files")?.keys() ?? [])].sort().join();
  const vorherOutbox = store.get("aregoland_contact_outbox");
  const vorherTopf = store.get("aregoland_delivery_queue");
  contacts.removeContact(LEER);
  await new Promise((res) => setTimeout(res, 20));
  ok(!queuePrefixes.some((p) => store.has(p + r)), "6: kein Warteschlangen-Schluessel fuer den leeren Kontakt entstanden");
  ok(!(idb.get("files")?.has(r)), "6: kein Datei-Eintrag fuer ihn entstanden");
  ok([...(idb.get("files")?.keys() ?? [])].sort().join() === vorherIdb, "6: die Datei-Warteschlange ist unveraendert");
  ok(store.get("aregoland_contact_outbox") === vorherOutbox, "6: die Kontakt-Outbox ist nicht neu geschrieben");
  ok(store.get("aregoland_delivery_queue") === vorherTopf, "6: der Topf ist nicht neu geschrieben");
}

// ── 7. Die App reicht das Raeumen wirklich herein ────────────────────────────
// GELESEN, nicht gefahren: App.tsx laesst sich hier nicht laden. Eng geprueft —
// der Aufruf steht im MODUL-RUMPF (Spalte 0), nicht in einem Effekt: ein Effekt
// liefe erst nach dem ersten Rendern, und ein frueher Abgleich raeumte nichts.
// Und `contacts.ts` importiert die Warteschlangen NICHT — das schloss einen
// Lade-Kreis (gemessen: sieben Module warfen, wenn eines davon zuerst lud).
{
  const { readFileSync } = await import("node:fs");
  const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
  const app = read("src/app/App.tsx");
  ok(/^wirePersonQueues\(forgetPersonQueues\);$/m.test(app), "7: App.tsx reicht forgetPersonQueues im Modul-Rumpf herein");
  ok(/^import \{ forgetPersonQueues \} from "@\/app\/lib\/person-queues";$/m.test(app), "7: … aus person-queues.ts, nicht aus einem Nachbau");
  const kontakte = read("src/app/auth/contacts.ts");
  ok(!/from ["']@\/app\/lib\/(person-queues|chats|history-restore|calendar-resync|contact-outbox|edit-pending)["']/.test(kontakte),
    "7: contacts.ts importiert keine der Warteschlangen (kein Lade-Kreis)");
}

console.log(failed ? `\n${failed} Pruefung(en) rot.` : "\nAlle Pruefungen gruen.");
process.exit(failed ? 1 : 0);
