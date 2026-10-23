/**
 * 3301 (F3): an own identity comes onto another own device.
 *
 * Aras (3217): profiles live on all of the person's devices. Every device makes
 * its OWN key for the identity — no private key ever travels (Leitbild „Der
 * Schlüssel bleibt auf dem Gerät"). The server lets a device into a profile's
 * cluster only with the signature of a device that already carries the profile
 * (`/identity/link` with `profile_root` + `profile_proof`, F2), so the join is a
 * short exchange between two own devices over the main identity's device sync
 * (already end-to-end, own devices only):
 *
 *   1. B learns of an identity it does not carry (the pot `own_identities`),
 *      makes a key pair for it and asks: `request {identityId, deviceId, publicKeyJwk}`.
 *   2. A device A that carries it signs B in —
 *      `<A's id>identity_link_profile<B's id><hash><root><ts>` — with the
 *      identity's key and seals the identity's account secret to B's new key:
 *      `grant {…, proof, timestamp, sealed}` (live, to B only).
 *   3. B links itself into the cluster within the five minutes the server
 *      allows, stores its keys (`keys.ts`) and lays the profile down
 *      (`placeJoinedProfile`). Its data come over the profile's own sync.
 *
 * Only while both run the main identity (a put-away profile's device sync is
 * not this channel). A request stays pending and is asked again every ten
 * minutes until a device answers. Hidden identities are never asked for nor
 * granted by themselves (2.7.4).
 */

import { generateIdentityKeyPair, deriveDeviceId, exportKeyPairAsJWK, signData } from '@/app/auth/crypto';
import { getEudiHash, linkDeviceIntoProfile } from '@/app/auth/identity';
import { generateAccountSecret } from '@/app/auth/account-secret';
import { decryptStringFromSender, encryptStringForRecipient } from '@/app/lib/cross-owner-crypto';
import { getDeviceSync } from '@/app/lib/device-sync';
import { localKey, readLocalList, writeLocalList } from '@/app/lib/local-store';
import { ensureProfileAccountSecret, listProfiles, placeJoinedProfile } from '@/app/lib/profiles';
import { getIdentity, listIdentities, updateIdentity } from './registry';
import { readIdentityKeys, writeIdentityKeys } from './keys';
import { onMainIdentity, onOwnIdentityTakenOver } from './identity-list-sync';

/** Name of the pending key — `profiles.ts` keeps it out of a profile's put-away stand. */
export const IDENTITY_JOIN_PENDING_KEY_NAME = 'aregoland_identity_join_pending';

const PENDING_KEY = localKey(IDENTITY_JOIN_PENDING_KEY_NAME, {
  stays: 'secret',
  why: 'Schlüsselpaar dieses Geräts für eine eigene Identität, bis ein eigenes Gerät es in deren Verbund aufgenommen hat.',
});

const ASK_AGAIN_MS = 10 * 60_000;

interface PendingJoin {
  identityId: string;
  deviceId: string;
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
  askedAt: number;
}

interface JoinRequest {
  kind: 'request';
  identityId: string;
  deviceId: string;
  publicKeyJwk: JsonWebKey;
}

interface JoinGrant {
  kind: 'grant';
  identityId: string;
  deviceId: string;
  eudiHash: string;
  profileRoot: string;
  timestamp: string;
  proof: { device_id: string; public_key_jwk: JsonWebKey; signature: string };
  sealed: string;
  /** 3301 (F4): the identity's recovery key (private JWK as JSON), sealed like the secret. */
  sealedRecovery?: string;
}

function readPending(): PendingJoin[] {
  return readLocalList<PendingJoin>(PENDING_KEY).filter((p) =>
    p && typeof p.identityId === 'string' && typeof p.deviceId === 'string' && !!p.privateKeyJwk && !!p.publicKeyJwk);
}

function writePending(list: PendingJoin[]): boolean {
  return writeLocalList(PENDING_KEY, list);
}

/** Does this device carry the identity already (keys or a profile entry)? */
function carried(identityId: string): boolean {
  return !!readIdentityKeys(identityId) || listProfiles().some((p) => p.id === identityId);
}

/**
 * Ask for every identity this device does not carry yet. Makes the key pair
 * once and keeps it while pending; asks again after {@link ASK_AGAIN_MS}.
 */
export async function askForMissingIdentities(now = Date.now()): Promise<number> {
  if (!onMainIdentity()) return 0;
  // 3301 (F7): pending only for identities still listed and not carried here —
  // a deleted identity's key pair goes.
  const listed = new Set(listIdentities().map((r) => r.id));
  let pending = readPending().filter((p) => listed.has(p.identityId) && !carried(p.identityId));
  let asked = 0;
  for (const record of listIdentities()) {
    if (record.hidden || carried(record.id)) continue;
    let own = pending.find((p) => p.identityId === record.id);
    if (!own) {
      const pair = await generateIdentityKeyPair();
      const deviceId = await deriveDeviceId(pair.publicKey);
      const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
      own = { identityId: record.id, deviceId, publicKeyJwk, privateKeyJwk, askedAt: 0 };
      pending = [...pending, own];
      if (!writePending(pending)) return asked;
    }
    if (now - own.askedAt < ASK_AGAIN_MS) continue;
    const request: JoinRequest = { kind: 'request', identityId: own.identityId, deviceId: own.deviceId, publicKeyJwk: own.publicKeyJwk };
    void getDeviceSync().broadcast({ type: 'identity_join', payload: request, ts: new Date(now).toISOString() });
    own.askedAt = now;
    asked++;
  }
  writePending(pending);
  return asked;
}

/** A sibling asks for an identity this device carries: sign it in. */
export async function grantJoin(request: JoinRequest, fromDeviceId: string): Promise<JoinGrant | null> {
  if (!onMainIdentity()) return null;
  const record = getIdentity(request.identityId);
  const keys = readIdentityKeys(request.identityId);
  if (!record || record.hidden || !keys) return null;
  if (!request.deviceId || !request.publicKeyJwk || request.deviceId === keys.deviceId) return null;
  // The identity's account secret: one for all its devices. A profile that never
  // started its sync has none yet — it gets it now, in its own stand too.
  // 3505: a Haus profile made by the join dialog (`createSeparatedProfile`) has
  // no put-away stand at all, so `ensureProfileAccountSecret` answers null — and
  // every sibling's request went unanswered: the profile, and with it every
  // house joined under it, never reached the person's second device. Such an
  // identity gets its secret here, kept with its keys.
  const secret = keys.accountSecret ?? ensureProfileAccountSecret(request.identityId, generateAccountSecret) ?? generateAccountSecret();
  if (!keys.accountSecret && !writeIdentityKeys({ ...keys, accountSecret: secret })) return null;
  const timestamp = new Date().toISOString();
  const signature = await signData(
    { keyType: 'jwk', privateKeyJwk: keys.privateKeyJwk },
    keys.deviceId + 'identity_link_profile' + request.deviceId + keys.eudiHash + keys.profileRoot + timestamp,
  );
  const sealed = await encryptStringForRecipient(request.deviceId, request.publicKeyJwk, secret);
  const sealedRecovery = keys.recoveryPrivateJwk
    ? await encryptStringForRecipient(request.deviceId, request.publicKeyJwk, JSON.stringify(keys.recoveryPrivateJwk))
    : undefined;
  const grant: JoinGrant = {
    kind: 'grant',
    identityId: request.identityId,
    deviceId: request.deviceId,
    eudiHash: keys.eudiHash,
    profileRoot: keys.profileRoot,
    timestamp,
    proof: { device_id: keys.deviceId, public_key_jwk: keys.publicKeyJwk, signature },
    sealed,
    ...(sealedRecovery ? { sealedRecovery } : {}),
  };
  getDeviceSync().sendEventTo(fromDeviceId, { type: 'identity_join', payload: grant, ts: timestamp });
  return grant;
}

/** The answer to this device's request: link into the cluster, keep the keys, lay the profile down. */
export async function completeJoin(grant: JoinGrant): Promise<boolean> {
  if (!onMainIdentity()) return false;
  const pending = readPending();
  const own = pending.find((p) => p.identityId === grant.identityId && p.deviceId === grant.deviceId);
  if (!own) return false;
  // Only into the person's own anchor — never a grant that names another one.
  if (!grant.eudiHash || grant.eudiHash !== getEudiHash()) return false;
  let secret: string;
  try {
    secret = await decryptStringFromSender(own.privateKeyJwk, own.deviceId, grant.sealed);
  } catch {
    return false;
  }
  if (!secret) return false;
  let alId: string | null = null;
  try {
    alId = await linkDeviceIntoProfile({
      deviceId: own.deviceId,
      publicKeyJwk: own.publicKeyJwk,
      privateKeyJwk: own.privateKeyJwk,
      eudiHash: grant.eudiHash,
      profileRoot: grant.profileRoot,
      timestamp: grant.timestamp,
      proof: grant.proof,
    });
  } catch {
    return false;
  }
  const record = getIdentity(grant.identityId);
  // 3301 (F4): the identity's recovery key, when the granting device has one.
  let recoveryPrivateJwk: JsonWebKey | null = null;
  if (grant.sealedRecovery) {
    try {
      const parsed = JSON.parse(await decryptStringFromSender(own.privateKeyJwk, own.deviceId, grant.sealedRecovery)) as JsonWebKey;
      if (parsed && typeof parsed === 'object' && parsed.d && parsed.x && parsed.y) recoveryPrivateJwk = parsed;
    } catch { recoveryPrivateJwk = null; }
  }
  if (!writeIdentityKeys({
    identityId: grant.identityId,
    deviceId: own.deviceId,
    publicKeyJwk: own.publicKeyJwk,
    privateKeyJwk: own.privateKeyJwk,
    eudiHash: grant.eudiHash,
    profileRoot: grant.profileRoot,
    accountSecret: secret,
    recoveryPrivateJwk,
    recoveryPublicJwk: recoveryPrivateJwk ? { kty: 'EC', crv: 'P-256', x: recoveryPrivateJwk.x, y: recoveryPrivateJwk.y } : null,
  })) return false;
  placeJoinedProfile({
    identityId: grant.identityId,
    deviceId: own.deviceId,
    publicKeyJwk: own.publicKeyJwk,
    privateKeyJwk: own.privateKeyJwk,
    eudiHash: grant.eudiHash,
    accountSecret: secret,
    nickname: record?.nickname ?? '',
    createdAt: record?.createdAt ?? '',
  });
  if (record) {
    updateIdentity(grant.identityId, {
      deviceIds: [...record.deviceIds.filter((d) => d !== own.deviceId), own.deviceId],
      alId: alId ?? record.alId,
    });
  }
  writePending(readPending().filter((p) => p.identityId !== grant.identityId));
  return true;
}

function isRequest(v: unknown): v is JoinRequest {
  const r = v as Partial<JoinRequest> | null;
  return !!r && r.kind === 'request' && typeof r.identityId === 'string' && typeof r.deviceId === 'string'
    && !!r.publicKeyJwk && typeof r.publicKeyJwk === 'object';
}

function isGrant(v: unknown): v is JoinGrant {
  const g = v as Partial<JoinGrant> | null;
  return !!g && g.kind === 'grant' && typeof g.identityId === 'string' && typeof g.deviceId === 'string'
    && typeof g.eudiHash === 'string' && typeof g.profileRoot === 'string' && typeof g.timestamp === 'string'
    && typeof g.sealed === 'string' && !!g.proof && typeof g.proof.signature === 'string';
}

let wired = false;

export function initIdentityJoin(): void {
  if (wired) return;
  wired = true;
  getDeviceSync().onEvent((event, fromDeviceId) => {
    if (event.type !== 'identity_join') return;
    if (isRequest(event.payload)) void grantJoin(event.payload, fromDeviceId).catch(() => null);
    else if (isGrant(event.payload)) void completeJoin(event.payload).catch(() => false);
  });
  onOwnIdentityTakenOver(() => { void askForMissingIdentities().catch(() => 0); });
  void askForMissingIdentities().catch(() => 0);
  if (typeof setInterval !== 'undefined') {
    setInterval(() => { void askForMissingIdentities().catch(() => 0); }, ASK_AGAIN_MS);
  }
}
