// Aufgabe 418v — Smoke-Test für den Delegations-Nachweis (Capability-Grant) der
// Haus-Wolke-Verwalter-Aktionen.
//
// Der Gründer stellt einen signierten, selbst-tragenden Grant aus („Gerät G darf
// in Haus S verwalten, gültig bis T"). Der Server prüft NUR die Gründer-Signatur
// — kein Schlüssel-Speicher, keine Rechte-Liste — weil die Aregoland-ID der
// SHA-256-Fingerabdruck des Public-Keys IST: der Grant liefert den
// `founder_public_key_jwk` inline mit, der Server prüft, dass dieser Schlüssel
// zur `founder_id` hasht UND dass diese ID der bekannte Gründer ist.
//
// Wie die anderen Wolke-Smokes reimplementiert dieser Test die Primitive direkt
// auf WebCrypto (kein Bundler / kein `@/`-Alias) und spiegelt damit:
//   - `grantCanonical`/`createDelegationGrant` aus src/app/lib/space-cloud-delegation.ts
//   - `verifyDelegationGrant`/`deriveDeviceIdFromJwk` aus signaling-server/server.js
//
// Geprüft:
//   1) grantCanonical ist stabil + sortiert die Capabilities.
//   2) Roundtrip: createDelegationGrant → verifyDelegationGrant == gültig.
//   3) abgelaufener Grant → ungültig.
//   4) falsches Haus → ungültig.
//   5) falsches Gerät (grantee != actor) → ungültig.
//   6) fehlende Capability → ungültig.
//   7) gefälschte Founder-ID (Schlüssel hasht nicht zur ID) → ungültig.
//   8) verfälschter Canonical (manipulierte expires_at) → Signatur ungültig.
//
// Lauf:  node tests/space-cloud-delegation.smoke.mjs

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    console.error(`X ${label}\n  erwartet: ${e}\n  bekommen: ${a}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};

const CAP_MANAGE = 'manage';
const DAY_MS = 86_400_000;
const DEFAULT_TTL_DAYS = 30;

// ── Krypto-Primitive (gespiegelt aus auth/crypto.ts + server.js) ─────────────

function b64FromBytes(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}
function bytesFromB64(s) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function generateIdentity() {
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
  );
  const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const deviceId = await deriveDeviceIdFromJwk(publicKeyJwk);
  return { publicKeyJwk, privateKeyJwk, deviceId };
}

// Spiegel von deriveDeviceIdFromJwk (server.js): SHA-256 über den rohen EC-Punkt,
// erste 12 Bytes als AC-XXXX-...-Gruppen (96 Bit).
async function deriveDeviceIdFromJwk(jwk) {
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify']);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', key));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', raw));
  const toHex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  const groups = [];
  for (let i = 0; i < 12; i += 2) groups.push(toHex(hash.slice(i, i + 2)));
  return `AC-${groups.join('-')}`;
}

async function signData(privateKeyJwk, data) {
  const key = await crypto.subtle.importKey('jwk', privateKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(data));
  return b64FromBytes(new Uint8Array(sig));
}

async function verifyEcdsaSignatureWithJwk(jwk, signature, data) {
  try {
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' }, key, bytesFromB64(signature), new TextEncoder().encode(data),
    );
  } catch {
    return false;
  }
}

function deviceIdHex(id) {
  if (typeof id !== 'string') return null;
  const hex = id.replace(/^AC-/i, '').replace(/-/g, '').toUpperCase();
  return hex.length > 0 && /^[0-9A-F]+$/.test(hex) ? hex : null;
}
function deviceIdSelfCertifies(derivedFullId, claimedId) {
  const derived = deviceIdHex(derivedFullId);
  const claimed = deviceIdHex(claimedId);
  if (!derived || !claimed) return false;
  if (claimed.length !== 24) return false;
  return derived === claimed;
}

// ── Client-Primitive (gespiegelt aus space-cloud-delegation.ts) ──────────────

function grantCanonical(grant) {
  const capsCsv = [...grant.capabilities].sort().join(',');
  return `space-cloud-delegation|${grant.space_id}|${grant.grantee_device_id}|${capsCsv}|${grant.issued_at}|${grant.expires_at}`;
}

async function createDelegationGrant(args) {
  const ttlDays = args.ttlDays && args.ttlDays > 0 ? args.ttlDays : DEFAULT_TTL_DAYS;
  const issued_at = typeof args.now === 'number' ? args.now : Date.now();
  const expires_at = issued_at + ttlDays * DAY_MS;
  const caps = args.capabilities.length > 0 ? args.capabilities : [CAP_MANAGE];
  const base = {
    space_id: args.spaceId,
    grantee_device_id: args.granteeDeviceId,
    capabilities: caps,
    issued_at,
    expires_at,
  };
  const signature = await signData(args.signingPrivateJwk, grantCanonical(base));
  return { v: 1, ...base, founder_id: args.founderDeviceId, founder_public_key_jwk: args.founderPublicKeyJwk, signature };
}

// ── Server-Verifikation (gespiegelt aus verifyDelegationGrant, server.js) ────

function delegationGrantCanonical(grant) {
  const caps = Array.isArray(grant.capabilities) ? grant.capabilities : [];
  const capsCsv = [...caps].map((c) => String(c)).sort().join(',');
  return `space-cloud-delegation|${grant.space_id}|${grant.grantee_device_id}|${capsCsv}|${grant.issued_at}|${grant.expires_at}`;
}

async function verifyDelegationGrant(getSpaceFounderId, spaceId, actorId, grant, requiredCap, now) {
  try {
    if (!grant || typeof grant !== 'object') return false;
    if (grant.v !== 1) return false;
    if (String(grant.space_id) !== String(spaceId)) return false;
    if (String(grant.grantee_device_id) !== String(actorId)) return false;
    if (!Array.isArray(grant.capabilities) || !grant.capabilities.includes(requiredCap)) return false;
    const issuedAt = Number(grant.issued_at);
    const expiresAt = Number(grant.expires_at);
    if (!Number.isFinite(issuedAt) || !Number.isFinite(expiresAt)) return false;
    if (now < issuedAt - 60_000) return false;
    if (now >= expiresAt) return false;
    const founderId = getSpaceFounderId(spaceId);
    if (!founderId || String(grant.founder_id) !== founderId) return false;
    const jwk = grant.founder_public_key_jwk;
    if (!jwk) return false;
    const derived = await deriveDeviceIdFromJwk(jwk);
    if (!deviceIdSelfCertifies(derived, grant.founder_id)) return false;
    return await verifyEcdsaSignatureWithJwk(jwk, String(grant.signature || ''), delegationGrantCanonical(grant));
  } catch {
    return false;
  }
}

// ── Tests ────────────────────────────────────────────────────────────────────

const SPACE = 'space-abc';
const T0 = 1_700_000_000_000;

const run = async () => {
  // 1) grantCanonical stabil + sortiert.
  const c1 = grantCanonical({ space_id: 'S', grantee_device_id: 'G', capabilities: ['manage'], issued_at: 1, expires_at: 2 });
  expect('grantCanonical Format', c1, 'space-cloud-delegation|S|G|manage|1|2');
  const cSortA = grantCanonical({ space_id: 'S', grantee_device_id: 'G', capabilities: ['b', 'a'], issued_at: 1, expires_at: 2 });
  const cSortB = grantCanonical({ space_id: 'S', grantee_device_id: 'G', capabilities: ['a', 'b'], issued_at: 1, expires_at: 2 });
  expect('grantCanonical sortiert Capabilities reihenfolge-unabhängig', cSortA, cSortB);

  const founder = await generateIdentity();
  const member = await generateIdentity();
  const founderId = founder.deviceId;
  const getFounder = () => founderId;

  // 2) Roundtrip — gültiger Grant verifiziert.
  const grant = await createDelegationGrant({
    spaceId: SPACE, granteeDeviceId: member.deviceId, capabilities: [CAP_MANAGE],
    signingPrivateJwk: founder.privateKeyJwk, founderDeviceId: founderId,
    founderPublicKeyJwk: founder.publicKeyJwk, now: T0,
  });
  expect('Roundtrip — gültiger Grant', await verifyDelegationGrant(getFounder, SPACE, member.deviceId, grant, CAP_MANAGE, T0 + DAY_MS), true);

  // 3) abgelaufen.
  expect('abgelaufener Grant → ungültig', await verifyDelegationGrant(getFounder, SPACE, member.deviceId, grant, CAP_MANAGE, T0 + 31 * DAY_MS), false);

  // 4) falsches Haus.
  expect('falsches Haus → ungültig', await verifyDelegationGrant(getFounder, 'space-other', member.deviceId, grant, CAP_MANAGE, T0 + DAY_MS), false);

  // 5) falsches Gerät (grantee != actor).
  expect('falsches Gerät → ungültig', await verifyDelegationGrant(getFounder, SPACE, 'AC-DE-AD-BE-EF-00-11-22-33-44-55-66', grant, CAP_MANAGE, T0 + DAY_MS), false);

  // 6) fehlende Capability.
  expect('fehlende Capability → ungültig', await verifyDelegationGrant(getFounder, SPACE, member.deviceId, grant, 'admin-super', T0 + DAY_MS), false);

  // 7) gefälschte Founder-ID — der Server kennt einen ANDEREN Gründer, der
  //    mitgelieferte Schlüssel hasht nicht zur behaupteten founder_id.
  const imposter = await generateIdentity();
  const forged = await createDelegationGrant({
    spaceId: SPACE, granteeDeviceId: member.deviceId, capabilities: [CAP_MANAGE],
    signingPrivateJwk: imposter.privateKeyJwk, founderDeviceId: founderId, // behauptet echten Gründer …
    founderPublicKeyJwk: imposter.publicKeyJwk, now: T0, // … legt aber seinen eigenen Schlüssel bei
  });
  expect('gefälschte Founder-ID → ungültig', await verifyDelegationGrant(getFounder, SPACE, member.deviceId, forged, CAP_MANAGE, T0 + DAY_MS), false);

  // 8) verfälschter Grant — expires_at nach Signatur manipuliert (verlängert).
  const tampered = { ...grant, expires_at: grant.expires_at + 365 * DAY_MS };
  expect('manipulierte expires_at → Signatur ungültig', await verifyDelegationGrant(getFounder, SPACE, member.deviceId, tampered, CAP_MANAGE, T0 + DAY_MS), false);

  if (failed) {
    console.error('\nFEHLGESCHLAGEN');
    process.exit(1);
  }
  console.log('\nAlle Delegation-Checks bestanden.');
};

run().catch((err) => { console.error(err); process.exit(1); });
