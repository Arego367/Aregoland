// Aufgabe 944 — Löschen im HAUS-WOLKE-INDEX: Topf-Grenze (944a) + Lösch-Nachweis (944b).
//
// Sichert das Deploy-Gate ab. Eine Löschung im Wolke-Index reiste als reine
// Lösch-Notiz (Tombstone) — eine Zahl in einem Bündel, das jeder frei erfinden
// kann. Der Empfänger übernahm sie ungeprüft und räumte danach auf. Zwei Löcher
// in einem: das Bündel ist nach TÖPFEN gegliedert (ein Wolke-Schnappschuss
// konnte in Kalender/Aufgaben löschen lassen), und auch im eigenen Topf prüfte
// niemand, ob der Absender dort überhaupt löschen darf.
//
// Geprüft wird der ECHTE Modul-Code (`space-cloud-index-sync.ts`,
// `space-cloud-index-delete-signature.ts`, `space-room-cloud.ts`,
// `device-sync-tombstones.ts`) mit echter Krypto — kein Nachbau:
//   • Fremd-Topf-Notizen (Kalender/Aufgaben/Chat) werden nie übernommen.
//   • Eine unsignierte Lösch-Notiz löscht NICHTS mehr — der Eintrag bleibt.
//   • Ein `remove`-Push ohne Nachweis bewirkt nichts.
//   • Mit Nachweis: Gründer, Bevollmächtigter und ein Mitglied MIT „löschen"
//     greifen durch; ein Mitglied OHNE das Häkchen und ein Nicht-Mitglied nicht.
//   • Gefälschter/abgeschriebener Nachweis, vorausdatierter Nachweis und ein
//     Nachweis mit falsch behauptetem Raum fallen weg.
//   • Ein alter Schnappschuss belebt eine berechtigte Löschung nicht wieder.
//   • Der Empfänger archiviert den Nachweis (nur so reicht er die Löschung an
//     ein lange offline gewesenes Mitglied weiter).
//   • Der Abgleich zwischen den EIGENEN Geräten bleibt ungefiltert.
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

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createRoleDelegation, CAP_ASSIGN_ROLES, CAP_ASSIGN_ROOM_RIGHTS } =
  await import("../src/app/lib/space-role-signature.ts");
const { markTombstone, tombstonedAt, mergeTombstones, exportTombstones } =
  await import("../src/app/lib/device-sync-tombstones.ts");
const { createSpaceIndexDeleteProof } =
  await import("../src/app/lib/space-cloud-index-delete-signature.ts");
const { createSpaceIndexWriteProof } =
  await import("../src/app/lib/space-cloud-index-write-signature.ts");
const {
  applyIncomingSpaceCloudIndex, internalSaveSpaceRecord, readSpaceRecord, readSpaceRecords,
} = await import("../src/app/lib/space-cloud-index-sync.ts");

let failed = 0;
function ok(cond, msg) { if (cond) { console.log(`✓ ${msg}`); } else { failed++; console.error(`✗ ${msg}`); } }

/**
 * Wie der echte Aufrufer (use-inbox-listener) — er verschluckt einen Fehler still.
 * Der Umschlag (1051a) trägt das Haus der Nachricht und den authentifizierten
 * Absender; hier ist das per Vorgabe der Gründer, damit die Prüfungen dieses
 * Tests die des NACHWEISES bleiben (die Haus-Grenze selbst prüft 1051a).
 */
async function applySafe(message, envelope) {
  try {
    await applyIncomingSpaceCloudIndex(message, {
      spaceId: message.space_id, senderDeviceId: founder.deviceId, ...envelope,
    });
    return null;
  } catch (e) { return e; }
}
/** Der ROHE Topf-Inhalt — `readSpaceRecords` filtert nach Haus und verdeckt Müll. */
const rawCount = (key) => { try { return JSON.parse(localStorage.getItem(key) ?? "[]").length; } catch { return -1; } };
/** Lösch-Notiz zu einem Eintrag DIESES Hauses — der Schlüssel trägt seit 1051a das Haus. */
const tombFor = (pot, id) => tombstonedAt(pot, `${SPACE}:${id}`);

// ── Identitäten + Haus ───────────────────────────────────────────────────────
async function makeIdentity() {
  const idPair = await generateIdentityKeyPair();
  const { publicKeyJwk: idPub, privateKeyJwk: idPriv } = await exportKeyPairAsJWK(idPair);
  const deviceId = await deriveDeviceIdFromJwk(idPub); // self-zertifizierend
  const acctPair = await generateIdentityKeyPair();
  const { publicKeyJwk: acctPub, privateKeyJwk: acctPriv } = await exportKeyPairAsJWK(acctPair);
  return { deviceId, idPub, idPriv, acctPub, acctPriv };
}

/** Installiert eine Identität als „aktuelles Konto" + frisches Konto-Zertifikat. */
async function signAs(id) {
  store.set("aregoland_identity", JSON.stringify({
    deviceId: id.deviceId, publicKeyJwk: id.idPub, privateKeyJwk: id.idPriv, keyType: "jwk",
    displayName: "T", createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.set("aregoland_account_key", JSON.stringify({
    publicKeyJwk: id.acctPub, privateKeyJwk: id.acctPriv, createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.delete("aregoland_account_key_cert");
  const cert = await ensureAccountKeyCert({ allowTouch: false });
  if (!cert) throw new Error("cert-setup-failed");
}

const founder = await makeIdentity();   // Gründer
const manager = await makeIdentity();   // Bevollmächtigter (CAP_ASSIGN_ROOM_RIGHTS)
const eraser = await makeIdentity();    // Mitglied MIT „löschen" in RAUM_A
const member = await makeIdentity();    // Mitglied OHNE „löschen"
const outsider = await makeIdentity();  // kein Mitglied des Hauses

const SPACE = "space-944";
const RAUM_A = "room-a";
const RAUM_B = "room-b";
const ORDNER_A = "folder-a";   // RAUM_A zugewiesen
const ORDNER_B = "folder-b";   // RAUM_B zugewiesen
const ORDNER_FREI = "folder-frei"; // keinem Raum zugewiesen

// Zeit-Anker der ganzen Prüfung — BEWUSST relativ zur echten Uhr, NIE ein festes
// Kalender-Datum. Zwei Fristen laufen hier gegen `Date.now()` und nehmen kein
// „Jetzt" von außen entgegen:
//   * Lösch-Notizen verfallen nach 180 Tagen (`device-sync-tombstones.ts`) — auf
//     einem festen Datum lebt die gelöschte Datei danach wieder auf.
//   * Die Vollmacht (`createRoleDelegation`) läuft nach 30 Tagen ab.
// Ein festes Datum ist damit eine Zeitbombe: sie zündet ohne Code-Änderung und
// legt das Deploy-Gate lahm (so geschehen bei Fehler #81, siehe
// `space-room-rights-signature.smoke.mjs`).
// Drei Stunden zurück: der späteste Stempel hier (T0 + 1 min) bleibt Vergangenheit
// (FUTURE_TOLERANCE_MS = 5 min), und die bei T0 - 48 h ausgestellte Vollmacht hat
// noch ~28 Tage Laufzeit.
const T0 = Date.now() - 3 * 60 * 60 * 1000;
const iso = (ms) => new Date(ms).toISOString();
const T_ALT = iso(T0 - 86_400_000);
const T_LOESCH = iso(T0);
// Zeitbomben-Wächter (Fehler #81): die Wege unten messen gegen die ECHTE Uhr, nicht
// gegen T0. Wer T0 wieder auf ein festes Datum setzt, soll HIER mit klarem Namen
// scheitern — statt weiter unten mit einem Dutzend rätselhafter roter Häkchen.
ok(Date.now() - T0 < 28 * 86_400_000,
  "Zeit-Anker liegt im Vollmacht-Fenster und in der Notiz-Aufbewahrung (T0 muss relativ bleiben)");

await signAs(founder);
const delManage = await createRoleDelegation({
  spaceId: SPACE, delegateDeviceId: manager.deviceId,
  capabilities: [CAP_ASSIGN_ROLES, CAP_ASSIGN_ROOM_RIGHTS], allowTouch: false, now: T0 - 172_800_000,
});
if (!delManage) throw new Error("delegation-setup-failed");

function seedSpace() {
  store.set("aregoland_spaces", JSON.stringify([{
    id: SPACE, name: "Testhaus", founderId: founder.deviceId,
    members: [
      { deviceId: founder.deviceId, displayName: "G", role: "founder", roles: ["founder"] },
      { deviceId: manager.deviceId, displayName: "V", role: "admin", roles: ["admin"] },
      { deviceId: eraser.deviceId, displayName: "L", role: "member", roles: ["member"] },
      { deviceId: member.deviceId, displayName: "M", role: "guest", roles: ["guest"] },
    ],
    rooms: [
      { id: RAUM_A, name: "Raum A", cloudFolderId: ORDNER_A },
      { id: RAUM_B, name: "Raum B", cloudFolderId: ORDNER_B },
    ],
    roleDelegations: [delManage],
  }]));
  // Raum-Rechte: nur `eraser` darf in RAUM_A löschen (lokal vertraute Ablage —
  // beim Empfang sind diese Datensätze seit 898 selbst signiert).
  store.set("aregoland_space_room_rights", JSON.stringify([
    { spaceId: SPACE, id: `${RAUM_A}:${eraser.deviceId}`, updatedAt: T_ALT, roomId: RAUM_A,
      memberDeviceId: eraser.deviceId, canSee: true, canUpload: true, canDelete: true },
    { spaceId: SPACE, id: `${RAUM_A}:${member.deviceId}`, updatedAt: T_ALT, roomId: RAUM_A,
      memberDeviceId: member.deviceId, canSee: true, canUpload: true, canDelete: false },
  ]));
}

function folderRec(id, name = "Ordner") {
  return { spaceId: SPACE, id, parentFolderId: null, name, createdByDeviceId: founder.deviceId, createdAt: T_ALT, updatedAt: T_ALT };
}
function fileRec(id, folderId, updatedAt = T_ALT, name = "Datei") {
  return {
    spaceId: SPACE, id, folderId, name, mimeType: "text/plain", sizeBytes: 1,
    storageProvider: "p", storageKey: `k/${id}`, createdByDeviceId: founder.deviceId,
    createdAt: T_ALT, mlsEpoch: null, folderKeyId: null, deletableAfter: null,
    recipientDeviceId: null, recipientUserFileId: null, recipientReceivedAt: null,
    deletedAt: null, retentionMode: null, retentionValue: null, updatedAt,
  };
}

/** Frischer Ausgangszustand: Haus + Ordner + drei Dateien, keine Lösch-Notizen. */
function reset() {
  store.clear();
  seedSpace();
  internalSaveSpaceRecord("folder", folderRec(ORDNER_A, "Raum A"));
  internalSaveSpaceRecord("folder", folderRec(ORDNER_B, "Raum B"));
  internalSaveSpaceRecord("folder", folderRec(ORDNER_FREI, "Frei"));
  internalSaveSpaceRecord("file", fileRec("f-a", ORDNER_A));
  internalSaveSpaceRecord("file", fileRec("f-b", ORDNER_B));
  internalSaveSpaceRecord("file", fileRec("f-frei", ORDNER_FREI));
}

/** Nachweis über eine Löschung, unterschrieben von `id`. */
async function proofFrom(id, args) {
  await signAs(id);
  const p = await createSpaceIndexDeleteProof({
    spaceId: SPACE, kind: "file", roomId: null, deletedAt: T_LOESCH, ...args,
  });
  if (!p) throw new Error("proof-setup-failed");
  return p;
}
/**
 * Datensatz MIT Schreib-Nachweis (1051b) — seither nimmt der Empfänger keinen
 * unsignierten Datensatz mehr an. Hier unterschreibt der Gründer: dieser Test
 * prüft das LÖSCHEN, das Schreiben soll ihm nicht dazwischenfunken.
 */
async function signedRec(signer, kind, rec) {
  await signAs(signer);
  const proof = await createSpaceIndexWriteProof({ kind, record: rec });
  if (!proof) throw new Error("write-proof-setup-failed");
  return { ...rec, writeProof: proof };
}
const removeMsg = (deletion) => ({
  kind: "space-cloud-index", op: "remove", space_id: SPACE,
  record_kind: deletion.record_kind, record_id: deletion.record_id, deletion, ts: deletion.deleted_at,
});
const snapshotMsg = (extra) => ({
  kind: "space-cloud-index", op: "snapshot", space_id: SPACE,
  records: {}, tombstones: {}, deletions: [], ts: T_LOESCH, ...extra,
});

// ── 1) Fremd-Topf-Notizen werden verworfen (944a) ────────────────────────────
{
  reset();
  await applySafe(snapshotMsg({
    tombstones: { cal_event: { e1: T0 }, tasks: { t1: T0 }, chat_msg: { m1: T0 } },
  }));
  ok(tombstonedAt("cal_event", "e1") === 0, "Fremd-Topf: Kalender-Notiz nicht übernommen");
  ok(tombstonedAt("tasks", "t1") === 0, "Fremd-Topf: Aufgaben-Notiz nicht übernommen");
  ok(tombstonedAt("chat_msg", "m1") === 0, "Fremd-Topf: Chat-Notiz nicht übernommen");
  ok(Object.keys(exportTombstones(["cal_event", "tasks", "chat_msg"])).length === 0,
    "Fremd-Topf: gar nichts im Notiz-Speicher gelandet");
}

// ── 2) Unsignierte Lösch-Notiz löscht nichts mehr (944b) ─────────────────────
{
  reset();
  await applySafe(snapshotMsg({
    tombstones: { spaceidx_file: { "f-a": T0, "f-frei": T0 }, spaceidx_folder: { [ORDNER_A]: T0 } },
  }));
  ok(!!readSpaceRecord("file", "f-a"), "Ohne Nachweis: Datei im Raum bleibt");
  ok(!!readSpaceRecord("file", "f-frei"), "Ohne Nachweis: Datei ohne Raum bleibt");
  ok(!!readSpaceRecord("folder", ORDNER_A), "Ohne Nachweis: Ordner bleibt");
  ok(tombFor("spaceidx_file", "f-a") === 0, "Ohne Nachweis: keine Lösch-Notiz gesetzt");

  // Auch der direkte remove-Push in Bestands-Form (nur record_id) bewirkt nichts.
  await applySafe({
    kind: "space-cloud-index", op: "remove", space_id: SPACE,
    record_kind: "file", record_id: "f-a", ts: T_LOESCH,
  });
  ok(!!readSpaceRecord("file", "f-a"), "remove ohne Nachweis: Datei bleibt");
}

// ── 3) Mit Nachweis: wer darf, löscht — wer nicht darf, nicht ────────────────
{
  reset();
  const vomMitglied = await proofFrom(member, { recordId: "f-a", roomId: RAUM_A });
  await applySafe(removeMsg(vomMitglied));
  ok(!!readSpaceRecord("file", "f-a"), "Mitglied ohne „löschen“: Nachweis verworfen");
  ok(tombFor("spaceidx_file", "f-a") === 0, "Mitglied ohne „löschen“: keine Lösch-Notiz");

  const vomLoescher = await proofFrom(eraser, { recordId: "f-a", roomId: RAUM_A });
  await applySafe(removeMsg(vomLoescher));
  ok(readSpaceRecord("file", "f-a") === undefined, "Mitglied MIT „löschen“: Löschung greift");
  ok(tombFor("spaceidx_file", "f-a") === T0, "Lösch-Notiz steht auf dem SIGNIERTEN Zeitpunkt");

  reset();
  const vomGruender = await proofFrom(founder, { recordId: "f-a", roomId: RAUM_A });
  await applySafe(removeMsg(vomGruender));
  ok(readSpaceRecord("file", "f-a") === undefined, "Gründer: Löschung greift");

  reset();
  const vomVerwalter = await proofFrom(manager, { recordId: "f-b", roomId: RAUM_B });
  await applySafe(removeMsg(vomVerwalter));
  ok(readSpaceRecord("file", "f-b") === undefined, "Bevollmächtigter: Löschung greift");

  reset();
  const vomFremden = await proofFrom(outsider, { recordId: "f-frei" });
  await applySafe(removeMsg(vomFremden));
  ok(!!readSpaceRecord("file", "f-frei"), "Nicht-Mitglied: Nachweis verworfen");

  // Ordner ohne Raum-Zuordnung: kein Raum-Gate (wie an der Brücke, `no-room`).
  reset();
  const freiVomMitglied = await proofFrom(member, { recordId: "f-frei" });
  await applySafe(removeMsg(freiVomMitglied));
  ok(readSpaceRecord("file", "f-frei") === undefined, "Ohne Raum-Zuordnung: Mitglied darf löschen");

  // Schlagwort/Version erben den Raum ihrer Datei (id = `${fileId}:${tag}`).
  reset();
  internalSaveSpaceRecord("fileTag", { spaceId: SPACE, id: "f-a:wichtig", updatedAt: T_ALT, fileId: "f-a", tag: "wichtig" });
  await applySafe(removeMsg(await proofFrom(member, { recordId: "f-a:wichtig", kind: "fileTag", roomId: RAUM_A })));
  ok(!!readSpaceRecord("fileTag", "f-a:wichtig"), "Schlagwort erbt den Raum seiner Datei");
  await applySafe(removeMsg(await proofFrom(eraser, { recordId: "f-a:wichtig", kind: "fileTag", roomId: RAUM_A })));
  ok(readSpaceRecord("fileTag", "f-a:wichtig") === undefined, "Schlagwort: Berechtigter löscht");

  // Auch ein SCHON entfernter Schlagwort-Datensatz führt noch auf seine Datei
  // (Trennung am ersten Doppelpunkt — ein Schlagwort darf selbst welche haben).
  reset();
  await applySafe(removeMsg(await proofFrom(member, { recordId: "f-a:10:30", kind: "fileTag", roomId: null })));
  ok(tombFor("spaceidx_tag", "f-a:10:30") === 0, "Unbekanntes Schlagwort: Datei-Id aus dem Schlüssel gelesen");
  await applySafe(removeMsg(await proofFrom(eraser, { recordId: "f-a:10:30", kind: "fileTag", roomId: null })));
  ok(tombFor("spaceidx_tag", "f-a:10:30") > 0, "Unbekanntes Schlagwort: Berechtigter setzt die Notiz");

  // Der Raum-Ordner selbst.
  reset();
  await applySafe(removeMsg(await proofFrom(member, { recordId: ORDNER_A, kind: "folder", roomId: RAUM_A })));
  ok(!!readSpaceRecord("folder", ORDNER_A), "Raum-Ordner: Mitglied ohne „löschen“ verworfen");
  await applySafe(removeMsg(await proofFrom(eraser, { recordId: ORDNER_A, kind: "folder", roomId: RAUM_A })));
  ok(readSpaceRecord("folder", ORDNER_A) === undefined, "Raum-Ordner: Berechtigter löscht");

  // Haus-weite Aufbewahrungs-Einstellung: Verwaltung, kein Raum-Häkchen.
  reset();
  internalSaveSpaceRecord("settings", {
    spaceId: SPACE, id: SPACE, updatedAt: T_ALT, defaultRetentionMode: "all", defaultRetentionValue: null,
  });
  await applySafe(removeMsg(await proofFrom(eraser, { recordId: SPACE, kind: "settings" })));
  ok(!!readSpaceRecord("settings", SPACE), "Haus-Einstellung: normales Mitglied darf nicht löschen");
  await applySafe(removeMsg(await proofFrom(founder, { recordId: SPACE, kind: "settings" })));
  ok(readSpaceRecord("settings", SPACE) === undefined, "Haus-Einstellung: Gründer darf");
}

// ── 4) Gefälschte / falsch behauptete Nachweise ──────────────────────────────
{
  reset();
  // Abschreiben: echten Nachweis nehmen, Ziel-Eintrag austauschen.
  const echt = await proofFrom(eraser, { recordId: "f-a", roomId: RAUM_A });
  await applySafe(removeMsg({ ...echt, record_id: "f-b" }));
  ok(!!readSpaceRecord("file", "f-b"), "Abgeschriebener Nachweis (anderer Eintrag) verworfen");
  await applySafe(removeMsg({ ...echt, space_id: "space-fremd", record_id: "f-a" }));
  ok(!!readSpaceRecord("file", "f-a"), "Nachweis für ein anderes Haus verworfen");
  await applySafe(removeMsg({ ...echt, signer_id: founder.deviceId }));
  ok(!!readSpaceRecord("file", "f-a"), "Untergeschobener Unterzeichner verworfen");

  // Raum-Wäsche: `eraser` darf in RAUM_A löschen, nicht in RAUM_B — behauptet
  // aber RAUM_A für eine Datei, die in RAUM_B liegt.
  const waesche = await proofFrom(eraser, { recordId: "f-b", roomId: RAUM_A });
  await applySafe(removeMsg(waesche));
  ok(!!readSpaceRecord("file", "f-b"), "Falsch behaupteter Raum: lokale Auflösung gewinnt");

  // Vorausdatiert: eine Lösch-Notiz weit in der Zukunft würde jede spätere
  // echte Wieder-Anlage dauerhaft als „Wiederbelebung" abweisen.
  const zukunft = await proofFrom(eraser, {
    recordId: "f-a", roomId: RAUM_A, deletedAt: iso(Date.now() + 3 * 60 * 60 * 1000),
  });
  await applySafe(removeMsg(zukunft));
  ok(!!readSpaceRecord("file", "f-a"), "Vorausdatierter Nachweis verworfen");
}

// ── 5) Kein Wiederbeleben + Bestandsschutz ──────────────────────────────────
{
  reset();
  const echt = await proofFrom(eraser, { recordId: "f-a", roomId: RAUM_A });
  await applySafe(removeMsg(echt));
  ok(readSpaceRecord("file", "f-a") === undefined, "Löschung greift (Vorbedingung)");
  // Ein alter Schnappschuss trägt den Datensatz noch — er darf nicht zurück.
  await applySafe(snapshotMsg({ records: { file: [await signedRec(founder, "file", fileRec("f-a", ORDNER_A, T_ALT))] } }));
  ok(readSpaceRecord("file", "f-a") === undefined, "Alter Schnappschuss belebt die Löschung nicht wieder");
  // Eine nachweislich NEUERE Anlage überholt die Lösch-Notiz (legitimes Neu-Anlegen).
  await applySafe(snapshotMsg({ records: { file: [await signedRec(founder, "file", fileRec("f-a", ORDNER_A, iso(T0 + 60_000), "Neu"))] } }));
  ok(readSpaceRecord("file", "f-a")?.name === "Neu", "Neuere Wieder-Anlage kommt durch");
  // Und ein danach eintreffender ALTER Nachweis räumt sie nicht ab (Replay).
  await applySafe(removeMsg(echt));
  ok(readSpaceRecord("file", "f-a")?.name === "Neu", "Replay des alten Nachweises räumt die neue Anlage nicht ab");

  // Bestandsschutz: eine SCHON VORHANDENE Lösch-Notiz (aus der Zeit vor 944b)
  // bleibt gültig — der Eintrag kommt nicht zurück.
  reset();
  markTombstone("spaceidx_file", "f-alt", T0);
  await applySafe(snapshotMsg({ records: { file: [await signedRec(founder, "file", fileRec("f-alt", ORDNER_A, T_ALT))] } }));
  ok(readSpaceRecord("file", "f-alt") === undefined, "Bestand: alte Lösch-Notiz bleibt wirksam");
}

// ── 6) Der Nachweis wird archiviert (Weiterreichen) ──────────────────────────
{
  reset();
  const echt = await proofFrom(eraser, { recordId: "f-a", roomId: RAUM_A });
  await applySafe(removeMsg(echt));
  const archiv = JSON.parse(localStorage.getItem("aregoland_space_index_deletions") ?? "[]");
  ok(archiv.length === 1 && archiv[0].record_id === "f-a", "Übernommener Nachweis liegt im Archiv");
  // Zweimal dasselbe legt nichts doppelt ab.
  await applySafe(removeMsg(echt));
  ok(JSON.parse(localStorage.getItem("aregoland_space_index_deletions") ?? "[]").length === 1,
    "Archiv bleibt frei von Dubletten");
  // Ein verworfener Nachweis landet NICHT im Archiv (sonst reichten wir ihn weiter).
  const boese = await proofFrom(member, { recordId: "f-b", roomId: RAUM_B });
  await applySafe(removeMsg(boese));
  ok(JSON.parse(localStorage.getItem("aregoland_space_index_deletions") ?? "[]").length === 1,
    "Verworfener Nachweis kommt nicht ins Archiv");
}

// ── 7) Löschungen aus dem Schnappschuss (Offline-Nachzug) ────────────────────
{
  reset();
  const echt = await proofFrom(eraser, { recordId: "f-a", roomId: RAUM_A });
  const boese = await proofFrom(member, { recordId: "f-b", roomId: RAUM_B });
  await applySafe(snapshotMsg({
    deletions: [echt, boese],
    records: { file: [
      await signedRec(founder, "file", fileRec("f-a", ORDNER_A, T_ALT)),
      await signedRec(founder, "file", fileRec("f-b", ORDNER_B, T_ALT)),
    ] },
    tombstones: { spaceidx_file: { "f-frei": T0 } },
  }));
  ok(readSpaceRecord("file", "f-a") === undefined, "Schnappschuss: berechtigte Löschung greift");
  ok(!!readSpaceRecord("file", "f-b"), "Schnappschuss: unberechtigte Löschung verworfen");
  ok(!!readSpaceRecord("file", "f-frei"), "Schnappschuss: unsignierte Notiz löscht nichts");
}

// ── 8) Records mergen weiter per LWW; kaputte Nutzlast kippt nichts ──────────
{
  reset();
  await applySafe(snapshotMsg({
    records: { file: [
      await signedRec(founder, "file", fileRec("f-a", ORDNER_A, iso(T0 + 60_000), "Neu")),
      await signedRec(founder, "file", fileRec("f-neu", ORDNER_A, T_ALT)),
    ] },
  }));
  ok(readSpaceRecord("file", "f-a")?.name === "Neu", "Snapshot: jüngerer Record ersetzt den älteren");
  ok(readSpaceRecords("file", SPACE).length === 4, "Snapshot: neuer Record kommt dazu");

  const err = await applySafe(snapshotMsg({ records: { file: "kaputt", folder: null, fileTag: 7 } }));
  ok(err === null, "Snapshot: kaputte Nutzlast bricht die Nachricht nicht ab");
  ok(rawCount("aregoland_space_index_files") === 4, "Snapshot: kaputte Nutzlast schreibt nichts in den Topf");

  const err2 = await applySafe(snapshotMsg({
    records: { file: [null, "x", await signedRec(founder, "file", fileRec("f-gut", ORDNER_A))] },
  }));
  ok(err2 === null, "Snapshot: kaputte Zeile bricht die Nachricht nicht ab");
  ok(!!readSpaceRecord("file", "f-gut"), "Snapshot: gute Zeile daneben kommt durch");
  ok(rawCount("aregoland_space_index_files") === 5, "Snapshot: kaputte Zeile landet nicht im Topf");
}

// ── 9) Fremde Record-Art wählt den Topf nicht frei (944a) ────────────────────
{
  reset();
  // Den Nachweis VOR der Momentaufnahme bauen: `signedRec` legt Identität +
  // Konto-Schlüssel + Beglaubigung ab, das sind erwartete Schlüssel.
  const fremdeArt = await signedRec(founder, "file", fileRec("x1", ORDNER_A));
  const keysVorher = Array.from(store.keys()).sort().join("|");
  const e1 = await applySafe({
    kind: "space-cloud-index", op: "update", space_id: SPACE,
    record_kind: "cal_event", record: fremdeArt, ts: T_LOESCH,
  });
  const e2 = await applySafe({
    kind: "space-cloud-index", op: "remove", space_id: SPACE,
    record_kind: "__proto__", record_id: "f-a", ts: T_LOESCH,
  });
  const e3 = await applySafe({
    kind: "space-cloud-index", op: "remove", space_id: SPACE,
    record_kind: "constructor", record_id: "f-a", ts: T_LOESCH,
  });
  ok(e1 === null && e2 === null && e3 === null, "Fremde Record-Art: bricht die Nachricht nicht ab");
  ok(Array.from(store.keys()).sort().join("|") === keysVorher, "Fremde Record-Art: kein neuer Speicher-Topf");
  ok(!!readSpaceRecord("file", "f-a"), "Fremde Record-Art: eigener Bestand unberührt");
  ok(tombstonedAt("undefined", "f-a") === 0, "Fremde Record-Art: keine Notiz im Müll-Topf");

  // Auch ein Nachweis mit erfundener Record-Art fällt weg.
  const krumm = await proofFrom(founder, { recordId: "f-a", kind: "__proto__" });
  await applySafe(removeMsg(krumm));
  ok(!!readSpaceRecord("file", "f-a"), "Nachweis mit erfundener Record-Art verworfen");
}

// ── 10) Der eigene Geräte-Abgleich bleibt ungefiltert ───────────────────────
{
  store.clear();
  markTombstone("cal_event", "e9", T0 - 1000);
  // `mergeTombstones` OHNE Topf-Liste ist der Weg des Geräte-Abgleichs desselben
  // Nutzers (sync-engine) — dort gehören alle Töpfe demselben Menschen.
  mergeTombstones({ cal_event: { e9: T0 }, tasks: { t9: T0 } });
  ok(tombstonedAt("cal_event", "e9") === T0, "Eigene Geräte: Notiz angehoben");
  ok(tombstonedAt("tasks", "t9") === T0, "Eigene Geräte: fremder Topf weiterhin erlaubt");
  // MIT Topf-Liste bleibt der fremde Topf draußen (die Grenze aus 944a).
  mergeTombstones({ cal_event: { e9: T0 + 5000 }, tasks: { t9: T0 + 5000 } }, ["cal_event"]);
  ok(tombstonedAt("cal_event", "e9") === T0 + 5000, "Topf-Liste: erlaubter Topf kommt durch");
  ok(tombstonedAt("tasks", "t9") === T0, "Topf-Liste: fremder Topf bleibt draußen");
}

if (failed) { console.error(`\nFEHLGESCHLAGEN (${failed})`); process.exit(1); }
console.log("\nAlle Checks bestanden.");
