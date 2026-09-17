// Download-Freigaben überleben den Konto-Schlüssel-Wechsel (1843j, Card
// `4 Menschen Modul.md` 4.118).
//
// Eine gebundene Download-Freigabe ist auf den Konto-Schlüssel verpackt und
// unter seinem Fingerabdruck abgelegt. Wechselt der Schlüssel beim Entfernen
// eines Geräts, darf der Käufer nichts verlieren (P15, S15) — und das entfernte
// Gerät darf nichts Neues bekommen.
//
// Abgesichert:
//   1. Vor dem Wechsel gekauft → öffnet nach dem Wechsel weiter.
//   2. Der Aussteller verpackt nie mehr auf den abgelösten Schlüssel.
//   3. Fragt das Konto unter dem Nachfolger an (hier vom Zweitgerät), folgt der
//      Merker ihm, und die neue Freigabe lautet auf K2 — mit K1 nicht zu öffnen.
//   4. Gegen-Wechsel des entfernten Geräts: keine Übernahme, nichts für R.
//
// Läuft als:  npx tsx tests/account-key-downloads.smoke.mjs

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
globalThis.Event = globalThis.Event ?? class { constructor(type) { this.type = type; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
const realWarn = console.warn;
console.warn = (...args) => { if (typeof args[0] === "string" && args[0].startsWith("[space-sync]")) return; realWarn(...args); };

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { internalSaveSpaceRecord } = await import("../src/app/lib/space-cloud-index-sync.ts");
const { createSpaceDownloadEntitlement, accountIdFromAccountKey } = await import("../src/app/lib/space-download-signature.ts");
const {
  storeDownloadEntryKey, grantDownloadAccess, listDownloadGrants, loadMyDownloadKey,
  applyIncomingSpaceDownloadGrant, distributeDownloadEntitlements,
} = await import("../src/app/lib/space-download-entitlements.ts");
const { generateFolderKey, wrapFolderKeyForRecipient } = await import("../src/app/lib/space-cloud-folder-key.ts");
const accountKey = await import("../src/app/lib/account-key.ts");
const lineage = await import("../src/app/lib/account-key-lineage.ts");

let failed = 0;
function ok(cond, msg) { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } }

const newPair = async () => exportKeyPairAsJWK(await generateIdentityKeyPair());
async function device() { const k = await newPair(); return { deviceId: await deriveDeviceIdFromJwk(k.publicKeyJwk), idPub: k.publicKeyJwk, idPriv: k.privateKeyJwk }; }
function asDevice(dev, key, extra = {}) {
  store.set("aregoland_identity", JSON.stringify({ deviceId: dev.deviceId, publicKeyJwk: dev.idPub, privateKeyJwk: dev.idPriv, keyType: "jwk", displayName: "T", createdAt: "2026-01-01T00:00:00.000Z" }));
  store.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: key.publicKeyJwk, privateKeyJwk: key.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z", ...extra }));
  store.delete("aregoland_account_key_cert");
  store.delete("aregoland_account_device_binding");
}

const SPACE = "haus-1843-dl";
const ENTRY = "dl-bound";
const founder = await device();
const founderKey = await newPair();
const M = await device();   // Mitglied, entfernt R
const S = await device();   // Zweitgerät von M
const R = await device();   // entfernt, behält K1
const K1 = await newPair();
const key = generateFolderKey();
const T_ALT = "2026-08-01T10:00:00.000Z";

function house() {
  store.set("aregoland_spaces", JSON.stringify([{
    id: SPACE, name: "Haus", founderId: founder.deviceId,
    members: [
      { deviceId: founder.deviceId, displayName: "G", role: "founder", roles: ["founder"] },
      { deviceId: M.deviceId, displayName: "M", role: "member", roles: ["member"], memberDevices: { devices: [{ deviceId: S.deviceId }, { deviceId: R.deviceId }] } },
    ],
    rooms: [], roleDelegations: [],
  }]));
  internalSaveSpaceRecord("download", {
    spaceId: SPACE, id: ENTRY, updatedAt: T_ALT, roomId: "raum", title: "Buch", description: "", version: "1",
    fileName: "buch.pdf", mimeType: "application/pdf", sizeBytes: 1, contentHash: "0".repeat(64),
    storageProvider: "custom-s3", storageKey: `space-downloads/${SPACE}/${ENTRY}`, access: "bound", entryKeyId: key.keyId,
    publicListed: false, createdByDeviceId: founder.deviceId, createdAt: T_ALT,
  });
}

async function entitlementFor(accountPub) {
  const accountId = await accountIdFromAccountKey(accountPub);
  const wrapped = await wrapFolderKeyForRecipient(key, accountId, accountPub);
  store.clear(); house(); asDevice(founder, founderKey); await ensureAccountKeyCert({ allowTouch: false });
  return createSpaceDownloadEntitlement({
    spaceId: SPACE, entryId: ENTRY, accountId, accountPublicKeyJwk: accountPub, keyId: key.keyId, wrappedKey: wrapped,
    grantedAt: new Date().toISOString(), expiresAt: null, founderId: founder.deviceId, allowTouch: false,
  });
}
async function receive(ent) {
  await applyIncomingSpaceDownloadGrant({ kind: "space-download-grant", op: "grant", space_id: SPACE, entitlement: ent, ts: new Date().toISOString() }, { spaceId: SPACE, senderDeviceId: founder.deviceId });
}
async function requestAs(dev, key, chain) {
  store.clear(); lineage.resetAccountKeyLineageForTests(); house();
  asDevice(dev, key, chain ? { lineage: chain } : {});
  const cert = await ensureAccountKeyCert({ allowTouch: false });
  const accountId = await accountIdFromAccountKey(key.publicKeyJwk);
  const ts = new Date().toISOString();
  const sig = await signData({ privateKeyJwk: key.privateKeyJwk }, `space-download-req|${SPACE}|${accountId}|${ts}`);
  return { kind: "space-download-grant", op: "request", space_id: SPACE, account_id: accountId, account_public_key_jwk: key.publicKeyJwk, account_key_cert: cert, identity_public_key_jwk: dev.idPub, account_signature: sig, ts, ...(chain ? { account_key_lineage: chain } : {}) };
}
const K1id = await accountIdFromAccountKey(K1.publicKeyJwk);

// ── 1. Vor dem Wechsel gekauft, danach geöffnet ──────────────────────────────
const entK1 = await entitlementFor(K1.publicKeyJwk);
{
  store.clear(); lineage.resetAccountKeyLineageForTests(); house(); asDevice(M, K1);
  await receive(entK1);
  ok((await loadMyDownloadKey(SPACE, ENTRY))?.keyId === key.keyId, "1: vor dem Wechsel öffnet M die Freigabe");
  const K2rec = await accountKey.rotateAccountKeyForRemoval();
  ok(!!K2rec, "1: M wechselt den Konto-Schlüssel");
  ok((await loadMyDownloadKey(SPACE, ENTRY))?.keyId === key.keyId, "1: nach dem Wechsel öffnet M dieselbe Freigabe weiter");
  globalThis.__K2 = K2rec;
}
const K2 = { publicKeyJwk: globalThis.__K2.publicKeyJwk, privateKeyJwk: globalThis.__K2.privateKeyJwk };
const s12 = globalThis.__K2.lineage[0];
const K2id = await accountIdFromAccountKey(K2.publicKeyJwk);

// ── 2./3. Der Aussteller ─────────────────────────────────────────────────────
const fromS = await requestAs(S, K2, [s12]);
const fromMold = await requestAs(M, K1);          // M's Anfrage von VOR dem Wechsel
{
  // Aussteller-Stand: M berechtigt, Konto K1 schon gelernt (aus M's früherer Anfrage).
  store.clear(); lineage.resetAccountKeyLineageForTests(); house(); asDevice(founder, founderKey); await ensureAccountKeyCert({ allowTouch: false });
  storeDownloadEntryKey(SPACE, ENTRY, key);
  grantDownloadAccess({ spaceId: SPACE, entryId: ENTRY, memberDeviceId: M.deviceId });
  await applyIncomingSpaceDownloadGrant(fromMold, { spaceId: SPACE, senderDeviceId: M.deviceId });
  ok(listDownloadGrants(SPACE, ENTRY)[0]?.accountId === K1id, "2: der Aussteller kennt M's Konto unter K1");
  ok((await distributeDownloadEntitlements(SPACE, ENTRY)).delivered.includes(M.deviceId), "2: vor der Ablösung stellt er auf K1 zu");
  await lineage.absorbAccountKeySuccessions([s12], "anfrager");
  const res = await distributeDownloadEntitlements(SPACE, ENTRY);
  ok(!res.delivered.includes(M.deviceId) && res.pendingAccountUnknown.includes(M.deviceId), "2: nach der Ablösung verpackt er nicht mehr auf K1 — M wartet auf die eigene Anfrage");
  // 3. Das Zweitgerät S fragt unter K2 mit Kette an.
  await applyIncomingSpaceDownloadGrant(fromS, { spaceId: SPACE, senderDeviceId: S.deviceId });
  ok(listDownloadGrants(SPACE, ENTRY)[0]?.accountId === K2id, "3: der Merker folgt dem Konto auf K2");
  const res2 = await distributeDownloadEntitlements(SPACE, ENTRY);
  ok(res2.delivered.includes(M.deviceId), "3: danach stellt der Aussteller wieder zu — auf K2");
}
{
  const entK2 = await entitlementFor(K2.publicKeyJwk);
  store.clear(); lineage.resetAccountKeyLineageForTests(); house(); asDevice(R, K1);
  await receive(entK2);
  ok((await loadMyDownloadKey(SPACE, ENTRY)) === null, "3: R mit K1 öffnet eine Freigabe auf K2 nicht");
  store.clear(); lineage.resetAccountKeyLineageForTests(); house(); asDevice(S, K2, { lineage: [s12] });
  await receive(entK2);
  ok((await loadMyDownloadKey(SPACE, ENTRY))?.keyId === key.keyId, "3: S mit K2 öffnet sie");
}

// ── 4. Gegen-Wechsel ─────────────────────────────────────────────────────────
{
  const K3 = await newPair();
  const s13 = await lineage.createAccountKeySuccession("rotate", K1, K3);
  const fromR = await requestAs(R, K3, [s13]);
  const fromRold = await requestAs(R, K1);
  store.clear(); lineage.resetAccountKeyLineageForTests(); house(); asDevice(founder, founderKey); await ensureAccountKeyCert({ allowTouch: false });
  storeDownloadEntryKey(SPACE, ENTRY, key);
  grantDownloadAccess({ spaceId: SPACE, entryId: ENTRY, memberDeviceId: M.deviceId });
  await applyIncomingSpaceDownloadGrant(fromMold, { spaceId: SPACE, senderDeviceId: M.deviceId });
  await lineage.absorbAccountKeySuccessions([s12], "anfrager");
  await applyIncomingSpaceDownloadGrant(fromR, { spaceId: SPACE, senderDeviceId: R.deviceId });
  ok(listDownloadGrants(SPACE, ENTRY)[0]?.accountId === K1id, "4: R's Gegen-Wechsel übernimmt den Merker nicht");
  await applyIncomingSpaceDownloadGrant(fromRold, { spaceId: SPACE, senderDeviceId: R.deviceId });
  ok(listDownloadGrants(SPACE, ENTRY)[0]?.accountId === K1id, "4: R's Anfrage unter dem abgelösten K1 ändert nichts");
  ok(!(await distributeDownloadEntitlements(SPACE, ENTRY)).delivered.includes(M.deviceId), "4: und auf K1 wird nichts verpackt");
  // Nur R's Gegen-Wechsel bekannt → das benannte Fenster (P14): der Nachfolger
  // ist dann eindeutig — und das ist R. Es endet, sobald M's Kette ankommt.
  store.clear(); lineage.resetAccountKeyLineageForTests(); house(); asDevice(founder, founderKey); await ensureAccountKeyCert({ allowTouch: false });
  storeDownloadEntryKey(SPACE, ENTRY, key);
  grantDownloadAccess({ spaceId: SPACE, entryId: ENTRY, memberDeviceId: M.deviceId });
  await applyIncomingSpaceDownloadGrant(fromMold, { spaceId: SPACE, senderDeviceId: M.deviceId });
  await applyIncomingSpaceDownloadGrant(fromR, { spaceId: SPACE, senderDeviceId: R.deviceId });
  const K3id = await accountIdFromAccountKey(K3.publicKeyJwk);
  ok(listDownloadGrants(SPACE, ENTRY)[0]?.accountId === K3id, "4: kennt der Aussteller nur R's Gegen-Wechsel, folgt der Merker R — das benannte Fenster");
  await applyIncomingSpaceDownloadGrant(fromS, { spaceId: SPACE, senderDeviceId: S.deviceId });
  ok(!(await distributeDownloadEntitlements(SPACE, ENTRY)).delivered.includes(M.deviceId), "4: sobald M's Kette ankommt, ist K3 umstritten — nichts mehr für R");
  const fromM = await requestAs(M, K2, [s12]);
  store.clear(); lineage.resetAccountKeyLineageForTests(); house(); asDevice(founder, founderKey); await ensureAccountKeyCert({ allowTouch: false });
  storeDownloadEntryKey(SPACE, ENTRY, key);
  grantDownloadAccess({ spaceId: SPACE, entryId: ENTRY, memberDeviceId: M.deviceId });
  await applyIncomingSpaceDownloadGrant(fromMold, { spaceId: SPACE, senderDeviceId: M.deviceId });
  await applyIncomingSpaceDownloadGrant(fromR, { spaceId: SPACE, senderDeviceId: R.deviceId });
  await applyIncomingSpaceDownloadGrant(fromM, { spaceId: SPACE, senderDeviceId: M.deviceId });
  ok(listDownloadGrants(SPACE, ENTRY)[0]?.accountId === K2id, "4: fragt das Mitglieds-Gerät M selbst unter K2, holt es den Merker zurück");
}

if (failed) { console.error(`\n${failed} Prüfung(en) rot`); process.exit(1); }
console.log("\nalle Prüfungen grün");
process.exit(0);
