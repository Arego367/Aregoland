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
// Und die andere Haelfte der Regel (1875e): eine Warteschlange endet mit der
// Beziehung, der sie dient. Ein entfernter Kontakt kann weiter im Kreis sein,
// und der Kreis schickt weiter an ihn — also bleiben Kreis-Text (Topf) und
// Kreis-Datei (Paar-Raum) auf JEDEM Weg liegen (Abschnitte 1-5), dazu:
//   8. der echte Knopf-Weg `purgePersonLocally` (samt `clearChatLocal`);
//   9. „Verlauf loeschen" im 1:1-Chat raeumt das 1:1 und laesst den Kreis;
//  10. was liegen bleibt, liest der Nachsende-Lauf wirklich: der Raum steht in
//      der Wieder-Online-Runde, der Kreis-Eintrag steht in seiner Warteschlange,
//      das Tor laesst den Ersteller zustellen, und der Lauf fragt die
//      Mitgliedschaft, nicht den Kontakt (gelesen — der Hook laeuft nur in der App).
//
// Gegenproben vor dem Eintragen (je im Baum belegt, danach zurueckgedreht):
//   Aufruf aus internalRemoveContact entfernt            -> rot (1, 4, 5)
//   Raeumen wieder HINTER den Frueh-Return               -> rot (4)
//   Datei-Raeumen nimmt auch die Kreis-Datei             -> rot (3, 5)
//   Kontakt-Outbox fuer ALLE Ziele geraeumt              -> rot (2)
//   Aufruf in App.tsx entfernt                           -> rot (7)
//   Kontakt-Entfernen raeumt den Kreis-Text mit (keep weg) -> rot (3, 4, 5, 8, 10)
//   Kreis-Erkennung sagt immer „Kreis" (1:1 bleibt)      -> rot (1, 4, 5, 8, 9, 10)
//   Kreis-Erkennung sagt nie „Kreis"                     -> rot (3, 4, 5, 8, 9, 10)
//   clearChatLocal nimmt wieder alle Dateien             -> rot (3, 4, 5, 8, 9, 10)
//   clearPendingMessages nimmt wieder den Kreis-Text     -> rot (8, 9)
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

// 4352b: the waiting files name a medium — the stand-in holds the media
// store and its at-rest key too (the same as `chat-media-at-rest.smoke.mjs`).
// IndexedDB: several databases, stores with keyPath or out-of-line keys,
// values stored by structured clone (as the real thing does — that is what
// keeps a CryptoKey non-extractable), and a transaction that completes only
// after all of its requests (also ones issued from inside `onsuccess`).
const dbs = new Map(); // name -> Map(storeName -> { keyPath, rows: Map })
function makeStore(def) {
  return (tx) => {
    const req = (fn) => {
      const r = {};
      tx._pending++;
      queueMicrotask(() => {
        try { r.result = fn(); r.onsuccess?.(); } catch (e) { r.error = e; r.onerror?.(); }
        tx._pending--;
      });
      return r;
    };
    const keyOf = (v, k) => (k !== undefined ? k : v[def.keyPath]);
    const rangeHits = (range) => [...def.rows.values()]
      .filter((v) => v.origin !== undefined && v.origin === range.lower[0]);
    const cursor = (hits, mk) => {
      const r = {};
      let i = 0;
      tx._pending++;
      const step = () => queueMicrotask(() => {
        if (i >= hits.length) { r.result = null; r.onsuccess?.(); tx._pending--; return; }
        r.result = { ...mk(hits[i++]), continue: step };
        r.onsuccess?.();
      });
      step();
      return r;
    };
    return {
      put: (v, k) => req(() => { def.rows.set(keyOf(v, k), structuredClone(v)); return keyOf(v, k); }),
      get: (k) => req(() => (def.rows.has(k) ? structuredClone(def.rows.get(k)) : undefined)),
      getKey: (k) => req(() => (def.rows.has(k) ? k : undefined)),
      getAllKeys: () => req(() => [...def.rows.keys()]),
      delete: (k) => req(() => { def.rows.delete(k); }),
      indexNames: { contains: () => def.indexed },
      createIndex: () => { def.indexed = true; },
      index: () => ({
        openKeyCursor: (range) => cursor(rangeHits(range), (v) => ({ key: [v.origin, v.kind, v.storedAt], primaryKey: v.id })),
        openCursor: (range) => cursor(rangeHits(range), (v) => ({ value: structuredClone(v) })),
      }),
    };
  };
}
globalThis.indexedDB = {
  open(name) {
    const req = {};
    queueMicrotask(() => {
      const fresh = !dbs.has(name);
      if (fresh) dbs.set(name, new Map());
      const stores = dbs.get(name);
      const db = {
        objectStoreNames: { contains: (s) => stores.has(s) },
        createObjectStore: (s, opts) => {
          stores.set(s, { keyPath: opts?.keyPath, rows: new Map(), indexed: false });
          return makeStore(stores.get(s))({ _pending: 0 });
        },
        transaction: (names) => {
          const tx = { _pending: 0 };
          tx.objectStore = (s) => makeStore(stores.get(s))(tx);
          const check = () => (tx._pending === 0 ? tx.oncomplete?.() : setTimeout(check, 0));
          setTimeout(check, 0);
          return tx;
        },
        close() {},
      };
      req.result = db;
      req.transaction = { objectStore: (s) => makeStore(stores.get(s))({ _pending: 0 }) };
      if (fresh) req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};
globalThis.IDBKeyRange = { bound: (lower, upper) => ({ lower, upper }) };
/** The old file queue's store (only read at start since 4352b) — part 6 asks that nothing lands there. */
const idb = { get: (name) => dbs.get("aregoland-pending-files")?.get(name)?.rows };

let failed = 0;
const ok = (c, m) => { if (c) console.log(`  ok  ${m}`); else { failed++; console.error(`  FEHLER  ${m}`); } };

const ICH = "a1a1a1a1a1a1a1a1a1a1a1a1";
const ANNA = "b1b1b1b1b1b1b1b1b1b1b1b1";        // Kontakt, wird entfernt
const ANNA_TABLET = "b2b2b2b2b2b2b2b2b2b2b2b2"; // Annas zweites Geraet — keine Kontakt-Zeile
const BEN = "c1c1c1c1c1c1c1c1c1c1c1c1";         // Kontakt, bleibt
const LEER = "d1d1d1d1d1d1d1d1d1d1d1d1";        // Kontakt ohne jede Warteschlange
const GRUPPE = "group-kreis-1875";
const CARL = "e1e1e1e1e1e1e1e1e1e1e1e1";         // Kontakt, ueber den Knopf-Weg entfernt
const DORA = "f1f1f1f1f1f1f1f1f1f1f1f1";         // Kontakt, nur der 1:1-Verlauf wird geloescht

const raum = (a, b) => [a, b].sort().join(":");

store.set("aregoland_identity", JSON.stringify({ deviceId: ICH, keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z" }));

const contacts = await import("../src/app/auth/contacts.ts");
const chats = await import("../src/app/lib/chats.ts");
// 4349: corrections, deleted messages and „delete for both" lie in the pot (`chat-signals.ts`).
const edit = await import("../src/app/lib/chat-signals.ts");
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
  edit.addDeletePending(r, `d-${target}`);
  restore.noteRestoreAsk(r, r);
  // Das „Ja" entsteht nur aus einer eingegangenen Frage; gesaet wird darum der
  // Auftrag selbst — seit 4349b im reisenden Topf (`loadRestoreGrant` liest ihn dort).
  edit.addRestoreGrantPending(r, { requestId: `rq-${target}`, grantedAt: Date.now() });
  edit.addCalendarResyncPending(r, { requestId: `cr-${target}`, createdAt: Date.now() }); // 4349c: in the pot
  edit.savePendingChatClear(r);
  outbox.addContactOutbox({ kind: "sym-pairing", targetDeviceId: target, queuedAt: Date.now() });
  outbox.addContactOutbox({ kind: "contact-share", targetDeviceId: target, queuedAt: Date.now() });
  chats.savePendingMessage(r, `t-${target}`, "Hallo");
  chats.savePendingMessage(r, `k-${target}`, "an den Kreis", GRUPPE);
}

/** Was an ein Geraet wartet, je Warteschlange. */
async function stand(target) {
  const r = raum(ICH, target);
  const files = await chats.loadPendingFiles(r);
  return {
    datei: files.filter((f) => !f.groupId).length,
    kreisDatei: files.filter((f) => !!f.groupId).length,
    korrektur: edit.loadEditPending(r).length,
    loeschen: edit.loadDeletePending(r).length,
    frage: restore.loadRestoreAsk(r) ? 1 : 0,
    ja: restore.loadRestoreGrant(r) ? 1 : 0,
    terminRuecklauf: resync.loadCalendarResync(r) ? 1 : 0,
    fuerBeideLoeschen: edit.hasPendingChatClear(r) ? 1 : 0,
    kontaktOutbox: outbox.getContactOutboxForTarget(target).length,
    // Gezaehlt an der Kennung, die `saeen` vergibt — NICHT mit `isCircleOrder`:
    // sonst maesse der Lauf die Kreis-Erkennung mit sich selbst.
    topf: q.loadOrders(target).filter((o) => o.receipt.startsWith("t-")).length,
    kreisText: q.loadOrders(target).filter((o) => o.receipt.startsWith("k-")).length,
  };
}
/**
 * Waits until the 1:1 file queue to `target` is empty: the single IndexedDB
 * write that ends the async clearing (circle files stay in that same write).
 * Was a fixed 20 ms — under gate load the clock lost (2585). Deadline 10 s;
 * if it never empties, the checks after it go red.
 */
async function dateiGeraeumt(target) {
  const r = raum(ICH, target);
  const bis = Date.now() + 10_000;
  while ((await chats.loadPendingFiles(r)).some((f) => !f.groupId) && Date.now() < bis) {
    await new Promise((res) => setTimeout(res, 10));
  }
}
const OHNE_KREIS = ["datei", "korrektur", "loeschen", "frage", "ja", "terminRuecklauf", "fuerBeideLoeschen", "topf"];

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
  ok(OHNE_KREIS.every((k) => s[k] >= 1) && s.kreisDatei === 1 && s.kreisText === 1 && s.kontaktOutbox === 2,
    `Vorbedingung ${wer}: jede Warteschlange traegt etwas (${JSON.stringify(s)})`);
}

// ── 1. Entfernen raeumt jede Warteschlange an den Menschen ───────────────────
contacts.removeContact(ANNA);
await dateiGeraeumt(ANNA);
{
  const s = await stand(ANNA);
  for (const k of [...OHNE_KREIS, "kontaktOutbox"]) ok(s[k] === 0, `1: Anna entfernt → ${k} ist leer`);
  // ── 3. Die Kreis-Datei bleibt ─────────────────────────────────────────────
  ok(s.kreisDatei === 1, "3: die Kreis-Datei an Anna bleibt — der Kreis endet nicht mit dem Kontakt");
  ok(s.kreisText === 1, "3: und der Kreis-Text an Anna bleibt im Topf");
}

// ── 2. GEGENRICHTUNG: Ben behaelt alles ──────────────────────────────────────
{
  const s = await stand(BEN);
  ok(OHNE_KREIS.every((k) => s[k] >= 1) && s.kreisDatei === 1 && s.kreisText === 1 && s.kontaktOutbox === 2,
    `2: Ben ist unberuehrt (${JSON.stringify(s)})`);
}

// ── 4. Annas Tablet — keine Kontakt-Zeile, trotzdem geraeumt ─────────────────
{
  ok(!contacts.loadContacts().some((c) => c.deviceId === ANNA_TABLET), "4: Vorbedingung — das Tablet ist keine Kontakt-Zeile");
  contacts.removeContact(ANNA_TABLET);
  await dateiGeraeumt(ANNA_TABLET);
  const s = await stand(ANNA_TABLET);
  for (const k of [...OHNE_KREIS, "kontaktOutbox"]) ok(s[k] === 0, `4: Annas Tablet entfernt → ${k} ist leer`);
  ok(s.kreisText === 1 && s.kreisDatei === 1, "4: Kreis-Text und Kreis-Datei an das Tablet bleiben");
}

// ── 5. Ueber den Geraete-Abgleich: die Loesch-Notiz eines Schwestergeraets ───
{
  await saeen(BEN);
  await applySyncState({
    type: "sync_state", full: false, maxSeq: 0, pots: {},
    removes: { contact: [{ id: BEN, at: Date.now() }] },
    ts: new Date().toISOString(),
  }, "p2p");
  await dateiGeraeumt(BEN);
  ok(!contacts.loadContacts().some((c) => c.deviceId === BEN), "5: Vorbedingung — die Loesch-Notiz hat Ben entfernt");
  const s = await stand(BEN);
  for (const k of [...OHNE_KREIS, "kontaktOutbox"]) ok(s[k] === 0, `5: ueber den Abgleich → ${k} ist leer`);
  ok(s.kreisDatei === 1, "5: und die Kreis-Datei bleibt auch hier");
  ok(s.kreisText === 1, "5: und der Kreis-Text ebenso");
}

// ── 6. GEGENRICHTUNG: wo nichts wartet, entsteht nichts ──────────────────────
{
  const queuePrefixes = [
    "aregoland_edit_pending_", "aregoland_history_restore_ask_", "aregoland_history_restore_grant_",
    "aregoland_calendar_resync_grant_", "aregoland_pend_clear_",
  ];
  const r = raum(ICH, LEER);
  // 4352b: a parked file gets its hash written into its order a moment later
  // (hashing reads the bytes) — wait for those writes of the parts above, so
  // the window below measures only what forgetting the empty contact does.
  const ohneHash = () => JSON.parse(store.get("aregoland_delivery_queue") ?? "[]")
    .some((o) => o.family === "file" && typeof o.order?.mediaId === "string" && !o.order.hash);
  for (let i = 0; i < 200 && ohneHash(); i++) await new Promise((res) => setTimeout(res, 10));
  ok(!ohneHash(), "6: Vorbedingung: jede wartende Datei hat ihre Pruefsumme schon");
  const vorherIdb = [...(idb.get("files")?.keys() ?? [])].sort().join();
  const vorherOutbox = store.get("aregoland_contact_outbox");
  const vorherTopf = store.get("aregoland_delivery_queue");
  contacts.removeContact(LEER);
  // Fixed wait on purpose: absence check — nothing may be created in this window.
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

// ── 8. Der echte Knopf-Weg: purgePersonLocally (mit clearChatLocal) ──────────
{
  const { purgePersonLocally } = await import("../src/app/lib/person-purge.ts");
  contacts.saveContact(kontakt(CARL, "Carl"));
  await saeen(CARL);
  const vorher = await stand(CARL);
  ok(OHNE_KREIS.every((k) => vorher[k] >= 1) && vorher.kreisText === 1 && vorher.kreisDatei === 1,
    `8: Vorbedingung — bei Carl liegt alles (${JSON.stringify(vorher)})`);
  purgePersonLocally(CARL, { meDeviceId: ICH });
  await dateiGeraeumt(CARL);
  const s = await stand(CARL);
  ok(!contacts.loadContacts().some((c) => c.deviceId === CARL), "8: Carl ist entfernt");
  for (const k of [...OHNE_KREIS, "kontaktOutbox"]) ok(s[k] === 0, `8: Knopf-Weg → ${k} ist leer`);
  ok(s.kreisText === 1, "8: Knopf-Weg → der Kreis-Text an Carl bleibt");
  ok(s.kreisDatei === 1, "8: Knopf-Weg → die Kreis-Datei an Carl bleibt");
}

// ── 9. „Verlauf loeschen" im 1:1-Chat — ein anderer Akt, dieselbe Grenze ─────
{
  contacts.saveContact(kontakt(DORA, "Dora"));
  await saeen(DORA);
  chats.clearChatLocal(raum(ICH, DORA));
  await dateiGeraeumt(DORA);
  const s = await stand(DORA);
  ok(contacts.loadContacts().some((c) => c.deviceId === DORA), "9: Vorbedingung — Dora bleibt Kontakt");
  ok(s.datei === 0 && s.korrektur === 0 && s.topf === 0, `9: der 1:1-Verlauf ist geloescht samt 1:1-Warteschlangen (${JSON.stringify(s)})`);
  ok(s.kreisText === 1 && s.kreisDatei === 1, "9: Kreis-Text und Kreis-Datei an Dora bleiben");
}

// ── 10. Was liegen bleibt, geht beim naechsten Kreis-Lauf wirklich hinaus ────
{
  const members = await import("../src/app/lib/menschen-group-members.ts");
  members.saveGroupMembers(GRUPPE, [
    { deviceId: ICH, displayName: "Ich", role: "owner" },
    { deviceId: ANNA, displayName: "Anna", role: "member" },
  ]);
  const r = raum(ICH, ANNA);
  ok(!contacts.loadContacts().some((c) => c.deviceId === ANNA), "10: Vorbedingung — Anna ist kein Kontakt mehr");
  ok(members.loadGroupMembers(GRUPPE).some((m) => m.deviceId === ANNA), "10: Vorbedingung — Anna ist weiter im Kreis");
  ok((await chats.getRoomsWithPending()).includes(r), "10: der Raum zu Anna steht in der Wieder-Online-Runde");
  const text = chats.loadPendingMessages(r);
  ok(text.length === 1 && text[0].msgId === `k-${ANNA}` && text[0].groupId === GRUPPE,
    `10: der Nachsende-Lauf liest genau den Kreis-Text (${JSON.stringify(text.map((m) => m.msgId))})`);
  const auftrag = q.loadOrders(ANNA).find((o) => o.receipt === `k-${ANNA}`);
  ok(!!auftrag && q.mayIDeliver(auftrag, true) === true, "10: das Tor laesst dieses Geraet ihn zustellen");
  const dateien = await chats.loadPendingFiles(r);
  ok(dateien.length === 1 && dateien[0].groupId === GRUPPE, "10: und die Datei-Warteschlange liefert die Kreis-Datei");

  // Der Lauf selbst (`flushPending` im Hook) fragt bei einem Kreis-Eintrag die
  // MITGLIEDSCHAFT, nicht den Kontakt — sonst bliebe das Liegenlassen oben ohne
  // Wirkung. Gelesen, eng abgegrenzt auf diesen einen Lauf.
  const { readFileSync } = await import("node:fs");
  const hook = readFileSync(new URL("../src/app/hooks/use-p2p-handlers.ts", import.meta.url), "utf8");
  const start = hook.indexOf("    async function flushPending(roomId: string) {");
  const ende = hook.indexOf("\n    async function ", start + 10);
  const lauf = start >= 0 && ende > start ? hook.slice(start, ende) : "";
  ok(lauf.length > 2000, "10: flushPending ist gefunden und abgegrenzt");
  ok(lauf.includes("loadGroupMembers(item.groupId)") && lauf.includes("loadGroupMembers(f.groupId)"),
    "10: Kreis-Text und Kreis-Datei fragen die Mitgliedschaft");
  ok(!/loadContacts\(|isRosterPeer\(/.test(lauf), "10: und der Lauf fragt nirgends nach dem Kontakt");
}

console.log(failed ? `\n${failed} Pruefung(en) rot.` : "\nAlle Pruefungen gruen.");
process.exit(failed ? 1 : 0);
