// Aufgabe 944a — Topf-Grenze der Lösch-Notizen im HAUS-WOLKE-INDEX.
//
// Sichert das Deploy-Gate ab: ein eingehender Wolke-Index-Schnappschuss bringt
// nur noch Lösch-Notizen für seine EIGENEN Töpfe mit. Das Notiz-Bündel ist nach
// Topf gegliedert und der Absender schreibt die Topf-Namen selbst — vor 944a
// übernahm der Empfänger jeden davon, ein Haus-Mitglied konnte also über einen
// Wolke-Schnappschuss in FREMDEN Bereichen (Kalender, Aufgaben, Chats) löschen
// lassen. Geprüft wird der ECHTE Modul-Code (`space-cloud-index-sync.ts` +
// `device-sync-tombstones.ts`), nicht ein Nachbau:
//   • Notiz für einen fremden Topf (`cal_event`) → verworfen, der fremde
//     Bereich bleibt unangetastet.
//   • Notiz für einen eigenen Topf (`spaceidx_file`) → kommt weiterhin durch
//     und verdeckt den lokalen Eintrag (370 bleibt heil).
//   • Records aus dem Schnappschuss werden weiterhin per LWW gemergt.
//   • Die Record-Art aus dem Paket wählt den Topf NICHT frei: eine unbekannte
//     Art und `__proto__` fallen weg, statt Müll zu schreiben oder die ganze
//     Nachricht still abzubrechen.
//
// Läuft als:  npx tsx tests/space-cloud-index-tombstones.smoke.mjs

// ── Browser-Globals + localStorage-Shim (vor den Imports) ────────────────────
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
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { markTombstone, tombstonedAt, exportTombstones } =
  await import("../src/app/lib/device-sync-tombstones.ts");
const {
  applyIncomingSpaceCloudIndex, internalSaveSpaceRecord, readSpaceRecords, readSpaceRecord,
} = await import("../src/app/lib/space-cloud-index-sync.ts");

let failed = 0;
function ok(cond, msg) { if (cond) { console.log(`✓ ${msg}`); } else { failed++; console.error(`✗ ${msg}`); } }

/** Wie der echte Aufrufer (use-inbox-listener) — er verschluckt einen Fehler still. */
async function applySafe(message) {
  try { await applyIncomingSpaceCloudIndex(message); return null; } catch (e) { return e; }
}
/** Der ROHE Topf-Inhalt — `readSpaceRecords` filtert nach Haus und verdeckt Müll. */
const rawCount = (key) => { try { return JSON.parse(localStorage.getItem(key) ?? "[]").length; } catch { return -1; } };

const iso = (s) => new Date(s).toISOString();
const T_ALT = iso("2026-03-01T00:00:00.000Z");
const T_NEU = iso("2026-04-01T00:00:00.000Z");
const AT_LOESCH = Date.parse("2026-05-01T00:00:00.000Z");

function fileRec(id, name, updatedAt, spaceId = "s1") {
  return {
    spaceId, id, folderId: "root", name, mimeType: "text/plain", sizeBytes: 1,
    storageProvider: "p", storageKey: `k/${id}`, createdByDeviceId: "d1",
    createdAt: T_ALT, mlsEpoch: null, folderKeyId: null, deletableAfter: null,
    recipientDeviceId: null, recipientUserFileId: null, recipientReceivedAt: null,
    deletedAt: null, retentionMode: null, retentionValue: null, updatedAt,
  };
}

// ── 1) Fremd-Topf-Notizen werden verworfen ───────────────────────────────────
{
  store.clear();
  // Der fremde Bereich, den ein Wolke-Schnappschuss nie anfassen darf: ein
  // Kalender-Eintrag mit seinem Topf `cal_event` (device-sync-Domäne).
  await applyIncomingSpaceCloudIndex({
    kind: "space-cloud-index", op: "snapshot", space_id: "s1", records: {},
    tombstones: {
      cal_event: { e1: AT_LOESCH },
      tasks: { t1: AT_LOESCH },
      chat_msg: { m1: AT_LOESCH },
    },
    ts: T_NEU,
  });
  ok(tombstonedAt("cal_event", "e1") === 0, "Fremd-Topf: Kalender-Notiz nicht übernommen");
  ok(tombstonedAt("tasks", "t1") === 0, "Fremd-Topf: Aufgaben-Notiz nicht übernommen");
  ok(tombstonedAt("chat_msg", "m1") === 0, "Fremd-Topf: Chat-Notiz nicht übernommen");
  ok(Object.keys(exportTombstones(["cal_event", "tasks", "chat_msg"])).length === 0,
    "Fremd-Topf: gar nichts im Notiz-Speicher gelandet");
}

// ── 2) Eigene Töpfe kommen weiterhin durch (370 bleibt heil) ─────────────────
{
  store.clear();
  internalSaveSpaceRecord("file", fileRec("f1", "Alt", T_ALT));
  internalSaveSpaceRecord("folder", {
    spaceId: "s1", id: "o1", parentFolderId: null, name: "Ordner",
    createdByDeviceId: "d1", createdAt: T_ALT, updatedAt: T_ALT,
  });
  await applyIncomingSpaceCloudIndex({
    kind: "space-cloud-index", op: "snapshot", space_id: "s1", records: {},
    tombstones: {
      spaceidx_file: { f1: AT_LOESCH },
      spaceidx_folder: { o1: AT_LOESCH },
      cal_event: { e1: AT_LOESCH },
    },
    ts: T_NEU,
  });
  ok(tombstonedAt("spaceidx_file", "f1") === AT_LOESCH, "Eigener Topf: Datei-Notiz übernommen");
  ok(readSpaceRecord("file", "f1") === undefined, "Eigener Topf: verdeckte Datei lokal entfernt");
  ok(readSpaceRecord("folder", "o1") === undefined, "Eigener Topf: verdeckter Ordner lokal entfernt");
  ok(tombstonedAt("cal_event", "e1") === 0, "Gemischtes Paket: Fremd-Topf trotzdem verworfen");
}

// ── 3) Records aus dem Schnappschuss mergen weiterhin (LWW) ──────────────────
{
  store.clear();
  internalSaveSpaceRecord("file", fileRec("f2", "Alt", T_ALT));
  await applyIncomingSpaceCloudIndex({
    kind: "space-cloud-index", op: "snapshot", space_id: "s1",
    records: { file: [fileRec("f2", "Neu", T_NEU), fileRec("f3", "Dazu", T_NEU)] },
    tombstones: {},
    ts: T_NEU,
  });
  ok(readSpaceRecord("file", "f2")?.name === "Neu", "Snapshot: jüngerer Record ersetzt den älteren");
  ok(readSpaceRecords("file", "s1").map((r) => r.id).sort().join(",") === "f2,f3",
    "Snapshot: neuer Record kommt dazu");

  // Kaputte Nutzlast kippt den Merge nicht: eine Zeichenkette statt einer Liste
  // lief früher als Zeichen-Schleife durch und schob Buchstaben in den Topf
  // (`readSpaceRecords` verdeckt sie, weil sie kein `spaceId` haben) — darum
  // hier gegen den ROHEN Topf-Inhalt prüfen.
  const err = await applySafe({
    kind: "space-cloud-index", op: "snapshot", space_id: "s1",
    records: { file: "kaputt", folder: null, fileTag: 7 }, tombstones: {}, ts: T_NEU,
  });
  ok(err === null, "Snapshot: kaputte Nutzlast bricht die Nachricht nicht ab");
  ok(rawCount("aregoland_space_index_files") === 2, "Snapshot: kaputte Nutzlast schreibt nichts in den Topf");

  // Eine kaputte ZEILE in der Liste wirft den Rest des Pakets nicht weg.
  const err2 = await applySafe({
    kind: "space-cloud-index", op: "snapshot", space_id: "s1",
    records: { file: [null, "x", fileRec("f5", "Gut", T_NEU)] }, tombstones: {}, ts: T_NEU,
  });
  ok(err2 === null, "Snapshot: kaputte Zeile bricht die Nachricht nicht ab");
  ok(readSpaceRecord("file", "f5")?.name === "Gut", "Snapshot: gute Zeile daneben kommt durch");
  ok(rawCount("aregoland_space_index_files") === 3, "Snapshot: kaputte Zeile landet nicht im Topf");
}

// ── 4) Die Record-Art aus dem Paket wählt den Topf nicht frei ────────────────
{
  store.clear();
  internalSaveSpaceRecord("file", fileRec("f4", "Bleibt", T_ALT));
  const keysVorher = Array.from(store.keys()).sort().join("|");

  // Unbekannte Art: früher `STORE[kind].pot` → TypeError, der die ganze
  // Nachricht still verschluckt. Heute sauber verworfen.
  const e1 = await applySafe({
    kind: "space-cloud-index", op: "update", space_id: "s1",
    record_kind: "cal_event", record: fileRec("x1", "Fremd", T_NEU), ts: T_NEU,
  });
  // `__proto__`: `STORE['__proto__']` liefert das Prototyp-Objekt, `meta.key`
  // wäre undefined → Schreiben in einen Topf namens „undefined".
  const e2 = await applySafe({
    kind: "space-cloud-index", op: "remove", space_id: "s1",
    record_kind: "__proto__", record_id: "f4", ts: T_NEU,
  });
  const e3 = await applySafe({
    kind: "space-cloud-index", op: "remove", space_id: "s1",
    record_kind: "constructor", record_id: "f4", ts: T_NEU,
  });

  ok(e1 === null && e2 === null && e3 === null, "Fremde Record-Art: bricht die Nachricht nicht ab");
  ok(Array.from(store.keys()).sort().join("|") === keysVorher,
    "Fremde Record-Art: kein neuer Speicher-Topf angelegt");
  ok(readSpaceRecord("file", "f4")?.name === "Bleibt", "Fremde Record-Art: eigener Bestand unberührt");
  ok(tombstonedAt("undefined", "f4") === 0, "Fremde Record-Art: keine Notiz im Müll-Topf");

  // Gegenprobe: die ECHTE Art wirkt weiterhin.
  await applyIncomingSpaceCloudIndex({
    kind: "space-cloud-index", op: "remove", space_id: "s1",
    record_kind: "file", record_id: "f4", ts: T_NEU,
  });
  ok(readSpaceRecord("file", "f4") === undefined, "Echte Record-Art: Löschung greift");
  ok(tombstonedAt("spaceidx_file", "f4") > 0, "Echte Record-Art: Lösch-Notiz gesetzt");
}

// ── 5) Der eigene Abgleich (Geschwister-Geräte) bleibt ungefiltert ───────────
{
  store.clear();
  markTombstone("cal_event", "e9", AT_LOESCH - 1000);
  // `mergeTombstones` OHNE Topf-Liste ist der Weg des Geräte-Abgleichs desselben
  // Nutzers (sync-engine) — dort gehören alle Töpfe demselben Menschen.
  const { mergeTombstones } = await import("../src/app/lib/device-sync-tombstones.ts");
  mergeTombstones({ cal_event: { e9: AT_LOESCH }, tasks: { t9: AT_LOESCH } });
  ok(tombstonedAt("cal_event", "e9") === AT_LOESCH, "Eigene Geräte: Notiz angehoben");
  ok(tombstonedAt("tasks", "t9") === AT_LOESCH, "Eigene Geräte: fremder Topf weiterhin erlaubt");
}

if (failed) { console.error(`\nFEHLGESCHLAGEN (${failed})`); process.exit(1); }
console.log("\nAlle Checks bestanden.");
