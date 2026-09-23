// Aufgabe 1051a — HAUS-GRENZE im Wolke-Index-Empfang.
//
// Sichert das Deploy-Gate ab. Der Haus-Wolke-Index aller Häuser liegt in
// DENSELBEN localStorage-Töpfen und ist dort nach `id` geschlüsselt. Eine
// eingehende Index-Nachricht wurde bislang weder an ihr Haus noch an ihren
// Absender gebunden: wer überhaupt eine Haus-Nachricht schicken konnte, legte in
// JEDEM Haus des Empfängers Einträge an oder überschrieb bestehende (LWW,
// neuerer Zeitstempel gewinnt) — Name und Speicher-Ort einer fremden Datei
// umbiegen genügte die Id. Das fällt still aus: nichts sieht danach kaputt aus.
//
// Geprüft wird der ECHTE Modul-Code (`space-cloud-index-sync.ts`,
// `space-cloud-index-delete-signature.ts`, `space-room-cloud.ts`,
// `device-sync-tombstones.ts`) mit echter Krypto — kein Nachbau:
//   • Ein Datensatz mit fremdem `spaceId` wird verworfen (Push + Schnappschuss).
//   • Ein Datensatz mit eigenem `spaceId`, aber der Id eines Eintrags aus einem
//     ANDEREN Haus, überschreibt diesen nicht.
//   • Ein Absender, der im Haus des Umschlags nicht Mitglied ist, ändert nichts
//     — auch nicht mit einer echt unterschriebenen Löschung im Gepäck.
//   • Ein echtes Mitglied kommt weiterhin durch (Schreiben UND Löschen).
//   • Nennt die Nachricht ein anderes Haus als der Umschlag, passiert nichts.
//   • Eine `settings`-Zeile mit der Id eines FREMDEN Hauses wird verworfen
//     (gelesen wird sie nach Id, nicht nach Haus).
//   • Eine berechtigte Löschung in Haus A fasst weder einen Eintrag aus Haus B
//     an noch verdeckt ihre Lösch-Notiz einen später eintreffenden aus B.
//   • Der Schnappschuss geht an den AUTHENTIFIZIERTEN Absender, nicht an die im
//     Paket genannte Adresse; ein Nicht-Mitglied bekommt gar keinen.
//
// Läuft als:  npx tsx tests/space-cloud-index-space-boundary.smoke.mjs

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

// Jeder Sende-Versuch des Moduls — an WEN wollte es etwas schicken? Eine
// libsignal-Session gibt es in Node nicht, `encryptSpaceSync` steigt darum aus
// und meldet das Ziel im Warn-Log; käme es doch bis zum Netz, steht das Ziel im
// POST-Body. Beide Wege werden mitgeschrieben, damit der Test nicht daran hängt,
// wie weit `sendSpaceSync` in dieser Umgebung kommt.
const sendAttempts = [];
const realWarn = console.warn;
console.warn = (...args) => {
  if (typeof args[0] === "string" && args[0].startsWith("[space-sync]") && typeof args[1] === "string") {
    sendAttempts.push(args[1]);
  }
};
globalThis.fetch = async (_url, init) => {
  try {
    const body = JSON.parse(init?.body ?? "{}");
    if (typeof body.target_user_id === "string") sendAttempts.push(body.target_user_id);
  } catch { /* kein JSON-Body */ }
  return { ok: true, status: 200, json: async () => ({}), text: async () => "" };
};

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { tombstonedAt } = await import("../src/app/lib/device-sync-tombstones.ts");
const { createSpaceIndexDeleteProof } =
  await import("../src/app/lib/space-cloud-index-delete-signature.ts");
const { createSpaceIndexWriteProof } =
  await import("../src/app/lib/space-cloud-index-write-signature.ts");
const {
  applyIncomingSpaceCloudIndex, internalSaveSpaceRecord, readSpaceRecord, readSpaceRecords,
} = await import("../src/app/lib/space-cloud-index-sync.ts");

let failed = 0;
function ok(cond, msg) { if (cond) { console.log(`✓ ${msg}`); } else { failed++; console.error(`✗ ${msg}`); } }

// ── Identitäten ──────────────────────────────────────────────────────────────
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

const victim = await makeIdentity();    // ICH — Mitglied in BEIDEN Häusern
const gruenderA = await makeIdentity(); // Gründer von Haus A
const gruenderB = await makeIdentity(); // Gründer von Haus B
const intruder = await makeIdentity();  // Mitglied NUR in Haus A
const doppel = await makeIdentity();    // Mitglied in BEIDEN Häusern
const outsider = await makeIdentity();  // Mitglied in KEINEM Haus

const HAUS_A = "space-1051-a";
const HAUS_B = "space-1051-b";
const ORDNER_A = "ordner-a";
const ORDNER_B = "ordner-b";

// Zeit-Anker der ganzen Pruefung — BEWUSST relativ zur echten Uhr, NIE ein festes
// Datum (1471a): ein festes Datum laeuft mit jedem Tag weiter von der Uhr weg.
// Zwei Tage zurueck, damit auch der JUENGSTE Stempel hier (T0 + 24 h) noch
// Vergangenheit ist. Ein Schreib-Nachweis mit einem `updatedAt` aus der Zukunft
// wird verworfen (FUTURE_TOLERANCE_MS = 5 min in
// `space-cloud-index-write-signature.ts`) — und dann fallen genau die Faelle,
// die durchkommen SOLLEN, waehrend jede Abweisung weiter gruen meldet.
const T0 = Date.now() - 2 * 86_400_000;
const iso = (ms) => new Date(ms).toISOString();
const T_ALT = iso(T0 - 86_400_000);
const T_NEU = iso(T0 + 86_400_000);

// Der Anker selbst wird geprueft: beide Richtungen, damit weder ein festes Datum
// noch ein zu nah an „jetzt" gelegtes T0 die Pruefung still aushebelt.
//
// DIE ZWEITE HAELFTE GREIFT SOFORT, DIE ERSTE MIT VERZUG — und das ist gewollt,
// aber es soll niemand die kuerzere Zusage weitergeben. `T_NEU` in der Zukunft
// faellt in derselben Sekunde auf, in der es hingeschrieben wird. Ein FESTES
// Datum dagegen faellt erst auf, wenn es 28 Tage alt ist: am Tag, an dem es
// jemand hinschreibt, ist es weder alt noch in der Zukunft und kommt durch
// (gemessen, 2231 — ein festes Datum von vor drei Tagen meldet gruen).
//
// Warum 28 und nicht weniger: der Bestand, an dem ein zu altes T0 wirklich
// bricht, ist die Aufbewahrung der Lösch-Notizen — `RETENTION_MS = 180 * 24 *
// 60 * 60 * 1000` in `src/app/lib/device-sync-tombstones.ts:37`. Der Anker
// schlaegt also 152 Tage an, bevor der Bruch kommt. Die 28 sind der
// gewaehlte Vorlauf, keine Zahl aus der Luft (Tester, 2201cf).
ok(Date.now() - T0 < 28 * 86_400_000 && Date.parse(T_NEU) < Date.now(),
  "Zeit-Anker: relativ zur Uhr, und auch der juengste Stempel liegt in der Vergangenheit");

/** Beide Häuser + der Bestand darin. Kein Raum hat einen Wolke-Ordner (kein Raum-Gate). */
function reset() {
  store.clear();
  sendAttempts.length = 0;
  store.set("aregoland_spaces", JSON.stringify([
    {
      id: HAUS_A, name: "Haus A", founderId: gruenderA.deviceId, rooms: [],
      members: [
        { deviceId: gruenderA.deviceId, displayName: "GA", role: "founder", roles: ["founder"] },
        { deviceId: intruder.deviceId, displayName: "I", role: "guest", roles: ["guest"] },
        { deviceId: doppel.deviceId, displayName: "D", role: "guest", roles: ["guest"] },
        { deviceId: victim.deviceId, displayName: "Ich", role: "guest", roles: ["guest"] },
      ],
    },
    {
      id: HAUS_B, name: "Haus B", founderId: gruenderB.deviceId, rooms: [],
      members: [
        { deviceId: gruenderB.deviceId, displayName: "GB", role: "founder", roles: ["founder"] },
        { deviceId: doppel.deviceId, displayName: "D", role: "guest", roles: ["guest"] },
        { deviceId: victim.deviceId, displayName: "Ich", role: "guest", roles: ["guest"] },
      ],
    },
  ]));
  store.set("aregoland_identity", JSON.stringify({
    deviceId: victim.deviceId, publicKeyJwk: victim.idPub, privateKeyJwk: victim.idPriv,
    keyType: "jwk", displayName: "Ich", createdAt: "2026-01-01T00:00:00.000Z",
  }));
  internalSaveSpaceRecord("folder", folderRec(HAUS_A, ORDNER_A));
  internalSaveSpaceRecord("folder", folderRec(HAUS_B, ORDNER_B));
  internalSaveSpaceRecord("file", fileRec(HAUS_A, "f-a1", ORDNER_A));
  internalSaveSpaceRecord("file", fileRec(HAUS_B, "f-b1", ORDNER_B));
}

function folderRec(spaceId, id) {
  return {
    spaceId, id, parentFolderId: null, name: `Ordner ${id}`,
    createdByDeviceId: gruenderA.deviceId, createdAt: T_ALT, updatedAt: T_ALT,
  };
}
function fileRec(spaceId, id, folderId, updatedAt = T_ALT, name = "Dokument") {
  return {
    spaceId, id, folderId, name, mimeType: "text/plain", sizeBytes: 1,
    storageProvider: "p", storageKey: `k/${id}`, createdByDeviceId: gruenderA.deviceId,
    createdAt: T_ALT, mlsEpoch: null, folderKeyId: null, deletableAfter: null,
    recipientDeviceId: null, recipientUserFileId: null, recipientReceivedAt: null,
    deletedAt: null, retentionMode: null, retentionValue: null, updatedAt,
  };
}

/** Wie der echte Aufrufer (use-inbox-listener): Umschlag = Haus + authentifizierter Absender. */
async function applySafe(message, spaceId, senderDeviceId) {
  try {
    await applyIncomingSpaceCloudIndex(message, { spaceId, senderDeviceId });
    return null;
  } catch (e) { return e; }
}
const updateMsg = (spaceId, kind, record) => ({
  kind: "space-cloud-index", op: "update", space_id: spaceId,
  record_kind: kind, record, ts: T_NEU,
});
const snapshotMsg = (spaceId, extra) => ({
  kind: "space-cloud-index", op: "snapshot", space_id: spaceId,
  records: {}, tombstones: {}, deletions: [], ts: T_NEU, ...extra,
});

/** Lösch-Nachweis, unterschrieben von `id` — danach ist wieder ICH das Konto. */
async function proofFrom(id, args) {
  await signAs(id);
  const p = await createSpaceIndexDeleteProof({ kind: "file", roomId: null, deletedAt: iso(T0), ...args });
  await signAs(victim);
  if (!p) throw new Error("proof-setup-failed");
  return p;
}
/**
 * Datensatz MIT Schreib-Nachweis (1051b) — sonst faellt er schon am Schreib-Gate
 * und die Haus-Grenze wuerde gar nicht mehr geprueft. Unterschrieben wird hier
 * bewusst von jemandem, der schreiben DARF: so ist eine Ablehnung eindeutig der
 * Haus-Grenze zuzuordnen.
 */
async function signedRec(signer, kind, rec) {
  await signAs(signer);
  const proof = await createSpaceIndexWriteProof({ kind, record: rec });
  await signAs(victim);
  if (!proof) throw new Error("write-proof-setup-failed");
  return { ...rec, writeProof: proof };
}
const removeMsg = (deletion) => ({
  kind: "space-cloud-index", op: "remove", space_id: deletion.space_id,
  record_kind: deletion.record_kind, record_id: deletion.record_id, deletion, ts: deletion.deleted_at,
});

// ── 1) Datensatz mit fremdem `spaceId` ──────────────────────────────────────
{
  reset();
  // Der Eindringling ist Mitglied in Haus A — sein Paket kommt also durch die
  // Absender-Prüfung. Der Datensatz darin behauptet aber Haus B.
  await applySafe(
    updateMsg(HAUS_A, "file", await signedRec(gruenderA, "file", fileRec(HAUS_B, "f-b1", ORDNER_B, T_NEU, "gekapert"))),
    HAUS_A, intruder.deviceId,
  );
  ok(readSpaceRecord("file", "f-b1")?.name === "Dokument", "Fremdes Haus im Datensatz: Haus B unangetastet");

  // Derselbe Versuch als NEUER Eintrag in Haus B.
  await applySafe(
    updateMsg(HAUS_A, "file", await signedRec(gruenderA, "file", fileRec(HAUS_B, "f-b-neu", ORDNER_B, T_NEU))),
    HAUS_A, intruder.deviceId,
  );
  ok(readSpaceRecord("file", "f-b-neu") === undefined, "Fremdes Haus im Datensatz: kein neuer Eintrag in B");

  // Und im Schnappschuss, zusammen mit einem gültigen Datensatz für Haus A.
  const err = await applySafe(snapshotMsg(HAUS_A, {
    records: { file: [
      await signedRec(gruenderA, "file", fileRec(HAUS_B, "f-b1", ORDNER_B, T_NEU, "gekapert")),
      await signedRec(gruenderA, "file", fileRec(HAUS_A, "f-a-neu", ORDNER_A, T_NEU)),
    ] },
  }), HAUS_A, intruder.deviceId);
  ok(err === null, "Schnappschuss: fremder Datensatz bricht die Nachricht nicht ab");
  ok(readSpaceRecord("file", "f-b1")?.name === "Dokument", "Schnappschuss: fremdes Haus unangetastet");
  ok(!!readSpaceRecord("file", "f-a-neu"), "Schnappschuss: der gültige Datensatz daneben kommt durch");
}

// ── 2) Eigenes Haus behauptet, fremde Id benutzt ────────────────────────────
{
  reset();
  // Der Datensatz lautet sauber auf Haus A — trägt aber die Id einer Datei aus
  // Haus B. Die Töpfe sind nach Id geschlüsselt: ohne Grenze überschriebe er sie.
  await applySafe(
    updateMsg(HAUS_A, "file", await signedRec(gruenderA, "file", fileRec(HAUS_A, "f-b1", ORDNER_A, T_NEU, "gekapert"))),
    HAUS_A, intruder.deviceId,
  );
  const b1 = readSpaceRecord("file", "f-b1");
  ok(b1?.name === "Dokument" && b1?.spaceId === HAUS_B, "Fremde Id: Eintrag aus Haus B nicht überschrieben");
  ok(readSpaceRecords("file", HAUS_B).length === 1, "Fremde Id: Haus B behält seinen Bestand");
  ok(readSpaceRecords("file", HAUS_A).length === 1, "Fremde Id: nichts Zusätzliches in Haus A");
}

// ── 3) Ein Nicht-Mitglied ändert nichts ─────────────────────────────────────
{
  reset();
  await applySafe(
    updateMsg(HAUS_A, "file", await signedRec(gruenderA, "file", fileRec(HAUS_A, "f-a1", ORDNER_A, T_NEU, "gekapert"))),
    HAUS_A, outsider.deviceId,
  );
  ok(readSpaceRecord("file", "f-a1")?.name === "Dokument", "Nicht-Mitglied: Schreiben verworfen");

  await applySafe(snapshotMsg(HAUS_A, {
    records: { file: [await signedRec(gruenderA, "file", fileRec(HAUS_A, "f-a-fremd", ORDNER_A, T_NEU))] },
  }), HAUS_A, outsider.deviceId);
  ok(readSpaceRecord("file", "f-a-fremd") === undefined, "Nicht-Mitglied: Schnappschuss verworfen");

  // Auch mit einer ECHT unterschriebenen Löschung des Gründers im Gepäck: der
  // Überbringer muss selbst im Haus sein, sonst kommt das Paket gar nicht an.
  const echt = await proofFrom(gruenderA, { spaceId: HAUS_A, recordId: "f-a1" });
  await applySafe(removeMsg(echt), HAUS_A, outsider.deviceId);
  ok(!!readSpaceRecord("file", "f-a1"), "Nicht-Mitglied: gültige Löschung im Gepäck wirkt nicht");
  ok(tombstonedAt("spaceidx_file", `${HAUS_A}:f-a1`) === 0, "Nicht-Mitglied: keine Lösch-Notiz gesetzt");

  // Ein leerer Absender (Umschlag ohne authentifizierte Id) ebenso wenig.
  await applySafe(
    updateMsg(HAUS_A, "file", await signedRec(gruenderA, "file", fileRec(HAUS_A, "f-a-leer", ORDNER_A, T_NEU))),
    HAUS_A, "",
  );
  ok(readSpaceRecord("file", "f-a-leer") === undefined, "Absender ohne Id: verworfen");
}

// ── 4) Ein echtes Mitglied kommt weiterhin durch ────────────────────────────
{
  reset();
  await applySafe(
    updateMsg(HAUS_A, "file", await signedRec(intruder, "file", fileRec(HAUS_A, "f-a1", ORDNER_A, T_NEU, "Neu benannt"))),
    HAUS_A, intruder.deviceId,
  );
  ok(readSpaceRecord("file", "f-a1")?.name === "Neu benannt", "Mitglied: Schreiben im eigenen Haus greift");

  await applySafe(snapshotMsg(HAUS_A, {
    records: { file: [await signedRec(intruder, "file", fileRec(HAUS_A, "f-a-neu", ORDNER_A, T_NEU))] },
  }), HAUS_A, intruder.deviceId);
  ok(!!readSpaceRecord("file", "f-a-neu"), "Mitglied: Schnappschuss greift");

  // Und die berechtigte Löschung im eigenen Haus ebenfalls (Weiterreichen durch
  // ein anderes Mitglied inbegriffen — der Nachweis hängt am Urheber). Sie muss
  // NACH der Umbenennung von eben liegen, sonst greift der Replay-Schutz (944b).
  const echt = await proofFrom(gruenderA, {
    spaceId: HAUS_A, recordId: "f-a1", deletedAt: iso(T0 + 2 * 86_400_000),
  });
  await applySafe(removeMsg(echt), HAUS_A, intruder.deviceId);
  ok(readSpaceRecord("file", "f-a1") === undefined, "Mitglied: berechtigte Löschung greift");

  // Der Gründer von Haus B bedient weiterhin Haus B.
  await applySafe(
    updateMsg(HAUS_B, "file", await signedRec(gruenderB, "file", fileRec(HAUS_B, "f-b1", ORDNER_B, T_NEU, "B neu"))),
    HAUS_B, gruenderB.deviceId,
  );
  ok(readSpaceRecord("file", "f-b1")?.name === "B neu", "Gründer von B: Schreiben in B greift");
}

// ── 5) Umschlag und Nachricht nennen verschiedene Häuser ────────────────────
{
  reset();
  // Absender ist hier ein Mitglied BEIDER Häuser — nur so zeigt sich, dass das
  // Haus aus dem Umschlag kommt und nicht aus der Nachricht: der Umschlag sagt
  // Haus A, die Nachricht sagt Haus B (so sähe eine Umleitung durch den Server
  // aus, und so sähe es aus, wenn der Absender sein Haus selbst nennen dürfte).
  await applySafe(
    updateMsg(HAUS_B, "file", await signedRec(gruenderB, "file", fileRec(HAUS_B, "f-b1", ORDNER_B, T_NEU, "gekapert"))),
    HAUS_A, doppel.deviceId,
  );
  ok(readSpaceRecord("file", "f-b1")?.name === "Dokument", "Umschlag ≠ Nachricht: nichts passiert");

  // Und andersherum (Umschlag B, Nachricht A).
  await applySafe(
    updateMsg(HAUS_A, "file", await signedRec(gruenderA, "file", fileRec(HAUS_A, "f-a1", ORDNER_A, T_NEU, "gekapert"))),
    HAUS_B, doppel.deviceId,
  );
  ok(readSpaceRecord("file", "f-a1")?.name === "Dokument", "Umschlag ≠ Nachricht: auch andersherum nichts");
}

// ── 6) Haus-Einstellungen: die Id IST das Haus ──────────────────────────────
{
  reset();
  const settings = (spaceId, id) => ({
    spaceId, id, updatedAt: T_NEU, defaultRetentionMode: "days", defaultRetentionValue: 1,
  });
  await applySafe(
    updateMsg(HAUS_A, "settings", await signedRec(gruenderA, "settings", settings(HAUS_A, HAUS_B))),
    HAUS_A, intruder.deviceId,
  );
  ok(readSpaceRecord("settings", HAUS_B) === undefined, "settings: fremde Haus-Id verworfen");
  await applySafe(
    updateMsg(HAUS_A, "settings", await signedRec(gruenderA, "settings", settings(HAUS_A, HAUS_A))),
    HAUS_A, intruder.deviceId,
  );
  ok(readSpaceRecord("settings", HAUS_A)?.defaultRetentionValue === 1, "settings: eigene Haus-Id kommt durch");
}

// ── 7) Löschen über die Haus-Grenze ─────────────────────────────────────────
{
  reset();
  // Der Gründer von Haus A darf in A alles löschen. Sein Nachweis nennt Haus A,
  // zeigt aber auf eine Datei aus Haus B — die Töpfe sind nach Id geschlüsselt.
  const uebergriff = await proofFrom(gruenderA, { spaceId: HAUS_A, recordId: "f-b1" });
  await applySafe(removeMsg(uebergriff), HAUS_A, gruenderA.deviceId);
  ok(!!readSpaceRecord("file", "f-b1"), "Löschung aus Haus A lässt die Datei in Haus B stehen");
  ok(tombstonedAt("spaceidx_file", `${HAUS_A}:f-b1`) === 0, "Übergriff: keine Lösch-Notiz gesetzt");
  ok(JSON.parse(localStorage.getItem("aregoland_space_index_deletions") ?? "[]").length === 0,
    "Übergriff: kommt nicht ins Lösch-Archiv (wir reichen ihn nicht weiter)");

  // Ein späterer Schnappschuss aus Haus B trägt die Datei weiterhin.
  await applySafe(snapshotMsg(HAUS_B, {
    records: { file: [await signedRec(gruenderB, "file", fileRec(HAUS_B, "f-b1", ORDNER_B, T_ALT))] },
  }), HAUS_B, gruenderB.deviceId);
  ok(!!readSpaceRecord("file", "f-b1"), "Übergriff: Haus B behält seine Datei auch nach Schnappschuss");

  // Und die vorbeugende Notiz auf einen hier UNBEKANNTEN Eintrag sperrt keinen
  // später eintreffenden Eintrag desselben Namens aus einem anderen Haus.
  const vorbeugend = await proofFrom(gruenderA, { spaceId: HAUS_A, recordId: "f-b2" });
  await applySafe(removeMsg(vorbeugend), HAUS_A, gruenderA.deviceId);
  await applySafe(snapshotMsg(HAUS_B, {
    records: { file: [await signedRec(gruenderB, "file", fileRec(HAUS_B, "f-b2", ORDNER_B, T_ALT))] },
  }), HAUS_B, gruenderB.deviceId);
  ok(!!readSpaceRecord("file", "f-b2"), "Vorbeugende Notiz aus Haus A verdeckt Haus B nicht");
  // Im eigenen Haus wirkt dieselbe Notiz weiterhin.
  await applySafe(snapshotMsg(HAUS_A, {
    records: { file: [await signedRec(gruenderA, "file", fileRec(HAUS_A, "f-b2", ORDNER_A, T_ALT))] },
  }), HAUS_A, gruenderA.deviceId);
  ok(readSpaceRecords("file", HAUS_A).every((r) => r.id !== "f-b2"),
    "Vorbeugende Notiz wirkt im eigenen Haus weiter");
}

// ── 8) Wer bekommt den Schnappschuss? ───────────────────────────────────────
{
  reset();
  // Ein Mitglied fragt an, nennt im Paket aber ein haus-fremdes Gerät als
  // Rückadresse. Geantwortet wird dem authentifizierten Absender.
  await applySafe({
    kind: "space-cloud-index", op: "request", space_id: HAUS_A,
    requester_id: outsider.deviceId, ts: T_NEU,
  }, HAUS_A, intruder.deviceId);
  ok(sendAttempts.includes(intruder.deviceId), "Anfrage: Antwort geht an den echten Absender");
  ok(!sendAttempts.includes(outsider.deviceId), "Anfrage: die genannte Rückadresse zählt nicht");

  // Ein Nicht-Mitglied bekommt gar keinen Schnappschuss.
  sendAttempts.length = 0;
  await applySafe({
    kind: "space-cloud-index", op: "request", space_id: HAUS_A,
    requester_id: outsider.deviceId, ts: T_NEU,
  }, HAUS_A, outsider.deviceId);
  ok(sendAttempts.length === 0, "Anfrage: Nicht-Mitglied bekommt keinen Schnappschuss");
}

console.warn = realWarn;
if (failed) { console.error(`\nFEHLGESCHLAGEN (${failed})`); process.exit(1); }
console.log("\nAlle Checks bestanden.");
