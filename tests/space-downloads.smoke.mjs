// Download-Bereich im Haus — DATENMODELL UND ABLAGE (Card 6.94).
//
// Ein Haus stellt Dateien bereit. Drei Achsen entscheiden getrennt voneinander,
// und genau diese Trennung sichert dieser Test ab — sie ist die Bedingung, unter
// der der Bereich für die geschützte Bibliothek (1081) nicht wieder aufgerissen
// werden muss:
//
//   1. WO der Eintrag steht — an einem RAUM. Wer den Raum sieht, sieht ihn
//      (Raum-Maske 6.68); wer dort „hochladen"/„löschen" hat, darf ihn ändern
//      (Raum-Rechte 6.4). Keine eigene Datei-Rechte-Logik.
//   2. WIE er liegt — `open` (Klartext, frei weitergebbar) oder `bound`
//      (verschlüsselt, an ein KONTO gebunden).
//   3. OB er auf die öffentliche Seite geht — allein die Entscheidung des
//      GRÜNDERS, Datei für Datei. Ein gebundener Eintrag kann nie öffentlich
//      sein, und ein öffentlicher trägt immer das Siegel des Hauses.
//
// Geprüft wird der ECHTE Modul-Code (`space-downloads.ts`,
// `space-download-signature.ts`, `space-download-entitlements.ts`,
// `space-cloud-index-sync.ts`, `space-room-cloud.ts`) mit echter Krypto:
//   • Aufbau-Regeln: gebunden+öffentlich, öffentlich ohne Siegel, Schlüssel-Id
//     am offenen Eintrag, Eintrag ohne Raum → alle verworfen, auch vom Gründer.
//   • Achse 3 gehört dem Gründer: ein Mitglied mit „hochladen" stellt ein, aber
//     bekommt seinen Eintrag nicht auf die öffentliche Seite.
//   • Achse 1 ist das vorhandene Raum-Gate: ohne „hochladen" kein Schreiben,
//     ohne „löschen" kein Entfernen; ein noch unbekannter Raum legt den
//     Datensatz ZURÜCK, statt ihn am Gate vorbeizulassen.
//   • Das Siegel bindet den Inhalt: vertauschter Hash, fremdes Haus, fremder
//     Gründer, Zukunfts-Stempel → verworfen; der Vollmacht-Pfad trägt.
//   • Die Berechtigung bindet ein KONTO, kein Gerät: sie gilt auf einem zweiten
//     Gerät derselben Person; eine fremde Konto-Kennung, ein ausgetauschter
//     Schlüssel-Blob und ein abgelaufenes Fenster fallen durch.
//   • Byte-Runde: offen bleibt Klartext, gebunden ist ohne Schlüssel nicht zu
//     öffnen, und der SHA-256 wird gegengerechnet.
//   • Sichtbarkeit folgt der Raum-Maske, nicht dem Speicher.
//
// Läuft als:  npx tsx tests/space-downloads.smoke.mjs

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

// Der echte Schreibweg sendet auch — libsignal gibt es in Node nicht, das Modul
// steigt sauber aus und schreibt eine Warnung samt Stacktrace. Erwartet, aber
// unlesbar im Gate-Log: nur diese eine Meldung wegfiltern.
const realWarn = console.warn;
console.warn = (...args) => {
  if (typeof args[0] === "string" && args[0].startsWith("[space-sync]")) return;
  realWarn(...args);
};

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createRoleDelegation, CAP_ASSIGN_ROLES, CAP_ASSIGN_ROOM_RIGHTS } =
  await import("../src/app/lib/space-role-signature.ts");
const { createSpaceIndexWriteProof } =
  await import("../src/app/lib/space-cloud-index-write-signature.ts");
const {
  applyIncomingSpaceCloudIndex, internalSaveSpaceRecord, readSpaceRecord,
} = await import("../src/app/lib/space-cloud-index-sync.ts");
const {
  createSpaceDownloadSeal, verifySpaceDownloadSeal,
  createSpaceDownloadEntitlement, verifySpaceDownloadEntitlement,
  accountIdFromAccountKey,
} = await import("../src/app/lib/space-download-signature.ts");
const {
  sha256Hex, visibleSpaceDownloads, publicSpaceDownloads, listSpaceDownloads,
  mayPublishDownload, mayRemoveDownload, mayListPublicly, buildSpaceDownload,
} = await import("../src/app/lib/space-downloads.ts");
const {
  storeDownloadEntryKey, loadDownloadEntryKey, grantDownloadAccess,
  revokeDownloadAccess, listDownloadGrants, loadMyDownloadKey, forgetDownloadEntry,
  applyIncomingSpaceDownloadGrant,
} = await import("../src/app/lib/space-download-entitlements.ts");
const {
  generateFolderKey, encryptFileWithFolderKey, decryptFileWithFolderKey,
  wrapFolderKeyForRecipient,
} = await import("../src/app/lib/space-cloud-folder-key.ts");
const { mayDeviceWriteIndexRecord, mayDeviceDeleteIndexRecord } =
  await import("../src/app/lib/space-room-cloud.ts");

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
async function signAs(id, accountOf) {
  const acct = accountOf ?? id;   // zweites Gerät derselben Person: eigenes Gerät, GLEICHES Konto
  store.set("aregoland_identity", JSON.stringify({
    deviceId: id.deviceId, publicKeyJwk: id.idPub, privateKeyJwk: id.idPriv, keyType: "jwk",
    displayName: "T", createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.set("aregoland_account_key", JSON.stringify({
    publicKeyJwk: acct.acctPub, privateKeyJwk: acct.acctPriv, createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.delete("aregoland_account_key_cert");
  const cert = await ensureAccountKeyCert({ allowTouch: false });
  if (!cert) throw new Error("cert-setup-failed");
}

const founder = await makeIdentity();    // Gründer
const manager = await makeIdentity();    // Bevollmächtigter (CAP_ASSIGN_ROOM_RIGHTS)
const uploader = await makeIdentity();   // Mitglied MIT „hochladen"+„löschen" in RAUM_A
const member = await makeIdentity();     // Mitglied OHNE Rechte in RAUM_A
const outsider = await makeIdentity();   // kein Mitglied
const secondDevice = await makeIdentity(); // zweites Gerät des `member` (gleiches Konto)

const SPACE = "space-6-94";
const FREMDES_HAUS = "space-fremd";
const RAUM_A = "room-a";
const RAUM_B = "room-b";
const RAUM_UNBEKANNT = "room-noch-nicht-da";

const T0 = Date.parse("2026-08-01T10:00:00.000Z");
const iso = (ms) => new Date(ms).toISOString();
const T_ALT = iso(T0 - 86_400_000);
const T_NEU = iso(T0 + 86_400_000);

await signAs(founder);
const delManage = await createRoleDelegation({
  spaceId: SPACE, delegateDeviceId: manager.deviceId,
  capabilities: [CAP_ASSIGN_ROLES, CAP_ASSIGN_ROOM_RIGHTS], allowTouch: false, now: T0 - 172_800_000,
});
if (!delManage) throw new Error("delegation-setup-failed");

const HASH_A = await sha256Hex(new TextEncoder().encode("Installer v1"));
const HASH_B = await sha256Hex(new TextEncoder().encode("Installer v2"));

/** Ein Download-Datensatz — Vorgabe „offen, im Raum A, nicht öffentlich". */
function dl(over = {}) {
  return {
    spaceId: SPACE, id: "dl-1", updatedAt: T_NEU,
    roomId: RAUM_A, title: "Aregoland für Windows", description: "", version: "1.0",
    fileName: "aregoland-setup.exe", mimeType: "application/octet-stream",
    sizeBytes: 12, contentHash: HASH_A,
    storageProvider: "custom-s3", storageKey: `space-downloads/${SPACE}/dl-1`,
    access: "open", entryKeyId: null, publicListed: false,
    createdByDeviceId: uploader.deviceId, createdAt: T_ALT,
    ...over,
  };
}

/** Frischer Ausgangszustand: Haus, Räume, Raum-Rechte. */
function reset() {
  store.clear();
  store.set("aregoland_spaces", JSON.stringify([{
    id: SPACE, name: "Testhaus", founderId: founder.deviceId,
    members: [
      { deviceId: founder.deviceId, displayName: "G", role: "founder", roles: ["founder"] },
      { deviceId: manager.deviceId, displayName: "V", role: "admin", roles: ["admin"] },
      { deviceId: uploader.deviceId, displayName: "U", role: "member", roles: ["member"] },
      { deviceId: member.deviceId, displayName: "M", role: "member", roles: ["member"] },
      { deviceId: secondDevice.deviceId, displayName: "M2", role: "member", roles: ["member"] },
    ],
    rooms: [
      // RAUM_A: Personen-Maske — uploader und member sehen ihn, sonst niemand.
      { id: RAUM_A, name: "Downloads", memberIds: [uploader.deviceId, member.deviceId], channels: [], createdAt: T_ALT },
      { id: RAUM_B, name: "Intern", memberIds: [uploader.deviceId], channels: [], createdAt: T_ALT },
    ],
    roleDelegations: [delManage],
  }]));
  store.set("aregoland_space_room_rights", JSON.stringify([
    { spaceId: SPACE, id: `${RAUM_A}:${uploader.deviceId}`, updatedAt: T_ALT, roomId: RAUM_A,
      memberDeviceId: uploader.deviceId, canSee: true, canUpload: true, canDelete: true },
    { spaceId: SPACE, id: `${RAUM_A}:${member.deviceId}`, updatedAt: T_ALT, roomId: RAUM_A,
      memberDeviceId: member.deviceId, canSee: true, canUpload: false, canDelete: false },
  ]));
}

/** Datensatz mit dem Schreib-Nachweis von `signer`. */
async function signedRec(signer, rec) {
  await signAs(signer);
  const proof = await createSpaceIndexWriteProof({ kind: "download", record: rec });
  if (!proof) throw new Error("write-proof-setup-failed");
  return { ...rec, writeProof: proof };
}

async function applySafe(record, senderDeviceId) {
  try {
    await applyIncomingSpaceCloudIndex(
      { kind: "space-cloud-index", op: "update", space_id: SPACE, record_kind: "download", record, ts: T_NEU },
      { spaceId: SPACE, senderDeviceId },
    );
    return null;
  } catch (e) { return e; }
}

/** Ein gültiges Siegel des Gründers über einen Datensatz. */
async function sealFor(rec, signer = founder, delegation = null) {
  await signAs(signer);
  return createSpaceDownloadSeal({
    spaceId: rec.spaceId, entryId: rec.id, contentHash: rec.contentHash,
    sizeBytes: rec.sizeBytes, fileName: rec.fileName, version: rec.version,
    access: rec.access, founderId: founder.deviceId, sealedAt: T_ALT,
    delegation, allowTouch: false,
  });
}

// ── 1) Aufbau-Regeln — auch der Gründer kommt damit nicht durch ─────────────
{
  reset();
  const cases = [
    ["Eintrag ohne Raum", dl({ roomId: "" })],
    ["Sorte erfunden", dl({ access: "halboffen" })],
    ["Offener Eintrag mit Schlüssel-Id", dl({ access: "open", entryKeyId: "fk-x" })],
    ["Gebundener Eintrag ohne Schlüssel-Id", dl({ access: "bound", entryKeyId: null })],
    ["Hash keine 64 Hex", dl({ contentHash: "kurz" })],
    ["Negative Größe", dl({ sizeBytes: -1 })],
  ];
  for (const [name, rec] of cases) {
    ok(mayDeviceWriteIndexRecord({
      spaceId: SPACE, kind: "download", record: rec, signerDeviceId: founder.deviceId, at: Date.parse(T_NEU),
    }) === "deny", `Aufbau: ${name} → verworfen (auch vom Gründer)`);
  }
}

// ── 2) Ein gebundener Eintrag kann nie öffentlich sein ─────────────────────
{
  reset();
  const bound = dl({ id: "dl-bound", access: "bound", entryKeyId: "fk-1", publicListed: true });
  const sealed = { ...bound, seal: await sealFor(bound) };
  ok(mayDeviceWriteIndexRecord({
    spaceId: SPACE, kind: "download", record: sealed, signerDeviceId: founder.deviceId, at: Date.parse(T_NEU),
  }) === "deny", "Gebunden + öffentlich → verworfen (auch mit gültigem Siegel)");
}

// ── 3) Öffentlich braucht das Siegel des Hauses ────────────────────────────
{
  reset();
  const ohne = dl({ id: "dl-pub", publicListed: true });
  ok(mayDeviceWriteIndexRecord({
    spaceId: SPACE, kind: "download", record: ohne, signerDeviceId: founder.deviceId, at: Date.parse(T_NEU),
  }) === "deny", "Öffentlich ohne Siegel → verworfen");

  const fremdesSiegel = await sealFor(dl({ id: "dl-pub", contentHash: HASH_B }));
  ok(mayDeviceWriteIndexRecord({
    spaceId: SPACE, kind: "download",
    record: { ...ohne, seal: fremdesSiegel }, signerDeviceId: founder.deviceId, at: Date.parse(T_NEU),
  }) === "deny", "Öffentlich mit Siegel auf ANDEREN Inhalt → verworfen");

  const mit = { ...ohne, seal: await sealFor(ohne) };
  ok(mayDeviceWriteIndexRecord({
    spaceId: SPACE, kind: "download", record: mit, signerDeviceId: founder.deviceId, at: Date.parse(T_NEU),
  }) === "allow", "Öffentlich mit passendem Siegel vom Gründer → kommt durch");
}

// ── 4) Achse 3 gehört dem Gründer ──────────────────────────────────────────
{
  reset();
  const rec = dl({ id: "dl-pub2", publicListed: true });
  const sealed = { ...rec, seal: await sealFor(rec) };
  ok(mayDeviceWriteIndexRecord({
    spaceId: SPACE, kind: "download", record: sealed, signerDeviceId: uploader.deviceId, at: Date.parse(T_NEU),
  }) === "deny", "Mitglied mit „hochladen“ kann NICHT öffentlich schalten");
  ok(mayDeviceWriteIndexRecord({
    spaceId: SPACE, kind: "download", record: sealed, signerDeviceId: manager.deviceId, at: Date.parse(T_NEU),
  }) === "deny", "Auch der Bevollmächtigte nicht — „Gründer entscheidet“");
  ok(mayListPublicly(SPACE, founder.deviceId) === true
    && mayListPublicly(SPACE, manager.deviceId) === false,
    "mayListPublicly zeigt dasselbe an die Oberfläche");

  // Und der ganze Empfangsweg mit echter Unterschrift.
  await applySafe(await signedRec(uploader, sealed), uploader.deviceId);
  ok(readSpaceRecord("download", "dl-pub2") === undefined,
    "Empfangsweg: öffentlicher Eintrag vom Mitglied wird nicht übernommen");
  await applySafe(await signedRec(founder, sealed), founder.deviceId);
  ok(readSpaceRecord("download", "dl-pub2")?.publicListed === true,
    "Empfangsweg: derselbe Eintrag vom Gründer kommt durch");
}

// ── 5) Achse 1 ist das vorhandene Raum-Gate ────────────────────────────────
{
  reset();
  ok(mayDeviceWriteIndexRecord({
    spaceId: SPACE, kind: "download", record: dl(), signerDeviceId: member.deviceId, at: Date.parse(T_NEU),
  }) === "deny", "Ohne „hochladen“ im Raum: kein Einstellen");
  ok(mayDeviceWriteIndexRecord({
    spaceId: SPACE, kind: "download", record: dl(), signerDeviceId: uploader.deviceId, at: Date.parse(T_NEU),
  }) === "allow", "Mit „hochladen“ im Raum: Einstellen erlaubt");
  ok(mayDeviceWriteIndexRecord({
    spaceId: SPACE, kind: "download", record: dl(), signerDeviceId: outsider.deviceId, at: Date.parse(T_NEU),
  }) === "deny", "Nicht-Mitglied: nichts");
  ok(mayDeviceWriteIndexRecord({
    spaceId: SPACE, kind: "download", record: dl({ roomId: RAUM_UNBEKANNT }),
    signerDeviceId: uploader.deviceId, at: Date.parse(T_NEU),
  }) === "unresolved", "Raum hier noch unbekannt → zurückgelegt, nicht durchgewinkt");
  ok(mayPublishDownload(SPACE, RAUM_A, uploader.deviceId) === true
    && mayPublishDownload(SPACE, RAUM_A, member.deviceId) === false
    && mayPublishDownload(SPACE, RAUM_B, uploader.deviceId) === false,
    "mayPublishDownload spiegelt dasselbe Gate für die Oberfläche");

  // Verschieben ist ein Schreiben an ZWEI Bereichen.
  internalSaveSpaceRecord("download", dl({ id: "dl-b", roomId: RAUM_B, updatedAt: T_ALT }));
  ok(mayDeviceWriteIndexRecord({
    spaceId: SPACE, kind: "download", record: dl({ id: "dl-b", roomId: RAUM_A }),
    signerDeviceId: uploader.deviceId, at: Date.parse(T_NEU),
  }) === "deny", "Aus RAUM_B (dort kein Recht) nach RAUM_A schieben → verworfen");
}

// ── 6) Löschen folgt dem Häkchen „löschen“ ─────────────────────────────────
{
  reset();
  internalSaveSpaceRecord("download", dl());
  const at = Date.parse(T_NEU);
  ok(mayDeviceDeleteIndexRecord({
    spaceId: SPACE, kind: "download", recordId: "dl-1", claimedRoomId: RAUM_A,
    signerDeviceId: member.deviceId, at,
  }) === false, "Ohne „löschen“: kein Entfernen");
  ok(mayDeviceDeleteIndexRecord({
    spaceId: SPACE, kind: "download", recordId: "dl-1", claimedRoomId: RAUM_A,
    signerDeviceId: uploader.deviceId, at,
  }) === true, "Mit „löschen“: Entfernen erlaubt");
  ok(mayDeviceDeleteIndexRecord({
    spaceId: SPACE, kind: "download", recordId: "gibt-es-nicht", claimedRoomId: null,
    signerDeviceId: uploader.deviceId, at,
  }) === false, "Unbekannter Eintrag ohne behaupteten Raum: kein Vorsperren");
  ok(mayRemoveDownload(SPACE, RAUM_A, uploader.deviceId) === true
    && mayRemoveDownload(SPACE, RAUM_A, member.deviceId) === false,
    "mayRemoveDownload spiegelt dasselbe Gate");
}

// ── 7) Das Siegel bindet den Inhalt ────────────────────────────────────────
{
  reset();
  const rec = dl();
  const seal = await sealFor(rec);
  ok(!!seal, "Gründer kann siegeln");
  ok(await verifySpaceDownloadSeal(seal, {
    spaceId: SPACE, founderId: founder.deviceId, entryId: rec.id,
    contentHash: rec.contentHash, sizeBytes: rec.sizeBytes, access: rec.access, now: T0,
  }) === true, "Echtes Siegel geht auf");

  ok(await verifySpaceDownloadSeal({ ...seal, content_hash: HASH_B }, {
    spaceId: SPACE, founderId: founder.deviceId, now: T0,
  }) === false, "Vertauschter Inhalt-Hash → verworfen");
  ok(await verifySpaceDownloadSeal(seal, {
    spaceId: SPACE, founderId: founder.deviceId, contentHash: HASH_B, now: T0,
  }) === false, "Siegel passt nicht zum Datensatz-Hash → verworfen");
  ok(await verifySpaceDownloadSeal(seal, {
    spaceId: FREMDES_HAUS, founderId: founder.deviceId, now: T0,
  }) === false, "Fremdes Haus → verworfen");
  ok(await verifySpaceDownloadSeal(seal, {
    spaceId: SPACE, founderId: outsider.deviceId, now: T0,
  }) === false, "Fremder Gründer → verworfen");
  ok(await verifySpaceDownloadSeal({ ...seal, size_bytes: 999 }, {
    spaceId: SPACE, founderId: founder.deviceId, now: T0,
  }) === false, "Größe nachträglich verändert → verworfen");

  // Zukunfts-Grenze.
  const zukunft = await sealFor({ ...rec, contentHash: HASH_A });
  ok(await verifySpaceDownloadSeal(zukunft, {
    spaceId: SPACE, founderId: founder.deviceId, now: Date.parse(T_ALT) - 3_600_000,
  }) === false, "Siegel aus der Zukunft → verworfen");

  // Vollmacht-Pfad: der Verwalter siegelt, der Gründer hat ihn bevollmächtigt.
  const vom = await sealFor(rec, manager, delManage);
  ok(!!vom, "Bevollmächtigter kann siegeln");
  ok(await verifySpaceDownloadSeal(vom, {
    spaceId: SPACE, founderId: founder.deviceId, entryId: rec.id, contentHash: rec.contentHash, now: T0,
  }) === true, "Siegel des Bevollmächtigten geht gegen den Gründer auf");
  ok(await sealFor(rec, member) === null, "Ein Mitglied ohne Vollmacht siegelt gar nicht erst");
  const geklaut = await sealFor(rec, member, delManage);
  ok(geklaut === null, "Eine fremde Vollmacht nützt nichts (lautet nicht auf mich)");
}

// ── 8) Die Berechtigung bindet ein KONTO, kein Gerät ───────────────────────
{
  reset();
  const key = generateFolderKey();
  const memberAccountId = await accountIdFromAccountKey(member.acctPub);
  const fremdAccountId = await accountIdFromAccountKey(outsider.acctPub);
  const wrapped = await wrapFolderKeyForRecipient(key, memberAccountId, member.acctPub);

  await signAs(founder);
  const ent = await createSpaceDownloadEntitlement({
    spaceId: SPACE, entryId: "dl-bound", accountId: memberAccountId,
    accountPublicKeyJwk: member.acctPub, keyId: key.keyId, wrappedKey: wrapped,
    grantedAt: T_ALT, expiresAt: null, founderId: founder.deviceId, allowTouch: false,
  });
  ok(!!ent, "Gründer kann eine Berechtigung ausstellen");
  ok(await verifySpaceDownloadEntitlement(ent, {
    spaceId: SPACE, founderId: founder.deviceId, entryId: "dl-bound", accountId: memberAccountId, now: T0,
  }) === true, "Echte Berechtigung geht auf");

  ok(await verifySpaceDownloadEntitlement({ ...ent, account_id: fremdAccountId }, {
    spaceId: SPACE, founderId: founder.deviceId, now: T0,
  }) === false, "Konto-Kennung umgeschrieben → verworfen (Kennung hasht nicht auf den Schlüssel)");
  ok(await verifySpaceDownloadEntitlement({
    ...ent, account_id: fremdAccountId, account_public_key_jwk: outsider.acctPub,
  }, { spaceId: SPACE, founderId: founder.deviceId, now: T0 }) === false,
    "Ganzes Konto ausgetauscht → verworfen (Unterschrift deckt den Schlüssel)");

  const fremderWrap = await wrapFolderKeyForRecipient(generateFolderKey(), memberAccountId, member.acctPub);
  ok(await verifySpaceDownloadEntitlement({ ...ent, wrapped_key: fremderWrap }, {
    spaceId: SPACE, founderId: founder.deviceId, now: T0,
  }) === false, "Schlüssel-Blob ausgetauscht → verworfen");

  await signAs(founder);
  const abgelaufen = await createSpaceDownloadEntitlement({
    spaceId: SPACE, entryId: "dl-bound", accountId: memberAccountId,
    accountPublicKeyJwk: member.acctPub, keyId: key.keyId, wrappedKey: wrapped,
    grantedAt: T_ALT, expiresAt: iso(T0 - 3_600_000), founderId: founder.deviceId, allowTouch: false,
  });
  ok(await verifySpaceDownloadEntitlement(abgelaufen, {
    spaceId: SPACE, founderId: founder.deviceId, now: T0,
  }) === false, "Abgelaufene Berechtigung → verworfen");

  // Ein Mitglied kann sich selbst keine ausstellen.
  await signAs(member);
  ok(await createSpaceDownloadEntitlement({
    spaceId: SPACE, entryId: "dl-bound", accountId: memberAccountId,
    accountPublicKeyJwk: member.acctPub, keyId: key.keyId, wrappedKey: wrapped,
    founderId: founder.deviceId, allowTouch: false,
  }) === null, "Ein Mitglied stellt sich selbst keine Berechtigung aus");
}

// ── 9) Sie gilt auf dem ZWEITEN Gerät derselben Person ─────────────────────
{
  reset();
  const bound = dl({ id: "dl-bound", access: "bound", entryKeyId: null });
  const key = generateFolderKey();
  const boundRec = { ...bound, entryKeyId: key.keyId };
  internalSaveSpaceRecord("download", boundRec);

  const memberAccountId = await accountIdFromAccountKey(member.acctPub);
  const wrapped = await wrapFolderKeyForRecipient(key, memberAccountId, member.acctPub);
  await signAs(founder);
  const ent = await createSpaceDownloadEntitlement({
    spaceId: SPACE, entryId: "dl-bound", accountId: memberAccountId,
    accountPublicKeyJwk: member.acctPub, keyId: key.keyId, wrappedKey: wrapped,
    grantedAt: T_ALT, expiresAt: null, founderId: founder.deviceId, allowTouch: false,
  });

  // Zustellung an das ZWEITE Gerät der Person — anderes Gerät, gleiches Konto.
  await signAs(secondDevice, member);
  await applyIncomingSpaceDownloadGrant(
    { kind: "space-download-grant", op: "grant", space_id: SPACE, entitlement: ent, ts: T_NEU },
    { spaceId: SPACE, senderDeviceId: founder.deviceId },
  );
  const holt = await loadMyDownloadKey(SPACE, "dl-bound");
  ok(!!holt && holt.keyId === key.keyId, "Berechtigung wirkt auf einem zweiten Gerät derselben Person");

  // Ein anderes Konto kommt damit nicht heran, obwohl es dieselbe Nachricht
  // sieht. Geprüft wird die ABLAGE, nicht nur das Auslesen: eine fremde
  // Berechtigung soll gar nicht erst liegenbleiben (sonst sammelte jedes Gerät
  // die Berechtigungen aller anderen ein — unbrauchbar für ihn, aber eine
  // Liste, wer was hat).
  await signAs(outsider);
  store.delete("aregoland_space_download_entitlements");
  await applyIncomingSpaceDownloadGrant(
    { kind: "space-download-grant", op: "grant", space_id: SPACE, entitlement: ent, ts: T_NEU },
    { spaceId: SPACE, senderDeviceId: founder.deviceId },
  );
  ok((store.get("aregoland_space_download_entitlements") ?? "[]") === "[]"
    || JSON.parse(store.get("aregoland_space_download_entitlements")).length === 0,
    "Fremdes Konto legt dieselbe Berechtigung gar nicht erst ab");
  ok(await loadMyDownloadKey(SPACE, "dl-bound") === null,
    "Und käme sie doch dorthin, gibt sie einem fremden Konto keinen Schlüssel");

  // Und ein Nicht-Mitglied als Absender ändert nichts.
  await signAs(secondDevice, member);
  store.delete("aregoland_space_download_entitlements");
  await applyIncomingSpaceDownloadGrant(
    { kind: "space-download-grant", op: "grant", space_id: SPACE, entitlement: ent, ts: T_NEU },
    { spaceId: SPACE, senderDeviceId: outsider.deviceId },
  );
  ok(await loadMyDownloadKey(SPACE, "dl-bound") === null,
    "Absender kein Haus-Mitglied → nichts abgelegt");
}

// ── 10) Merker: berechtigen, entziehen, vergessen ──────────────────────────
{
  reset();
  storeDownloadEntryKey(SPACE, "dl-bound", generateFolderKey());
  ok(!!loadDownloadEntryKey(SPACE, "dl-bound"), "Eintrags-Schlüssel liegt beim Aussteller");
  grantDownloadAccess({ spaceId: SPACE, entryId: "dl-bound", memberDeviceId: member.deviceId });
  ok(listDownloadGrants(SPACE, "dl-bound").length === 1, "Berechtigung steht im Merker");
  ok(listDownloadGrants(SPACE, "dl-bound")[0].accountId === null,
    "Konto-Kennung noch unbekannt — sie wird bei der Anfrage gelernt");
  revokeDownloadAccess(SPACE, "dl-bound", member.deviceId);
  ok(listDownloadGrants(SPACE, "dl-bound").length === 0, "Entzug nimmt sie aus dem Merker");
  forgetDownloadEntry(SPACE, "dl-bound");
  ok(loadDownloadEntryKey(SPACE, "dl-bound") === null,
    "Eintrag entfernt → sein Schlüssel bleibt nicht liegen");
}

// ── 11) Byte-Runde: offen bleibt offen, gebunden bleibt zu ─────────────────
{
  const klartext = new TextEncoder().encode("Installer v1");
  const key = generateFolderKey();
  const blob = await encryptFileWithFolderKey(key, klartext.buffer);
  const zurueck = new Uint8Array(await decryptFileWithFolderKey(key, blob));
  ok(new TextDecoder().decode(zurueck) === "Installer v1", "Gebunden: mit dem Schlüssel wieder lesbar");
  ok(await sha256Hex(zurueck) === HASH_A, "Der SHA-256 des Klartexts stimmt");

  const roher = new Uint8Array(await blob.arrayBuffer());
  ok(new TextDecoder().decode(roher).includes("Installer") === false,
    "Gebunden: im Speicher liegt kein Klartext");

  let brach = false;
  try { await decryptFileWithFolderKey(generateFolderKey(), blob); } catch { brach = true; }
  ok(brach, "Gebunden: mit dem falschen Schlüssel geht nichts auf");

  const offen = new Blob([klartext]);
  ok(new TextDecoder().decode(new Uint8Array(await offen.arrayBuffer())) === "Installer v1",
    "Offen: liegt im Klartext — das ist die Sorte, kein Versehen");
}

// ── 12) Sichtbarkeit folgt der Raum-Maske, nicht dem Speicher ──────────────
{
  reset();
  internalSaveSpaceRecord("download", dl({ id: "dl-a", roomId: RAUM_A }));
  internalSaveSpaceRecord("download", dl({ id: "dl-b", roomId: RAUM_B }));
  internalSaveSpaceRecord("download", dl({ id: "dl-x", roomId: RAUM_UNBEKANNT }));

  ok(listSpaceDownloads(SPACE).length === 3, "Alle drei liegen lokal");
  const sichtU = visibleSpaceDownloads(SPACE, uploader.deviceId).map((e) => e.id).sort();
  const sichtM = visibleSpaceDownloads(SPACE, member.deviceId).map((e) => e.id).sort();
  const sichtF = visibleSpaceDownloads(SPACE, outsider.deviceId).map((e) => e.id);
  ok(JSON.stringify(sichtU) === JSON.stringify(["dl-a", "dl-b"]),
    "Wer beide Räume sieht, sieht beide Einträge");
  ok(JSON.stringify(sichtM) === JSON.stringify(["dl-a"]),
    "Wer nur RAUM_A sieht, sieht nur dessen Eintrag");
  ok(sichtF.length === 0, "Wer keinen Raum sieht, sieht nichts");
  ok(!sichtU.includes("dl-x"), "Eintrag in einem hier unbekannten Raum: nicht gezeigt (fail-closed)");

  // Öffentliche Liste: nur was der Gründer freigegeben hat — nie gebunden, nie
  // ohne Siegel. Der zweite Fall kann über das Empfangs-Gate gar nicht
  // entstehen; hier steht er als zweite Sicherung an der Ausliefer-Stelle, wo
  // draußen kein Gate mehr mitdenkt.
  const pubRec = dl({ id: "dl-pub", publicListed: true });
  internalSaveSpaceRecord("download", { ...pubRec, seal: await sealFor(pubRec) });
  internalSaveSpaceRecord("download", dl({ id: "dl-nosiegel", publicListed: true }));
  internalSaveSpaceRecord("download", dl({ id: "dl-bnd", access: "bound", entryKeyId: "fk-1", publicListed: true }));
  const pub = publicSpaceDownloads(SPACE).map((e) => e.id);
  ok(JSON.stringify(pub) === JSON.stringify(["dl-pub"]),
    "Öffentliche Liste: nur der gesiegelte, freigegebene OFFENE Eintrag");
}

// ── 13) Die Anfrage: „Gerät X = Konto K" wird BELEGT, nicht geglaubt ───────
//
// Die heikelste Stelle des ganzen Verfahrens. Ein Haus-Mitglied ist nicht
// zwangsläufig ein Kontakt — sein Konto-Schlüssel steht nirgends im Roster,
// gelernt wird er aus seiner eigenen Anfrage. Glaubte der Aussteller dabei die
// mitgeschickte Konto-Kennung, statt sie gegen den mitgeschickten Schlüssel zu
// rechnen, könnte ein beliebiges Mitglied die Kennung eines ANDEREN behaupten
// und dazu seinen EIGENEN Schlüssel legen — der Aussteller wrappte danach jede
// Berechtigung dieses Kontos für den Falschen. Das fällt nirgends auf: der
// Betroffene bekommt einfach nichts mehr, und der Angreifer bekommt alles.
{
  reset();
  const { signWithAccountKey } = await import("../src/app/lib/account-key.ts");
  const key = generateFolderKey();
  const memberAccountId = await accountIdFromAccountKey(member.acctPub);

  /** Eine Anfrage bauen — der Signier-String hier bewusst NACHGEBAUT, damit
   *  ein Auseinanderlaufen von Bauen und Prüfen im Modul auffällt. */
  async function requestFrom(id, claimedAccountId) {
    await signAs(id);
    const cert = await ensureAccountKeyCert({ allowTouch: false });
    const ts = T_NEU;
    const sig = await signWithAccountKey(`space-download-req|${SPACE}|${claimedAccountId}|${ts}`);
    return {
      kind: "space-download-grant", op: "request", space_id: SPACE,
      account_id: claimedAccountId, account_public_key_jwk: id.acctPub,
      account_key_cert: cert, identity_public_key_jwk: id.idPub,
      account_signature: sig, ts,
    };
  }

  /**
   * Frische Ausgangslage auf dem Gerät, das die Anfrage BEKOMMT: Eintrag,
   * Eintrags-Schlüssel, Merker — und noch keine gelernte Konto-Kennung.
   * Jedes Mal von vorn, sonst schleppte ein vorheriger Abschnitt sein Ergebnis
   * in den nächsten und der Test bewiese nichts.
   */
  async function asIssuer(who = founder) {
    reset();
    await signAs(who);
    internalSaveSpaceRecord("download", dl({
      id: "dl-bound", access: "bound", entryKeyId: key.keyId, roomId: RAUM_A,
    }));
    storeDownloadEntryKey(SPACE, "dl-bound", key);
    grantDownloadAccess({ spaceId: SPACE, entryId: "dl-bound", memberDeviceId: member.deviceId });
  }

  // (a) Echte Anfrage des Berechtigten: Konto wird gelernt, Merker nachgeführt.
  const echt = await requestFrom(member, memberAccountId);
  await asIssuer();
  await applyIncomingSpaceDownloadGrant(echt, { spaceId: SPACE, senderDeviceId: member.deviceId });
  ok(listDownloadGrants(SPACE, "dl-bound")[0]?.accountId === memberAccountId,
    "Echte Anfrage: Konto-Kennung gelernt und im Merker nachgeführt");

  // (b) Der eigentliche Angriff: das Konto des Berechtigten ist beim Aussteller
  //     schon bekannt, und ein anderes Mitglied legt DIESE Kennung mit dem
  //     EIGENEN Schlüssel vor. Ginge das durch, wrappte der Aussteller ab jetzt
  //     jede Berechtigung des Berechtigten für den Falschen — still, ohne dass
  //     irgendwo etwas rot wird.
  const gefaelscht = await requestFrom(uploader, memberAccountId);
  await asIssuer();
  await applyIncomingSpaceDownloadGrant(echt, { spaceId: SPACE, senderDeviceId: member.deviceId });
  await applyIncomingSpaceDownloadGrant(gefaelscht, { spaceId: SPACE, senderDeviceId: uploader.deviceId });
  const gelernt = JSON.parse(store.get("aregoland_space_download_account_keys") ?? "[]");
  const unterKennung = gelernt.find((k) => k.accountId === memberAccountId);
  ok(JSON.stringify(unterKennung?.publicKeyJwk) === JSON.stringify(member.acctPub),
    "Fremde Konto-Kennung mit eigenem Schlüssel: der echte Schlüssel bleibt stehen");
  ok(!gelernt.some((k) => JSON.stringify(k.publicKeyJwk) === JSON.stringify(uploader.acctPub)),
    "Der untergeschobene Schlüssel wird gar nicht erst gelernt");

  // (c) Auch eine echte Anfrage nützt nichts, wenn der Anfragende gar nicht im
  //     Merker steht — der Merker ist die Bedingung, die auch der Entzug trifft.
  //     Antwortete der Aussteller stattdessen auf die Behauptung, wäre der
  //     Entzug über eine Anfrage aushebelbar.
  const fremd = await requestFrom(uploader, await accountIdFromAccountKey(uploader.acctPub));
  await asIssuer();
  await applyIncomingSpaceDownloadGrant(fremd, { spaceId: SPACE, senderDeviceId: uploader.deviceId });
  const nachher = listDownloadGrants(SPACE, "dl-bound");
  ok(nachher.length === 1 && nachher[0].memberDeviceId === member.deviceId && nachher[0].accountId === null,
    "Anfrage ohne Eintrag im Merker: keine Berechtigung entsteht");

  // (d) Wer nicht ausstellen darf, antwortet gar nicht (kein Schlüssel-Leck
  //     über ein Mitglied, das den Eintrags-Schlüssel zufällig lokal hat).
  await asIssuer(uploader);
  await applyIncomingSpaceDownloadGrant(echt, { spaceId: SPACE, senderDeviceId: member.deviceId });
  ok(listDownloadGrants(SPACE, "dl-bound")[0]?.accountId === null,
    "Ein Mitglied ohne Vollmacht antwortet auf keine Anfrage");
}

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
