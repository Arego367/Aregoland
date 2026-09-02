// Aufgabe 1051b + 1051e — SCHREIB-RECHTE im HAUS-WOLKE-INDEX.
//
// Sichert das Deploy-Gate ab. 944b hat das LÖSCHEN im Wolke-Index an einen
// unterschriebenen Nachweis gebunden — das SCHREIBEN blieb ungeprüft: ein
// `add`/`update` und jede Zeile eines Schnappschusses wurde per Last-Write-Wins
// übernommen, ohne zu fragen, wer den Datensatz gemacht hat. Jedes Mitglied
// konnte damit in der Haus-Wolke Einträge anlegen oder fremde überschreiben —
// Name und Speicher-Ort einer fremden Datei umbiegen genügte ein neuerer
// Zeitstempel. Das fällt still aus: der Eintrag sieht heil aus, er zeigt nur
// woandershin.
//
// Geprüft wird der ECHTE Modul-Code (`space-cloud-index-sync.ts`,
// `space-cloud-index-write-signature.ts`, `space-cloud-index-delete-signature.ts`,
// `space-room-cloud.ts`, `space-room-rights-sync.ts`) mit echter Krypto:
//   • Ohne Nachweis passiert nichts; ein Mitglied OHNE „hochladen" im Raum wird
//     abgewiesen, Gründer/Bevollmächtigter/Mitglied MIT dem Häkchen kommen durch.
//   • Der Nachweis hängt am URHEBER, nicht am Überbringer: ein weitergereichter
//     Schnappschuss mit fremden, korrekt unterschriebenen Datensätzen kommt durch.
//   • Der Nachweis deckt den GANZEN Datensatz: abgeschrieben (an einen anderen
//     Eintrag gehängt) oder ein Feld nachträglich verändert → verworfen.
//   • Ein vorausdatierter Datensatz fällt weg (er gewänne sonst jeden LWW für
//     immer und höbe jede spätere Löschung aus).
//   • Bestand bleibt: was lokal schon liegt, bleibt liegen (kein Nachweis nötig).
//   • Ein Schreiben belebt eine berechtigte Löschung nicht wieder.
//   • Haus-Einstellungen nur Verwaltung; ein Lösch-Antrag (DSGVO) darf vom
//     Mitglied selbst kommen, die ENTSCHEIDUNG darüber nur von der Verwaltung.
//   • Verschieben ist ein Schreiben an ZWEI Bereichen — beide müssen erlaubt sein.
//   • Ist der Ordner hier noch unbekannt, wird der Datensatz ZURÜCKGELEGT und
//     nachgezogen, sobald der Ordner da ist — ohne dabei das Raum-Gate zu umgehen.
//
// Dazu 1051e — der ALT-BESTAND. Was vor 1051b entstand, hat keinen Nachweis und
// bekäme von allein auch keinen: für jeden Beitretenden sähe das Haus leer aus.
// Jedes Gerät zeichnet darum seine EIGENEN Alt-Datensätze nach:
//   • Nur eigene (`createdByDeviceId` = eigene Id; Lösch-Antrag nur der eigene,
//     noch offene) — ein fremder wird beim Weiterreichen NIE unterschrieben.
//   • Ein vorhandener Nachweis wird nie ersetzt, `updatedAt` bleibt stehen, und
//     was einen berechtigten Lösch-Vermerk hat, wird nicht beglaubigt.
//   • Nachgezeichnet heißt NICHT berechtigt: das Rechte-Gate beim Empfänger
//     entscheidet unverändert.
//
// Dazu 1600 — der ZEIT-ANKER der Vollmacht. Beide Gates prüften die Vollmacht
// nur zu `at` (dem `updatedAt` bzw. `deleted_at` aus dem Datensatz), und den
// schreibt und unterschreibt der Absender SELBST: ein Ex-Bevollmächtigter
// datierte jeden frischen Eingriff in sein früheres Gültigkeitsfenster zurück
// und gab sich die Erlaubnis damit selbst (S17). Seitdem wird — wie bei
// `verifyRoleGrant`/`verifyRoomRightsGrant` — zu ZWEI Zeitpunkten geprüft:
//   • Widerrufen, abgelaufen oder aus dem Haus entfernt → die Abkürzung um das
//     Raum-Gate herum ist weg, für Schreiben UND Löschen.
//   • Und der Riegel ist nicht zu scharf: die Mitgliedschaft läuft nicht mit der
//     Vollmacht ab. Wer noch Mitglied ist, behält seine Räume mit Häkchen, den
//     raumlosen Bereich und seinen eigenen Lösch-Antrag (DSGVO) — auch verspätet.
// Gemessen gegen 94a9de2f, je 5 Läufe: heil 5/5 grün; zweiter Zeitpunkt wieder
// heraus 5/5 mit 8 rot; an der Vollmacht-Stufe hart abweisen statt durchfallen
// 5/5 mit 2 rot. Auf der Gate-Laufzeit (Node v24.18.0) 3/3 grün, 93 Prüfungen.
//
// Läuft als:  npx tsx tests/space-cloud-index-write-rights.smoke.mjs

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

// Der echte Schreibweg (Abschnitt 9) sendet auch — libsignal gibt es in Node
// nicht, das Modul steigt sauber aus und schreibt eine Warnung samt Stacktrace.
// Erwartet, aber unlesbar im Gate-Log: nur diese eine Meldung wegfiltern.
const realWarn = console.warn;
console.warn = (...args) => {
  if (typeof args[0] === "string" && args[0].startsWith("[space-sync]")) return;
  realWarn(...args);
};

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createRoleDelegation, delegationAllowsAt, CAP_ASSIGN_ROLES, CAP_ASSIGN_ROOM_RIGHTS } =
  await import("../src/app/lib/space-role-signature.ts");
const { createSpaceIndexDeleteProof } =
  await import("../src/app/lib/space-cloud-index-delete-signature.ts");
const { createSpaceIndexWriteProof } =
  await import("../src/app/lib/space-cloud-index-write-signature.ts");
const { markTombstone } = await import("../src/app/lib/device-sync-tombstones.ts");
const {
  applyIncomingSpaceCloudIndex, internalSaveSpaceRecord, readSpaceRecord, readSpaceRecords,
  saveAndBroadcastSpaceRecord, backfillOwnWriteProofs,
} = await import("../src/app/lib/space-cloud-index-sync.ts");

let failed = 0;
function ok(cond, msg) { if (cond) { console.log(`✓ ${msg}`); } else { failed++; console.error(`✗ ${msg}`); } }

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
const uploader = await makeIdentity();  // Mitglied MIT „hochladen" in RAUM_A
const member = await makeIdentity();    // Mitglied OHNE „hochladen"
const outsider = await makeIdentity();  // kein Mitglied des Hauses

const SPACE = "space-1051b";
const RAUM_A = "room-a";
const RAUM_B = "room-b";
const ORDNER_A = "folder-a";        // RAUM_A zugewiesen
const ORDNER_B = "folder-b";        // RAUM_B zugewiesen
const ORDNER_FREI = "folder-frei";  // keinem Raum zugewiesen

// Zeit-Anker der ganzen Prüfung — BEWUSST relativ zur echten Uhr, NIE ein festes
// Kalender-Datum. Zwei Fristen laufen hier gegen `Date.now()` und nehmen kein
// „Jetzt" von außen entgegen:
//   * Lösch-Notizen verfallen nach 180 Tagen (`device-sync-tombstones.ts`) — auf
//     einem festen Datum lebt der gelöschte Eintrag danach wieder auf.
//   * Die Vollmacht (`createRoleDelegation`) läuft nach 30 Tagen ab.
// Ein festes Datum ist damit eine Zeitbombe: sie zündet ohne Code-Änderung und
// legt das Deploy-Gate lahm (so geschehen bei Fehler #81, siehe
// `space-room-rights-signature.smoke.mjs`).
// Elf Tage zurück, weil der späteste Stempel hier `T0 + 10 Tage` ist: der bleibt
// damit einen Tag in der Vergangenheit (FUTURE_TOLERANCE_MS = 5 min), und die bei
// T0 - 48 h ausgestellte Vollmacht ist 13 Tage alt — noch gut die Hälfte ihrer
// 30 Tage übrig. Wer den Abstand ändert, prüft BEIDE Enden nach.
const T0 = Date.now() - 11 * 86_400_000;
const iso = (ms) => new Date(ms).toISOString();
const T_ALT = iso(T0 - 86_400_000);
const T_NEU = iso(T0 + 86_400_000);
// Zeitbomben-Wächter (Fehler #81): die Wege unten messen gegen die ECHTE Uhr, nicht
// gegen T0. Wer T0 wieder auf ein festes Datum setzt, soll HIER mit klarem Namen
// scheitern — statt weiter unten mit vier rätselhaften roten Häkchen.
ok(Date.now() - T0 < 28 * 86_400_000,
  "Zeit-Anker liegt im Vollmacht-Fenster und in der Notiz-Aufbewahrung (T0 muss relativ bleiben)");

await signAs(founder);
const delManage = await createRoleDelegation({
  spaceId: SPACE, delegateDeviceId: manager.deviceId,
  capabilities: [CAP_ASSIGN_ROLES, CAP_ASSIGN_ROOM_RIGHTS], allowTouch: false, now: T0 - 172_800_000,
});
if (!delManage) throw new Error("delegation-setup-failed");

function folderRec(id, parentFolderId = null, updatedAt = T_ALT, name = "Ordner") {
  return {
    spaceId: SPACE, id, parentFolderId, name,
    createdByDeviceId: founder.deviceId, createdAt: T_ALT, updatedAt,
  };
}
function fileRec(id, folderId, updatedAt = T_ALT, name = "Dokument") {
  return {
    spaceId: SPACE, id, folderId, name, mimeType: "text/plain", sizeBytes: 1,
    storageProvider: "p", storageKey: `k/${id}`, createdByDeviceId: founder.deviceId,
    createdAt: T_ALT, mlsEpoch: null, folderKeyId: null, deletableAfter: null,
    recipientDeviceId: null, recipientUserFileId: null, recipientReceivedAt: null,
    deletedAt: null, retentionMode: null, retentionValue: null, updatedAt,
  };
}

/** Frischer Ausgangszustand: Haus + Rechte + Ordner + drei Dateien. */
function reset() {
  store.clear();
  store.set("aregoland_spaces", JSON.stringify([{
    id: SPACE, name: "Testhaus", founderId: founder.deviceId,
    members: [
      { deviceId: founder.deviceId, displayName: "G", role: "founder", roles: ["founder"] },
      { deviceId: manager.deviceId, displayName: "V", role: "admin", roles: ["admin"] },
      { deviceId: uploader.deviceId, displayName: "U", role: "member", roles: ["member"] },
      { deviceId: member.deviceId, displayName: "M", role: "guest", roles: ["guest"] },
    ],
    rooms: [
      { id: RAUM_A, name: "Raum A", cloudFolderId: ORDNER_A },
      { id: RAUM_B, name: "Raum B", cloudFolderId: ORDNER_B },
    ],
    roleDelegations: [delManage],
  }]));
  // Raum-Rechte: nur `uploader` darf in RAUM_A hochladen (lokal vertraute Ablage —
  // beim Empfang sind diese Datensätze seit 898 selbst signiert).
  store.set("aregoland_space_room_rights", JSON.stringify([
    { spaceId: SPACE, id: `${RAUM_A}:${uploader.deviceId}`, updatedAt: T_ALT, roomId: RAUM_A,
      memberDeviceId: uploader.deviceId, canSee: true, canUpload: true, canDelete: true },
    { spaceId: SPACE, id: `${RAUM_A}:${member.deviceId}`, updatedAt: T_ALT, roomId: RAUM_A,
      memberDeviceId: member.deviceId, canSee: true, canUpload: false, canDelete: false },
  ]));
  internalSaveSpaceRecord("folder", folderRec(ORDNER_A));
  internalSaveSpaceRecord("folder", folderRec(ORDNER_B));
  internalSaveSpaceRecord("folder", folderRec(ORDNER_FREI));
  internalSaveSpaceRecord("file", fileRec("f-a", ORDNER_A));
  internalSaveSpaceRecord("file", fileRec("f-b", ORDNER_B));
  internalSaveSpaceRecord("file", fileRec("f-frei", ORDNER_FREI));
}

/** Datensatz mit dem Schreib-Nachweis von `signer`. */
async function signedRec(signer, kind, rec) {
  await signAs(signer);
  const proof = await createSpaceIndexWriteProof({ kind, record: rec });
  if (!proof) throw new Error("write-proof-setup-failed");
  return { ...rec, writeProof: proof };
}

/** Wie der echte Aufrufer (use-inbox-listener): Umschlag = Haus + Absender. */
async function applySafe(message, senderDeviceId = founder.deviceId) {
  try {
    await applyIncomingSpaceCloudIndex(message, { spaceId: SPACE, senderDeviceId });
    return null;
  } catch (e) { return e; }
}
const updateMsg = (kind, record) => ({
  kind: "space-cloud-index", op: "update", space_id: SPACE,
  record_kind: kind, record, ts: T_NEU,
});
const snapshotMsg = (extra) => ({
  kind: "space-cloud-index", op: "snapshot", space_id: SPACE,
  records: {}, tombstones: {}, deletions: [], ts: T_NEU, ...extra,
});

// ── 1) Ohne Nachweis / ohne Recht passiert nichts ───────────────────────────
{
  reset();
  await applySafe(updateMsg("file", fileRec("f-a", ORDNER_A, T_NEU, "gekapert")));
  ok(readSpaceRecord("file", "f-a")?.name === "Dokument", "Ohne Nachweis: Datensatz verworfen");
  await applySafe(updateMsg("file", fileRec("f-neu", ORDNER_A, T_NEU)));
  ok(readSpaceRecord("file", "f-neu") === undefined, "Ohne Nachweis: kein neuer Eintrag");

  await applySafe(updateMsg("file", await signedRec(member, "file", fileRec("f-a", ORDNER_A, T_NEU, "gekapert"))));
  ok(readSpaceRecord("file", "f-a")?.name === "Dokument", "Mitglied ohne „hochladen“: verworfen");

  await applySafe(updateMsg("file", await signedRec(outsider, "file", fileRec("f-a", ORDNER_A, T_NEU, "gekapert"))));
  ok(readSpaceRecord("file", "f-a")?.name === "Dokument", "Nicht-Mitglied als Urheber: verworfen");
}

// ── 2) Wer darf, kommt durch ────────────────────────────────────────────────
{
  reset();
  await applySafe(updateMsg("file", await signedRec(uploader, "file", fileRec("f-a", ORDNER_A, T_NEU, "Von U"))));
  ok(readSpaceRecord("file", "f-a")?.name === "Von U", "Mitglied MIT „hochladen“: kommt durch");

  await applySafe(updateMsg("file", await signedRec(founder, "file", fileRec("f-b", ORDNER_B, T_NEU, "Von G"))));
  ok(readSpaceRecord("file", "f-b")?.name === "Von G", "Gründer: kommt durch");

  await applySafe(updateMsg("file", await signedRec(manager, "file", fileRec("f-b", ORDNER_B, iso(T0 + 90_000_000), "Von V"))));
  ok(readSpaceRecord("file", "f-b")?.name === "Von V", "Bevollmächtigter: kommt durch");

  // Ordner ohne Raum-Zuordnung: kein Raum-Gate (wie an der Brücke, `no-room`).
  await applySafe(updateMsg("file", await signedRec(member, "file", fileRec("f-frei", ORDNER_FREI, T_NEU, "Frei"))));
  ok(readSpaceRecord("file", "f-frei")?.name === "Frei", "Ohne Raum-Zuordnung: jedes Mitglied darf");

  // Neuer Ordner unter dem Raum-Ordner: das Raum-Gate greift auch dort.
  reset();
  await applySafe(updateMsg("folder", await signedRec(member, "folder", folderRec("neu-1", ORDNER_A, T_NEU))));
  ok(readSpaceRecord("folder", "neu-1") === undefined, "Neuer Unter-Ordner im Raum: ohne Recht verworfen");
  await applySafe(updateMsg("folder", await signedRec(uploader, "folder", folderRec("neu-1", ORDNER_A, T_NEU))));
  ok(!!readSpaceRecord("folder", "neu-1"), "Neuer Unter-Ordner im Raum: mit Recht angelegt");
}

// ── 3) Der Nachweis hängt am URHEBER, nicht am Überbringer ──────────────────
{
  reset();
  // Ein Mitglied OHNE Rechte reicht den Schnappschuss weiter (genau der
  // Catch-up-Fall: jedes online erreichbare Mitglied antwortet). Die Datensätze
  // darin sind von Berechtigten unterschrieben — sie müssen durchkommen.
  const vonU = await signedRec(uploader, "file", fileRec("f-a", ORDNER_A, T_NEU, "Von U"));
  const vonG = await signedRec(founder, "file", fileRec("f-b", ORDNER_B, T_NEU, "Von G"));
  await applySafe(snapshotMsg({ records: { file: [vonU, vonG] } }), member.deviceId);
  ok(readSpaceRecord("file", "f-a")?.name === "Von U", "Weitergereicht: fremder Nachweis des Urhebers zählt");
  ok(readSpaceRecord("file", "f-b")?.name === "Von G", "Weitergereicht: zweiter Urheber ebenso");

  // Der Überbringer kann dabei nichts EIGENES unterschieben.
  await applySafe(snapshotMsg({
    records: { file: [await signedRec(member, "file", fileRec("f-a", ORDNER_A, iso(T0 + 90_000_000), "gekapert"))] },
  }), member.deviceId);
  ok(readSpaceRecord("file", "f-a")?.name === "Von U", "Weitergereicht: eigener Datensatz ohne Recht fällt weg");
}

// ── 4) Der Nachweis deckt den GANZEN Datensatz ──────────────────────────────
{
  reset();
  const echt = await signedRec(uploader, "file", fileRec("f-a", ORDNER_A, T_NEU, "Echt"));

  // Abgeschrieben: derselbe Nachweis an einen anderen Eintrag gehängt.
  await applySafe(updateMsg("file", { ...fileRec("f-b", ORDNER_B, T_NEU, "gekapert"), writeProof: echt.writeProof }));
  ok(readSpaceRecord("file", "f-b")?.name === "Dokument", "Abgeschriebener Nachweis (anderer Eintrag) verworfen");

  // Feld nachträglich verändert (Name + Speicher-Ort — genau der Angriff).
  await applySafe(updateMsg("file", { ...echt, name: "verbogen", storageKey: "k/fremd" }));
  ok(readSpaceRecord("file", "f-a")?.name === "Dokument", "Verändertes Feld: Nachweis passt nicht mehr");

  // Unverändert kommt derselbe Datensatz durch (Gegenprobe zur Bindung).
  await applySafe(updateMsg("file", echt));
  ok(readSpaceRecord("file", "f-a")?.name === "Echt", "Unverändert: Nachweis trägt");

  // Untergeschobener Unterzeichner (Gründer-Id auf fremden Nachweis).
  reset();
  await applySafe(updateMsg("file", {
    ...echt, writeProof: { ...echt.writeProof, signer_id: founder.deviceId },
  }));
  ok(readSpaceRecord("file", "f-a")?.name === "Dokument", "Untergeschobener Unterzeichner verworfen");

  // Vorausdatiert: gewänne sonst jeden LWW für immer.
  reset();
  const zukunft = await signedRec(founder, "file", fileRec("f-a", ORDNER_A, iso(Date.now() + 3 * 60 * 60 * 1000), "Zukunft"));
  await applySafe(updateMsg("file", zukunft));
  ok(readSpaceRecord("file", "f-a")?.name === "Dokument", "Vorausdatierter Datensatz verworfen");
}

// ── 5) Bestand bleibt + kein Wiederbeleben ──────────────────────────────────
{
  reset();
  // Lokal liegende Datensätze haben keinen Nachweis — sie bleiben unangetastet,
  // egal was hereinkommt.
  await applySafe(snapshotMsg({ records: { file: [fileRec("f-a", ORDNER_A, T_NEU, "ohne Nachweis")] } }));
  ok(readSpaceRecords("file", SPACE).length === 3, "Bestand: lokale Datensätze bleiben liegen");
  ok(readSpaceRecord("file", "f-a")?.name === "Dokument", "Bestand: unverändert");

  // Berechtigte Löschung, danach ein Schreiben mit ÄLTEREM Stand.
  await signAs(uploader);
  const del = await createSpaceIndexDeleteProof({
    spaceId: SPACE, kind: "file", recordId: "f-a", roomId: RAUM_A, deletedAt: iso(T0 + 2 * 86_400_000),
  });
  if (!del) throw new Error("delete-proof-setup-failed");
  await applySafe({
    kind: "space-cloud-index", op: "remove", space_id: SPACE,
    record_kind: "file", record_id: "f-a", deletion: del, ts: del.deleted_at,
  }, uploader.deviceId);
  ok(readSpaceRecord("file", "f-a") === undefined, "Löschung greift (Vorbedingung)");

  await applySafe(updateMsg("file", await signedRec(uploader, "file", fileRec("f-a", ORDNER_A, T_NEU, "zurück"))));
  ok(readSpaceRecord("file", "f-a") === undefined, "Schreiben belebt die Löschung nicht wieder");

  // Eine nachweislich NEUERE Anlage darf (legitimes Wieder-Anlegen).
  await applySafe(updateMsg("file", await signedRec(uploader, "file", fileRec("f-a", ORDNER_A, iso(T0 + 3 * 86_400_000), "neu angelegt"))));
  ok(readSpaceRecord("file", "f-a")?.name === "neu angelegt", "Neuere Wieder-Anlage kommt durch");
}

// ── 6) Verwaltungs-Sachen: Einstellungen + Lösch-Antrag ─────────────────────
{
  reset();
  const settings = (updatedAt) => ({
    spaceId: SPACE, id: SPACE, updatedAt, defaultRetentionMode: "days", defaultRetentionValue: 7,
  });
  await applySafe(updateMsg("settings", await signedRec(uploader, "settings", settings(T_NEU))));
  ok(readSpaceRecord("settings", SPACE) === undefined, "Haus-Einstellung: Mitglied darf nicht");
  await applySafe(updateMsg("settings", await signedRec(founder, "settings", settings(T_NEU))));
  ok(readSpaceRecord("settings", SPACE)?.defaultRetentionValue === 7, "Haus-Einstellung: Gründer darf");

  // Lösch-Antrag (DSGVO): das Mitglied ohne jedes Recht darf SEINEN Antrag stellen.
  const antrag = (by, status, updatedAt) => ({
    spaceId: SPACE, id: "req-1", updatedAt, spaceFileId: "f-a",
    requestedByDeviceId: by, reason: "bitte löschen", status,
    decidedByDeviceId: status === "pending" ? "" : founder.deviceId,
    decidedAt: status === "pending" ? "" : updatedAt, decidedReason: "", createdAt: T_ALT,
  });
  await applySafe(updateMsg("fileDeleteRequest", await signedRec(member, "fileDeleteRequest", antrag(member.deviceId, "pending", T_NEU))));
  ok(readSpaceRecord("fileDeleteRequest", "req-1")?.status === "pending", "Lösch-Antrag: eigener Antrag kommt durch");

  // Aber nicht die Entscheidung darüber.
  await applySafe(updateMsg("fileDeleteRequest", await signedRec(member, "fileDeleteRequest", antrag(member.deviceId, "accepted", iso(T0 + 2 * 86_400_000)))));
  ok(readSpaceRecord("fileDeleteRequest", "req-1")?.status === "pending", "Lösch-Antrag: Mitglied entscheidet nicht selbst");

  await applySafe(updateMsg("fileDeleteRequest", await signedRec(founder, "fileDeleteRequest", antrag(member.deviceId, "accepted", iso(T0 + 3 * 86_400_000)))));
  ok(readSpaceRecord("fileDeleteRequest", "req-1")?.status === "accepted", "Lösch-Antrag: Verwaltung entscheidet");

  // 1534 — DER RIEGEL: die Entscheidung hält. Bis hierher las das Schreib-Gate
  // das `status`-Feld des EINGEHENDEN Datensatzes; der Antragsteller schickte
  // seinen Antrag mit neuerem Stempel und `pending` erneut, gewann den
  // LWW-Vergleich und die Entscheidung war weg — samt Nachweis, wer entschieden
  // hatte, und beliebig oft wiederholbar (gemessen 1505d). Geprüft wird beides:
  // der Status UND der Nachweis, denn ein zurückgedrehter Status ohne Nachweis
  // ist genau der Schaden.
  await applySafe(updateMsg("fileDeleteRequest", await signedRec(member, "fileDeleteRequest", antrag(member.deviceId, "pending", iso(T0 + 4 * 86_400_000)))));
  ok(readSpaceRecord("fileDeleteRequest", "req-1")?.status === "accepted",
    "Lösch-Antrag: Antragsteller dreht die Entscheidung nicht zurück");
  ok(readSpaceRecord("fileDeleteRequest", "req-1")?.decidedByDeviceId === founder.deviceId,
    "Lösch-Antrag: der Nachweis der Entscheidung bleibt stehen");

  // Dasselbe nach einer ABLEHNUNG — der Fall, in dem das Mitglied ein Motiv hat.
  await applySafe(updateMsg("fileDeleteRequest", await signedRec(founder, "fileDeleteRequest", { ...antrag(member.deviceId, "rejected", iso(T0 + 5 * 86_400_000)), decidedReason: "nein" })));
  ok(readSpaceRecord("fileDeleteRequest", "req-1")?.status === "rejected", "Lösch-Antrag: Ablehnung greift (Vorbedingung)");
  await applySafe(updateMsg("fileDeleteRequest", await signedRec(member, "fileDeleteRequest", antrag(member.deviceId, "pending", iso(T0 + 6 * 86_400_000)))));
  ok(readSpaceRecord("fileDeleteRequest", "req-1")?.status === "rejected",
    "Lösch-Antrag: auch eine Ablehnung dreht er nicht zurück");
  ok(readSpaceRecord("fileDeleteRequest", "req-1")?.decidedReason === "nein",
    "Lösch-Antrag: der Grund der Ablehnung bleibt stehen");

  // Und der Riegel sperrt den DSGVO-Weg nicht zu: nach der Ablehnung darf das
  // Mitglied ERNEUT fragen — ein neuer Antrag trägt eine neue Id
  // (`crypto.randomUUID` in `createSpaceCloudFileDeleteRequest`) und trifft hier
  // auf keinen abgelegten Stand. Ohne diese Zeile wäre ein zu scharfer Riegel
  // nicht von einem richtigen zu unterscheiden — und zu scharf wäre schlimmer
  // als der Befund.
  await applySafe(updateMsg("fileDeleteRequest", await signedRec(member, "fileDeleteRequest", {
    ...antrag(member.deviceId, "pending", iso(T0 + 6 * 86_400_000)), id: "req-neu",
  })));
  ok(readSpaceRecord("fileDeleteRequest", "req-neu")?.status === "pending",
    "Lösch-Antrag: nach der Ablehnung darf er neu fragen (DSGVO bleibt offen)");

  // Der legitime Offline-Nachlauf hält ebenfalls: sein eigener, noch OFFENER
  // Antrag darf erneut verteilt werden.
  await applySafe(updateMsg("fileDeleteRequest", await signedRec(member, "fileDeleteRequest", {
    ...antrag(member.deviceId, "pending", iso(T0 + 7 * 86_400_000)), id: "req-neu", reason: "nochmal",
  })));
  ok(readSpaceRecord("fileDeleteRequest", "req-neu")?.reason === "nochmal",
    "Lösch-Antrag: der eigene offene Antrag darf erneut verteilt werden");

  // Ein fremder Antrag im Namen eines anderen geht nicht.
  await applySafe(updateMsg("fileDeleteRequest", await signedRec(member, "fileDeleteRequest", {
    ...antrag(uploader.deviceId, "pending", T_NEU), id: "req-2",
  })));
  ok(readSpaceRecord("fileDeleteRequest", "req-2") === undefined, "Lösch-Antrag: nicht im fremden Namen");
}

// ── 6b) 1534 — der Nachweis lässt sich auch nicht WEGRÄUMEN ─────────────────
//
// Das Schreib-Gate nebenan liefe ins Leere, wenn der Antragsteller den
// entschiedenen Datensatz stattdessen löschen dürfte. Zwei Wege standen offen,
// beide gemessen: die Datei im raumlosen Bereich (dort greift kein Raum-Gate)
// und eine hier UNBEKANNTE Antrag-Id (die löst keinen Raum auf — die eigene
// kennt der Antragsteller aber, das genügte als Vorsperre gegen die
// Entscheidung, die gleich eintrifft).
{
  reset();
  const antragFrei = (status, updatedAt) => ({
    spaceId: SPACE, id: "req-frei", updatedAt, spaceFileId: "f-frei",
    requestedByDeviceId: member.deviceId, reason: "bitte löschen", status,
    decidedByDeviceId: status === "pending" ? "" : founder.deviceId,
    decidedAt: status === "pending" ? "" : updatedAt, decidedReason: "", createdAt: T_ALT,
  });
  await applySafe(updateMsg("fileDeleteRequest", await signedRec(founder, "fileDeleteRequest", antragFrei("rejected", T_NEU))));
  ok(readSpaceRecord("fileDeleteRequest", "req-frei")?.status === "rejected",
    "Wegräumen: entschiedener Antrag liegt (Vorbedingung)");

  const rm = async (recordId, deletedAt = iso(T0 + 4 * 86_400_000)) => {
    await signAs(member);
    const del = await createSpaceIndexDeleteProof({
      spaceId: SPACE, kind: "fileDeleteRequest", recordId, roomId: null, deletedAt,
    });
    if (!del) throw new Error("delete-proof-setup-failed");
    await applySafe({
      kind: "space-cloud-index", op: "remove", space_id: SPACE,
      record_kind: "fileDeleteRequest", record_id: recordId, deletion: del, ts: del.deleted_at,
    }, member.deviceId);
  };

  await rm("req-frei");
  ok(readSpaceRecord("fileDeleteRequest", "req-frei")?.decidedByDeviceId === founder.deviceId,
    "Wegräumen: raumloser Bereich schützt den Antragsteller nicht");

  // Vorsperre auf eine hier unbekannte Id: danach muss die echte Entscheidung
  // noch ankommen können. Die Lösch-Notiz ist es, die das sonst verhindert —
  // und sie muss dafür NEUER sein als der Datensatz, den sie verdeckt (ein
  // älterer verliert ohnehin, „nachweislich neuere Wieder-Anlage" in 5). Genau
  // so sieht der echte Fall aus: der Verwalter entscheidet, das Mitglied löscht
  // kurz danach, und auf dem Gerät eines Dritten, das beides erst beim
  // Nachholen sieht, gewinnt die jüngere Lösch-Notiz.
  await rm("req-vorsperre", iso(T0 + 6 * 86_400_000));
  await applySafe(updateMsg("fileDeleteRequest", await signedRec(founder, "fileDeleteRequest", {
    ...antragFrei("rejected", iso(T0 + 5 * 86_400_000)), id: "req-vorsperre",
  })));
  ok(readSpaceRecord("fileDeleteRequest", "req-vorsperre")?.status === "rejected",
    "Wegräumen: keine Vorsperre auf eine unbekannte Antrag-Id");

  // Gegenprobe: die Verwaltung kommt weiterhin durch — sonst prüfte der Riegel
  // oben nur, dass gar nichts mehr geht.
  await signAs(founder);
  const delG = await createSpaceIndexDeleteProof({
    spaceId: SPACE, kind: "fileDeleteRequest", recordId: "req-frei", roomId: null,
    deletedAt: iso(T0 + 6 * 86_400_000),
  });
  if (!delG) throw new Error("delete-proof-setup-failed");
  await applySafe({
    kind: "space-cloud-index", op: "remove", space_id: SPACE,
    record_kind: "fileDeleteRequest", record_id: "req-frei", deletion: delG, ts: delG.deleted_at,
  }, founder.deviceId);
  ok(readSpaceRecord("fileDeleteRequest", "req-frei") === undefined,
    "Wegräumen: die Verwaltung darf weiterhin");
}

// ── 7) Verschieben ist ein Schreiben an ZWEI Bereichen ──────────────────────
{
  reset();
  // `uploader` darf nur in RAUM_A. Herausschieben nach RAUM_B: nein.
  await applySafe(updateMsg("file", await signedRec(uploader, "file", fileRec("f-a", ORDNER_B, T_NEU))));
  ok(readSpaceRecord("file", "f-a")?.folderId === ORDNER_A, "Verschieben in fremden Raum: verworfen");

  // Aus RAUM_B heraus (dort hat er nichts zu suchen) ebenfalls nicht.
  await applySafe(updateMsg("file", await signedRec(uploader, "file", fileRec("f-b", ORDNER_A, T_NEU))));
  ok(readSpaceRecord("file", "f-b")?.folderId === ORDNER_B, "Verschieben aus fremdem Raum: verworfen");

  // In den raumlosen Bereich darf er (beide Seiten erlaubt).
  await applySafe(updateMsg("file", await signedRec(uploader, "file", fileRec("f-a", ORDNER_FREI, T_NEU))));
  ok(readSpaceRecord("file", "f-a")?.folderId === ORDNER_FREI, "Verschieben in den raumlosen Bereich: erlaubt");

  // Der Raum-Ordner selbst hängt an der Wurzel — sein Bereich ist trotzdem SEIN
  // Raum, nicht der raumlose Eltern-Platz.
  await applySafe(updateMsg("folder", await signedRec(member, "folder", folderRec(ORDNER_B, null, T_NEU, "umbenannt"))));
  ok(readSpaceRecord("folder", ORDNER_B)?.name === "Ordner", "Raum-Ordner: ohne Recht nicht umbenennbar");

  // Auch wenn wir seinen Ordner-Datensatz noch gar nicht haben (die Zuordnung
  // Raum→Ordner kommt aus dem Haus-Sync, nicht aus dem Index).
  const ohneOrdnerA = JSON.parse(localStorage.getItem("aregoland_space_index_folders") ?? "[]")
    .filter((r) => r.id !== ORDNER_A);
  localStorage.setItem("aregoland_space_index_folders", JSON.stringify(ohneOrdnerA));
  await applySafe(updateMsg("folder", await signedRec(member, "folder", folderRec(ORDNER_A, null, T_NEU, "gekapert"))));
  ok(readSpaceRecord("folder", ORDNER_A) === undefined, "Raum-Ordner ohne lokalen Datensatz: nicht anlegbar");
  await applySafe(updateMsg("folder", await signedRec(uploader, "folder", folderRec(ORDNER_A, null, T_NEU, "Raum A"))));
  ok(readSpaceRecord("folder", ORDNER_A)?.name === "Raum A", "Raum-Ordner ohne lokalen Datensatz: Berechtigter legt an");
}

// ── 8) Unbekannter Ordner: zurücklegen statt raten ──────────────────────────
{
  reset();
  // Eine Datei in einem Ordner, den wir hier noch nicht haben. Sie darf weder
  // still durchrutschen (der Ordner könnte in einem Raum hängen) noch verloren
  // gehen — sie wird zurückgelegt und erneut geprüft, sobald der Ordner da ist.
  await applySafe(updateMsg("file", await signedRec(uploader, "file", fileRec("f-spaet", "ordner-spaet", T_NEU))));
  ok(readSpaceRecord("file", "f-spaet") === undefined, "Unbekannter Ordner: noch nicht übernommen");

  await applySafe(updateMsg("folder", await signedRec(uploader, "folder", folderRec("ordner-spaet", ORDNER_A, T_NEU))));
  ok(!!readSpaceRecord("folder", "ordner-spaet"), "Nachzügler-Ordner: angelegt");
  ok(readSpaceRecord("file", "f-spaet")?.folderId === "ordner-spaet",
    "Unbekannter Ordner: Datei wird nachgezogen, sobald er da ist");

  // Und dasselbe von jemandem OHNE Recht in dem Raum, in dem der Ordner landet:
  // die Datei bleibt auch nach dem Nachziehen draußen (kein Weg am Gate vorbei).
  reset();
  await applySafe(updateMsg("file", await signedRec(member, "file", fileRec("f-schmuggel", "ordner-spaet2", T_NEU))));
  await applySafe(updateMsg("folder", await signedRec(uploader, "folder", folderRec("ordner-spaet2", ORDNER_A, T_NEU))));
  ok(!!readSpaceRecord("folder", "ordner-spaet2"), "Nachzügler-Ordner (2): angelegt");
  ok(readSpaceRecord("file", "f-schmuggel") === undefined,
    "Unbekannter Ordner: kein Weg am Raum-Gate vorbei");
}

// ── 9) Rundlauf: was der ECHTE Schreibweg ausstellt, trägt beim Empfänger ───
{
  reset();
  await signAs(uploader);
  // Der echte Weg aus `space-cloud-api`: lokal speichern + Nachweis ausstellen +
  // senden. Ohne diesen Rundlauf prüfte der Test nur seine eigenen Nachweise —
  // ein Auseinanderlaufen von Ausstellen und Prüfen (Feld-Reihenfolge, ein Feld,
  // das beim JSON-Weg wegfällt) fiele erst im Betrieb auf.
  saveAndBroadcastSpaceRecord("file", fileRec("f-rt", ORDNER_A, T_NEU, "Rundlauf"), "add");
  let stored = null;
  for (let i = 0; i < 200 && !stored?.writeProof; i++) {
    await new Promise((r) => setTimeout(r, 5));
    stored = readSpaceRecord("file", "f-rt");
  }
  ok(!!stored?.writeProof, "Rundlauf: der Schreibweg heftet den Nachweis an den Datensatz");
  ok(stored?.writeProof?.signer_id === uploader.deviceId, "Rundlauf: Nachweis vom richtigen Urheber");

  // Über den Draht: JSON hin und zurück, dann bei einem anderen Gerät ankommen.
  const vomDraht = JSON.parse(JSON.stringify(stored));
  const rohne = JSON.parse(localStorage.getItem("aregoland_space_index_files") ?? "[]")
    .filter((r) => r.id !== "f-rt");
  localStorage.setItem("aregoland_space_index_files", JSON.stringify(rohne));
  ok(readSpaceRecord("file", "f-rt") === undefined, "Rundlauf: lokal entfernt (Vorbedingung)");

  await applySafe(updateMsg("file", vomDraht), uploader.deviceId);
  ok(readSpaceRecord("file", "f-rt")?.name === "Rundlauf", "Rundlauf: Nachweis trägt nach JSON hin und zurück");

  // Und die Bindung an den Inhalt hält auch für den echten Nachweis.
  await applySafe(updateMsg("file", { ...vomDraht, storageKey: "k/fremd", updatedAt: iso(T0 + 3 * 86_400_000) }));
  ok(readSpaceRecord("file", "f-rt")?.storageKey === "k/f-rt", "Rundlauf: verbogener Speicher-Ort fällt weg");
}

// ── 10) Alt-Bestand nachzeichnen (1051e) ────────────────────────────────────
{
  reset();
  await signAs(uploader);   // ICH bin `uploader`
  const eigen = (rec) => ({ ...rec, createdByDeviceId: uploader.deviceId });

  internalSaveSpaceRecord("file", eigen(fileRec("alt-eigen", ORDNER_A, T_ALT, "Alt")));
  internalSaveSpaceRecord("file", fileRec("alt-fremd", ORDNER_A));           // vom Gründer
  internalSaveSpaceRecord("folder", eigen(folderRec("alt-ordner", ORDNER_A)));
  internalSaveSpaceRecord("file", eigen(fileRec("alt-geloescht", ORDNER_A)));
  internalSaveSpaceRecord("fileTag", { spaceId: SPACE, id: "alt-eigen:wichtig", updatedAt: T_ALT, fileId: "alt-eigen", tag: "wichtig" });
  internalSaveSpaceRecord("fileDeleteRequest", {
    spaceId: SPACE, id: "alt-req", updatedAt: T_ALT, spaceFileId: "f-a",
    requestedByDeviceId: uploader.deviceId, reason: "alt", status: "pending",
    decidedByDeviceId: "", decidedAt: "", decidedReason: "", createdAt: T_ALT,
  });
  // Ein Lösch-Antrag von mir, über den die Verwaltung schon entschieden hat: der
  // Stand stammt dann von IHR, nicht von mir — nicht nachzuzeichnen.
  internalSaveSpaceRecord("fileDeleteRequest", {
    spaceId: SPACE, id: "alt-req-entschieden", updatedAt: T_ALT, spaceFileId: "f-b",
    requestedByDeviceId: uploader.deviceId, reason: "alt", status: "accepted",
    decidedByDeviceId: founder.deviceId, decidedAt: T_ALT, decidedReason: "", createdAt: T_ALT,
  });
  // Ein eigener Datensatz, der schon einen Nachweis trägt — der bleibt, wie er ist.
  const schonBelegt = await signedRec(founder, "file", eigen(fileRec("alt-belegt", ORDNER_A)));
  internalSaveSpaceRecord("file", schonBelegt);
  await signAs(uploader);
  // Und einer, der berechtigt gelöscht ist (die Notiz trägt seit 1051a das Haus).
  markTombstone("spaceidx_file", `${SPACE}:alt-geloescht`, T0 + 10 * 86_400_000);

  const gezeichnet = await backfillOwnWriteProofs(SPACE);
  ok(gezeichnet === 3, `Nachzeichnen: genau die eigenen offenen Datensätze (${gezeichnet})`);
  ok(!!readSpaceRecord("file", "alt-eigen")?.writeProof, "Nachzeichnen: eigene Datei bekommt den Nachweis");
  ok(!!readSpaceRecord("folder", "alt-ordner")?.writeProof, "Nachzeichnen: eigener Ordner ebenso");
  ok(!!readSpaceRecord("fileDeleteRequest", "alt-req")?.writeProof, "Nachzeichnen: eigener offener Lösch-Antrag ebenso");
  ok(readSpaceRecord("file", "alt-eigen")?.updatedAt === T_ALT, "Nachzeichnen: `updatedAt` bleibt unverändert");
  ok(readSpaceRecord("file", "alt-fremd")?.writeProof === undefined, "Nachzeichnen: fremder Datensatz wird NICHT unterschrieben");
  ok(readSpaceRecord("file", "alt-geloescht")?.writeProof === undefined, "Nachzeichnen: gelöschter Eintrag bleibt unbeglaubigt");
  ok(readSpaceRecord("fileTag", "alt-eigen:wichtig")?.writeProof === undefined, "Nachzeichnen: ohne belegten Urheber nichts (Schlagwort)");
  ok(readSpaceRecord("fileDeleteRequest", "alt-req-entschieden")?.writeProof === undefined,
    "Nachzeichnen: entschiedener Lösch-Antrag stammt von der Verwaltung, nicht von mir");
  ok(readSpaceRecord("file", "alt-belegt")?.writeProof?.signer_id === founder.deviceId,
    "Nachzeichnen: vorhandener Nachweis wird nie ersetzt");
  ok(await backfillOwnWriteProofs(SPACE) === 0, "Nachzeichnen: zweiter Durchlauf hat nichts mehr zu tun");

  // Beim Beitretenden ankommen: Datensatz über den Draht, lokal weg, wieder rein.
  const raus = (id) => {
    const rest = JSON.parse(localStorage.getItem("aregoland_space_index_files") ?? "[]").filter((r) => r.id !== id);
    localStorage.setItem("aregoland_space_index_files", JSON.stringify(rest));
  };
  const vomDraht = JSON.parse(JSON.stringify(readSpaceRecord("file", "alt-eigen")));
  const fremdVomDraht = JSON.parse(JSON.stringify(readSpaceRecord("file", "alt-fremd")));
  raus("alt-eigen"); raus("alt-fremd");
  await applySafe(updateMsg("file", vomDraht), uploader.deviceId);
  ok(readSpaceRecord("file", "alt-eigen")?.name === "Alt", "Nachgezeichnet: kommt beim Beitretenden an");
  await applySafe(updateMsg("file", fremdVomDraht), uploader.deviceId);
  ok(readSpaceRecord("file", "alt-fremd") === undefined, "Weitergereicht ohne Nachweis: kommt weiterhin nicht an");

  // Der gelöschte Eintrag kommt auch mit einem frisch gebauten, gültigen Nachweis
  // nicht zurück — die Lösch-Notiz aus 944 bleibt stärker. (Lokal liegt er noch:
  // „Bestand bleibt" gilt auch für ihn, bis ein Schnappschuss aufräumt.)
  const trotzdem = await signedRec(uploader, "file", eigen(fileRec("alt-geloescht", ORDNER_A)));
  await signAs(uploader);
  raus("alt-geloescht");
  await applySafe(updateMsg("file", trotzdem), uploader.deviceId);
  ok(readSpaceRecord("file", "alt-geloescht") === undefined, "Nachgezeichnet: berechtigte Löschung bleibt stärker");
}

// ── 11) Nachgezeichnet heißt nicht berechtigt ───────────────────────────────
{
  reset();
  await signAs(member);   // ICH bin `member` — kein „hochladen" in RAUM_A
  internalSaveSpaceRecord("file", {
    ...fileRec("alt-ohne-recht", ORDNER_A, T_ALT, "Alt"), createdByDeviceId: member.deviceId,
  });
  ok(await backfillOwnWriteProofs(SPACE) === 1, "Ohne Recht: der eigene Alt-Datensatz wird trotzdem gezeichnet");

  const vomDraht = JSON.parse(JSON.stringify(readSpaceRecord("file", "alt-ohne-recht")));
  const rest = JSON.parse(localStorage.getItem("aregoland_space_index_files") ?? "[]")
    .filter((r) => r.id !== "alt-ohne-recht");
  localStorage.setItem("aregoland_space_index_files", JSON.stringify(rest));
  await applySafe(updateMsg("file", vomDraht), member.deviceId);
  ok(readSpaceRecord("file", "alt-ohne-recht") === undefined,
    "Ohne Recht: der Empfänger nimmt ihn auch nachgezeichnet nicht");
}

// ── 12) 1600 — der Zeit-Anker der Vollmacht ─────────────────────────────────
//
// `at` kommt aus dem Datensatz, den der Absender selbst unterschreibt. Ohne
// einen zweiten Blick auf das JETZT kam ein Ex-Bevollmächtigter durch den
// echten Empfangsweg und konnte: die haus-weite Aufbewahrung setzen, fremde
// Dateien in Räumen ohne Häkchen überschreiben und löschen, fremde Lösch-
// Anträge entscheiden — und per Lösch-Notiz auf eine hier noch unbekannte Id
// sogar den echten Datensatz des GRÜNDERS draußen halten.
//
// Der Bestandsschutz (`grandfathered` bei den Nachweis-Prüfungen nebenan)
// braucht hier kein Feld: durch diese Gates läuft NUR Eingehendes. Was lokal
// liegt, wird nie erneut gefragt — Abschnitt 5 misst das.
{
  const D = 86_400_000;
  // Eigene Zeit-Achse dieses Abschnitts, alles relativ zu T0 (das seinerseits
  // relativ zur echten Uhr liegt — siehe Zeitbomben-Wächter oben):
  //
  //   T_ALT (=T0-1d, der Bestand aus `reset()`)
  //     ‖ Vollmacht T0 … Widerruf T0+4d   → Rückdatierung T0+2d
  //     ‖ abgelaufene Vollmacht T0-27d (+30 Tage TTL, endet T0+3d) → T0+1d
  //     ‖ JETZT T0+10d (spätester Stempel der Datei)
  //
  // Beide Rückdatierungen müssen IM jeweiligen Fenster liegen UND neuer sein als
  // der Bestand. Der zweite Teil ist die Falle: `internalSaveSpaceRecord` setzt
  // selbst LWW durch (`ts(alt.updatedAt) >= ts(neu.updatedAt)` → verworfen). Ein
  // zu alter Stempel scheiterte also schon dort, das Gate käme nie dran, und
  // jede Zeile hier wäre grün, ohne irgendetwas zu messen.
  const BACK_WIDERRUFEN = iso(T0 + 2 * D);
  const BACK_ABGELAUFEN = iso(T0 + 1 * D);
  const JETZT = iso(T0 + 10 * D);

  const exmgr = await makeIdentity();   // Vollmacht WIDERRUFEN, noch Mitglied
  const expmgr = await makeIdentity();  // Vollmacht ABGELAUFEN, noch Mitglied
  const gone = await makeIdentity();    // widerrufen UND aus dem Haus entfernt

  await signAs(founder);
  const mk = (delegate, caps, now, ttlDays) => createRoleDelegation({
    spaceId: SPACE, delegateDeviceId: delegate, capabilities: caps, allowTouch: false, now, ttlDays,
  });
  const delEx = await mk(exmgr.deviceId, [CAP_ASSIGN_ROLES, CAP_ASSIGN_ROOM_RIGHTS], T0);
  const delExWiderruf = await mk(exmgr.deviceId, [], T0 + 4 * D);
  const delAbg = await mk(expmgr.deviceId, [CAP_ASSIGN_ROLES, CAP_ASSIGN_ROOM_RIGHTS], T0 - 27 * D);
  const delGone = await mk(gone.deviceId, [CAP_ASSIGN_ROOM_RIGHTS], T0);
  const delGoneWiderruf = await mk(gone.deviceId, [], T0 + 4 * D);
  const alleDel = [delEx, delExWiderruf, delAbg, delGone, delGoneWiderruf];
  if (alleDel.some((d) => !d)) throw new Error("delegation-setup-failed");

  // VORBEDINGUNG, direkt am Vollmacht-Rechner abgelesen statt aus dem Datum
  // erschlossen: ohne diese vier Zeilen könnte der ganze Abschnitt grün sein,
  // weil er die Angriffslage gar nicht erst herstellt.
  const proben = [delEx, delExWiderruf].concat([]);
  ok(delegationAllowsAt(proben, exmgr.deviceId, Date.parse(BACK_WIDERRUFEN), CAP_ASSIGN_ROOM_RIGHTS),
    "Zeit-Anker: die widerrufene Vollmacht GALT zum zurückdatierten Zeitpunkt");
  ok(!delegationAllowsAt(proben, exmgr.deviceId, Date.now(), CAP_ASSIGN_ROOM_RIGHTS),
    "Zeit-Anker: … und gilt JETZT nicht mehr (Widerruf)");
  ok(delegationAllowsAt([delAbg], expmgr.deviceId, Date.parse(BACK_ABGELAUFEN), CAP_ASSIGN_ROOM_RIGHTS),
    "Zeit-Anker: die abgelaufene Vollmacht GALT zum zurückdatierten Zeitpunkt");
  ok(!delegationAllowsAt([delAbg], expmgr.deviceId, Date.now(), CAP_ASSIGN_ROOM_RIGHTS),
    "Zeit-Anker: … und gilt JETZT nicht mehr (abgelaufen)");

  /** Wie `reset()`, nur mit den drei Ex-Bevollmächtigten und älterem Bestand. */
  const resetEx = (rechteFuerEx = false) => {
    reset();
    const spaces = JSON.parse(store.get("aregoland_spaces"));
    spaces[0].members.push(
      { deviceId: exmgr.deviceId, displayName: "X", role: "guest", roles: ["guest"] },
      { deviceId: expmgr.deviceId, displayName: "A", role: "guest", roles: ["guest"] },
      // `gone` bleibt bewusst draußen.
    );
    spaces[0].roleDelegations = [...spaces[0].roleDelegations, ...alleDel];
    store.set("aregoland_spaces", JSON.stringify(spaces));
    if (rechteFuerEx) {
      const r = JSON.parse(store.get("aregoland_space_room_rights"));
      r.push({ spaceId: SPACE, id: `${RAUM_A}:${exmgr.deviceId}`, updatedAt: T_ALT, roomId: RAUM_A,
        memberDeviceId: exmgr.deviceId, canSee: true, canUpload: true, canDelete: true });
      store.set("aregoland_space_room_rights", JSON.stringify(r));
    }
    // Die Dateien stehen schon aus `reset()` auf T_ALT; die Haus-Einstellung legt
    // `reset()` nicht an, die kommt hier dazu — ebenfalls auf T_ALT, damit beide
    // Rückdatierungen sie im LWW schlagen können.
    internalSaveSpaceRecord("settings", {
      spaceId: SPACE, id: SPACE, updatedAt: T_ALT, defaultRetentionMode: "days", defaultRetentionValue: 7,
    });
  };
  const settingsRec = (updatedAt, value) => ({
    spaceId: SPACE, id: SPACE, updatedAt, defaultRetentionMode: "days", defaultRetentionValue: value,
  });
  const antragRec = (by, status, updatedAt, entschiedenVon = "") => ({
    spaceId: SPACE, id: "req-zeit", updatedAt, spaceFileId: "f-a", requestedByDeviceId: by,
    reason: "bitte löschen", status, decidedByDeviceId: entschiedenVon,
    decidedAt: entschiedenVon ? updatedAt : "", decidedReason: "", createdAt: T_ALT,
  });
  const loeschen = async (signer, kind, recordId, roomId, deletedAt, sender = signer) => {
    await signAs(signer);
    const del = await createSpaceIndexDeleteProof({ spaceId: SPACE, kind, recordId, roomId, deletedAt });
    if (!del) throw new Error("delete-proof-setup-failed");
    await applySafe({
      kind: "space-cloud-index", op: "remove", space_id: SPACE,
      record_kind: kind, record_id: recordId, deletion: del, ts: del.deleted_at,
    }, sender.deviceId ?? sender);
  };

  // ── Der Riegel: die Abkürzung um das Raum-Gate ist weg ────────────────────
  resetEx();
  await applySafe(updateMsg("settings", await signedRec(exmgr, "settings", settingsRec(BACK_WIDERRUFEN, 1))), exmgr.deviceId);
  ok(readSpaceRecord("settings", SPACE)?.defaultRetentionValue === 7,
    "Zeit-Anker: widerrufen — keine haus-weite Aufbewahrung mehr");

  resetEx();
  await applySafe(updateMsg("file", await signedRec(exmgr, "file", fileRec("f-b", ORDNER_B, BACK_WIDERRUFEN, "gekapert"))), exmgr.deviceId);
  ok(readSpaceRecord("file", "f-b")?.name === "Dokument",
    "Zeit-Anker: widerrufen — kein Schreiben im Raum ohne Häkchen");

  resetEx();
  internalSaveSpaceRecord("fileDeleteRequest", antragRec(uploader.deviceId, "pending", T_ALT));
  await applySafe(updateMsg("fileDeleteRequest", await signedRec(exmgr, "fileDeleteRequest", antragRec(uploader.deviceId, "rejected", BACK_WIDERRUFEN, exmgr.deviceId))), exmgr.deviceId);
  ok(readSpaceRecord("fileDeleteRequest", "req-zeit")?.status === "pending",
    "Zeit-Anker: widerrufen — entscheidet keinen fremden Lösch-Antrag mehr");

  resetEx();
  await loeschen(exmgr, "file", "f-b", RAUM_B, BACK_WIDERRUFEN);
  ok(!!readSpaceRecord("file", "f-b"),
    "Zeit-Anker: widerrufen — kein Löschen im Raum ohne Häkchen");

  resetEx();
  await loeschen(exmgr, "settings", SPACE, null, BACK_WIDERRUFEN);
  ok(!!readSpaceRecord("settings", SPACE),
    "Zeit-Anker: widerrufen — löscht die haus-weite Aufbewahrung nicht");

  // Die VORSPERRE war die schärfste Form: eine Lösch-Notiz auf eine hier noch
  // unbekannte Id hielt danach sogar den echten Datensatz des Gründers draußen.
  resetEx();
  await loeschen(exmgr, "file", "f-kommt-noch", RAUM_B, BACK_WIDERRUFEN);
  await applySafe(updateMsg("file", await signedRec(founder, "file", fileRec("f-kommt-noch", ORDNER_B, iso(T0 + 1 * D), "echt"))), founder.deviceId);
  ok(readSpaceRecord("file", "f-kommt-noch")?.name === "echt",
    "Zeit-Anker: widerrufen — keine Vorsperre gegen den Datensatz des Gründers");

  // Abgelaufen zählt wie widerrufen (kein Widerruf nötig, nur Zeitablauf).
  resetEx();
  await applySafe(updateMsg("settings", await signedRec(expmgr, "settings", settingsRec(BACK_ABGELAUFEN, 2))), expmgr.deviceId);
  ok(readSpaceRecord("settings", SPACE)?.defaultRetentionValue === 7,
    "Zeit-Anker: abgelaufen — keine haus-weite Aufbewahrung mehr");

  // Und wer gar nicht mehr im Haus ist, kommt auch über einen Mitglieds-Boten
  // nicht mehr durch (der Nachweis hängt am Urheber, nicht am Überbringer).
  resetEx();
  await applySafe(updateMsg("settings", await signedRec(gone, "settings", settingsRec(BACK_WIDERRUFEN, 3))), uploader.deviceId);
  ok(readSpaceRecord("settings", SPACE)?.defaultRetentionValue === 7,
    "Zeit-Anker: aus dem Haus entfernt — auch weitergereicht nichts mehr");

  // ── Gegenrichtung: der Riegel darf nicht zu scharf sein ───────────────────
  //
  // Ohne diese Hälfte wäre ein `return false` an der Vollmacht-Stelle von einem
  // richtigen Riegel nicht zu unterscheiden — und zu scharf hieße hier:
  // ehrliche Index-Einträge verlieren. Die Mitgliedschaft läuft NICHT mit der
  // Vollmacht ab.
  resetEx(true);
  await applySafe(updateMsg("file", await signedRec(exmgr, "file", fileRec("f-a", ORDNER_A, JETZT, "Von X"))), exmgr.deviceId);
  ok(readSpaceRecord("file", "f-a")?.name === "Von X",
    "Zeit-Anker (Gegenprobe): Ex-Bevollmächtigter schreibt weiter, wo er das Häkchen hat");

  resetEx(true);
  await applySafe(updateMsg("file", await signedRec(exmgr, "file", fileRec("f-a", ORDNER_A, BACK_WIDERRUFEN, "Nachzügler"))), exmgr.deviceId);
  ok(readSpaceRecord("file", "f-a")?.name === "Nachzügler",
    "Zeit-Anker (Gegenprobe): auch sein verspäteter Datensatz kommt an (Offline-Nachlauf)");

  resetEx(true);
  await loeschen(exmgr, "file", "f-a", RAUM_A, JETZT);
  ok(readSpaceRecord("file", "f-a") === undefined,
    "Zeit-Anker (Gegenprobe): und er löscht weiter, wo er das Häkchen hat");

  // Dasselbe ZURÜCKDATIERT — das Lösch-Gate hat denselben Zeit-Anker, also muss
  // hier dieselbe Antwort stehen wie beim Schreiben. Nur diese beiden
  // zurückdatierten Zeilen laufen überhaupt in die Vollmacht-Stufe hinein: ein
  // Stempel von JETZT scheitert schon an der Punkt-in-der-Zeit-Prüfung und fällt
  // ohnehin durch. Sie sind damit die einzigen, die ein hartes `deny` an der
  // Vollmacht-Stelle von einem Durchfallen unterscheiden können.
  resetEx(true);
  await loeschen(exmgr, "file", "f-a", RAUM_A, BACK_WIDERRUFEN);
  ok(readSpaceRecord("file", "f-a") === undefined,
    "Zeit-Anker (Gegenprobe): auch seine verspätete Löschung greift (Offline-Nachlauf)");

  resetEx();
  await applySafe(updateMsg("fileDeleteRequest", await signedRec(exmgr, "fileDeleteRequest", { ...antragRec(exmgr.deviceId, "pending", JETZT), id: "req-eigen" })), exmgr.deviceId);
  ok(readSpaceRecord("fileDeleteRequest", "req-eigen")?.status === "pending",
    "Zeit-Anker (Gegenprobe): sein EIGENER Lösch-Antrag bleibt möglich (DSGVO)");

  resetEx();
  await applySafe(updateMsg("file", await signedRec(exmgr, "file", fileRec("f-frei", ORDNER_FREI, JETZT, "Frei"))), exmgr.deviceId);
  ok(readSpaceRecord("file", "f-frei")?.name === "Frei",
    "Zeit-Anker (Gegenprobe): der raumlose Bereich bleibt offen (Produkt-Regel no-room)");

  resetEx();
  await applySafe(updateMsg("file", await signedRec(manager, "file", fileRec("f-b", ORDNER_B, JETZT, "Von V"))), manager.deviceId);
  ok(readSpaceRecord("file", "f-b")?.name === "Von V",
    "Zeit-Anker (Gegenprobe): die GÜLTIGE Vollmacht trägt unverändert");

  resetEx();
  await applySafe(updateMsg("settings", await signedRec(founder, "settings", settingsRec(JETZT, 5))), founder.deviceId);
  ok(readSpaceRecord("settings", SPACE)?.defaultRetentionValue === 5,
    "Zeit-Anker (Gegenprobe): der Gründer ist unberührt");
}

if (failed) { console.error(`\nFEHLGESCHLAGEN (${failed})`); process.exit(1); }
console.log("\nAlle Checks bestanden.");
