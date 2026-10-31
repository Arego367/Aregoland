// 4010f — card 6's member devices run on the core (card 6 6.141 part 3f):
// `space-member-devices.ts` keeps the own proof's reads (the cluster, the
// roster, the certificate) and answers card 2's checks; the core builds,
// checks and picks the proofs. This drives the real adapter over the real core
// with real account keys.
//
//   1 the proof the adapter builds holds through the adapter's own checks (chain and each device's certificate)
//   2 a device swapped into it is refused
//   3 the best proof comes back as a Map and is written back after the merge
//
// MUTANT (tests/mutants/tests/house-member-devices-adapter.smoke.mjs.patch):
// the chain is answered „no" → ✗ 1, ✗ 3.
//
// Lauf: npx tsx tests/house-member-devices-adapter.smoke.mjs

// ── localStorage-Ersatz + Browser-Globals (vor dem Import setzen) ────────────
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
globalThis.CustomEvent = class { constructor(t) { this.type = t; } };
globalThis.Event = globalThis.Event ?? class { constructor(t) { this.type = t; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

// ── Netz stellen: /identity/list (Cluster) und /space-sync (Zustellung) ──────
let clusterAnswer = null;          // was `/identity/list` zurückgibt
const spaceSyncCalls = [];         // an wen ging ein Haus-Paket?
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.includes("/identity/list")) {
    if (!clusterAnswer) return { ok: false, status: 500, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ linked_identities: clusterAnswer }) };
  }
  if (u.includes("/space-sync")) {
    let body = {};
    try { body = JSON.parse(init?.body ?? "{}"); } catch { /* egal */ }
    spaceSyncCalls.push(body.target_user_id);
    return { ok: true, status: 200, json: async () => ({}) };
  }
  // Der Rest (Pre-Keys, Signal) wird in diesem Test nicht gebraucht.
  return { ok: false, status: 404, json: async () => ({}) };
};
void realFetch;

// Die 1:1-Verschlüsselung ist NICHT Gegenstand dieses Tests (sie hat ihre eigene
// Deckung). Hier zählt, WER angeschrieben wird — darum wird sie durchgereicht.
const signalMock = {
  async initializeSignal() { return { store: {} }; },
  getSessionCipher() { return {}; },
  async hasSignalSession() { return true; },
  async establishSession() { return {}; },
  async signalEncrypt() { return { type: 1, body: "ciphertext" }; },
};

const { deriveDeviceIdFromJwk, exportKeyPairAsJWK, generateIdentityKeyPair, signData } =
  await import("../src/app/auth/crypto.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) { console.log(`✓ ${msg}`); }
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const CERT_DOMAIN = "aregoland-account-key-cert:v1:";
function canonicalPub(jwk) {
  return JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
}

/** Ein Gerät: Schlüsselpaar, ID aus dem Fingerabdruck, Beglaubigung des Konto-Schlüssels. */
async function makeDevice(accountPublicJwk) {
  const kp = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const deviceId = await deriveDeviceIdFromJwk(kp.publicKeyJwk);
  const accountKeyCert = accountPublicJwk
    ? await signData({ privateKeyJwk: kp.privateKeyJwk }, CERT_DOMAIN + canonicalPub(accountPublicJwk))
    : null;
  return { deviceId, ...kp, accountKeyCert };
}

const accountKp = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const phone = await makeDevice(accountKp.publicKeyJwk);   // Aras' Handy — Mitglied
const pc = await makeDevice(accountKp.publicKeyJwk);      // sein Windows-Gerät
const SPACE = "haus-1221o";

/** Setzt den lokalen Speicher auf „Handy mit einem Haus, PC als Geschwister". */
function seed({ withCert = true, withSiblingCert = true, roster = true } = {}) {
  store.clear();
  spaceSyncCalls.length = 0;
  localStorage.setItem("aregoland_identity", JSON.stringify({
    deviceId: phone.deviceId, publicKeyJwk: phone.publicKeyJwk, privateKeyJwk: phone.privateKeyJwk,
    displayName: "Aras", isMainDevice: true,
  }));
  localStorage.setItem("aregoland_account_key", JSON.stringify({
    publicKeyJwk: accountKp.publicKeyJwk, privateKeyJwk: accountKp.privateKeyJwk,
    createdAt: "2026-01-01T00:00:00.000Z",
  }));
  if (withCert) {
    localStorage.setItem("aregoland_account_key_cert", JSON.stringify({
      pub: canonicalPub(accountKp.publicKeyJwk), sig: phone.accountKeyCert,
    }));
  }
  if (roster) {
    localStorage.setItem("aregoland_account_devices", JSON.stringify({
      [phone.deviceId]: {
        deviceId: phone.deviceId, publicKeyJwk: phone.publicKeyJwk, isMain: true,
        updatedAt: "2026-08-01T00:00:00.000Z",
        ...(withCert ? { accountKeyCert: phone.accountKeyCert } : {}),
      },
      [pc.deviceId]: {
        deviceId: pc.deviceId, publicKeyJwk: pc.publicKeyJwk, isMain: false,
        updatedAt: "2026-08-01T00:00:00.000Z",
        ...(withSiblingCert ? { accountKeyCert: pc.accountKeyCert } : {}),
      },
    }));
  }
  localStorage.setItem("aregoland_eudi_hash", "a".repeat(64));
  localStorage.setItem("aregoland_spaces", JSON.stringify([{
    id: SPACE, name: "Testhaus", description: "", template: "community", color: "x",
    founderId: phone.deviceId, channels: [], rooms: [], posts: [], tags: [], visibility: "private",
    members: [{
      deviceId: phone.deviceId, displayName: "Aras", role: "founder", roles: ["founder"],
      joinedAt: "2026-08-01T00:00:00.000Z",
    }],
  }]));
  clusterAnswer = [
    { device_id: phone.deviceId, is_separated: false },
    { device_id: pc.deviceId, is_separated: false },
  ];
}


await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
(await import("../src/app/auth/session-token.ts")).setSessionToken("token-4010f");
const dev = await import("../src/app/lib/space-member-devices.ts");

seed();
const built = await dev.buildOwnMemberDevices(SPACE);
const proof = built.status === "proof" ? built.proof : null;
ok(!!proof && proof.devices.length === 1 && proof.devices[0].deviceId === pc.deviceId && await dev.verifyMemberDevices(SPACE, phone.deviceId, proof),
  "1: the proof the adapter builds holds through its own chain and certificate checks");
const stranger = await makeDevice((await exportKeyPairAsJWK(await generateIdentityKeyPair())).publicKeyJwk);
ok(!!proof && !(await dev.verifyMemberDevices(SPACE, phone.deviceId, { ...proof, devices: [{ deviceId: stranger.deviceId, publicKeyJwk: stranger.publicKeyJwk, accountKeyCert: stranger.accountKeyCert }] })),
  "2: a device swapped in is refused");
const best = await dev.computeBestMemberDevices(SPACE, [], [{ deviceId: phone.deviceId, memberDevices: proof }]);
const merged = dev.applyMemberDevices([{ deviceId: phone.deviceId, displayName: "Aras", role: "founder", joinedAt: "2026-08-01T00:00:00.000Z" }], best);
ok(best instanceof Map && best.get(phone.deviceId)?.sig === proof?.sig && merged[0].memberDevices?.sig === proof?.sig,
  "3: the best proof comes back as a Map and is written back after the merge");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
