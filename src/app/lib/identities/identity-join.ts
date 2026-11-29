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
 *
 * Since 5458 (cover 4455) the rules — which pending entries stay, who is asked
 * for and when again, the grant's checks, the signed text and the grant
 * itself, the answer's checks with the eudiHash match, the keys and the
 * profile laid down, the events told apart — are card 2's part
 * `identityJoin` (`core/src/cards/account/identity_join.rs`); this file makes
 * the keys, signs, seals, opens, links and keeps the list.
 */

import { generateIdentityKeyPair, deriveDeviceId, exportKeyPairAsJWK, signData } from '@/app/auth/crypto';
import { getEudiHash, linkDeviceIntoProfile } from '@/app/auth/identity';
import { generateAccountSecret } from '@/app/auth/account-secret';
import { decryptStringFromSender, encryptStringForRecipient } from '@/app/lib/cross-owner-crypto';
import { getDeviceSync } from '@/app/lib/device-sync';
import { localKey, readLocalList, writeLocalList } from '@/app/lib/local-store';
import { queryCard, CoreCard } from '@/app/lib/core/app-core';
import { ensureProfileAccountSecret, listProfiles, placeJoinedProfile } from '@/app/lib/profiles';
import { getIdentity, listIdentities, updateIdentity } from './registry';
import { readIdentityKeys, writeIdentityKeys, type IdentityKeys } from './keys';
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

/** One question of card 2's part `identityJoin` (`core/src/cards/account/identity_join.rs`). */
function ask<T>(q: string, question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { identityJoin: { q, ...question } });
}

const asText = (v: unknown): string => JSON.stringify(v) ?? 'null';

/** The stored pending list as it is read; the core keeps the entries by shape. */
function storedPending(): string {
  return asText(readLocalList<unknown>(PENDING_KEY));
}

function readPending(drop?: string): PendingJoin[] {
  return JSON.parse(ask<string>('pending', { list: storedPending(), ...(drop === undefined ? {} : { drop }) })) as PendingJoin[];
}

function writePending(list: PendingJoin[]): boolean {
  return writeLocalList(PENDING_KEY, list);
}

/** Does this device carry the identity already (keys or a profile entry)? */
function carried(identityId: string): boolean {
  return !!readIdentityKeys(identityId) || listProfiles().some((p) => p.id === identityId);
}

interface AskStep { record: number; make: boolean; own: number; send: boolean }

/**
 * Ask for every identity this device does not carry yet. Makes the key pair
 * once and keeps it while pending; asks again after {@link ASK_AGAIN_MS}.
 * The core says which (and which pending entries stay); the web makes the
 * keys, keeps the list and sends.
 */
export async function askForMissingIdentities(now = Date.now()): Promise<number> {
  const records = listIdentities();
  const plan = ask<{ pending: string; steps: AskStep[] } | null>('ask', {
    main: onMainIdentity(), records: asText(records), pending: storedPending(), carried: records.map((r) => carried(r.id)), now,
  });
  if (!plan) return 0;
  const pending = JSON.parse(plan.pending) as PendingJoin[];
  let asked = 0;
  for (const step of plan.steps) {
    if (step.make) {
      const pair = await generateIdentityKeyPair();
      const deviceId = await deriveDeviceId(pair.publicKey);
      const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
      pending.push({ identityId: records[step.record].id, deviceId, publicKeyJwk, privateKeyJwk, askedAt: 0 });
      if (!writePending(pending)) return asked;
    }
    if (!step.send) continue;
    const own = pending[step.own];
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
  const record = getIdentity(request.identityId);
  const keys = readIdentityKeys(request.identityId);
  const timestamp = new Date().toISOString();
  const checked = ask<{ signs: string; recovery: boolean } | null>('grant', {
    main: onMainIdentity(), record: asText(record), keys: asText(keys), request: asText(request), at: timestamp,
  });
  if (!checked || !keys) return null;
  // The identity's account secret: one for all its devices. A profile that never
  // started its sync has none yet — it gets it now, in its own stand too.
  // 3505: a Haus profile made by the join dialog (`createSeparatedProfile`) has
  // no put-away stand at all, so `ensureProfileAccountSecret` answers null — and
  // every sibling's request went unanswered: the profile, and with it every
  // house joined under it, never reached the person's second device. Such an
  // identity gets its secret here, kept with its keys.
  const secret = keys.accountSecret ?? ensureProfileAccountSecret(request.identityId, generateAccountSecret) ?? generateAccountSecret();
  if (!keys.accountSecret && !writeIdentityKeys({ ...keys, accountSecret: secret })) return null;
  const signature = await signData({ keyType: 'jwk', privateKeyJwk: keys.privateKeyJwk }, JSON.parse(checked.signs) as string);
  const sealed = await encryptStringForRecipient(request.deviceId, request.publicKeyJwk, secret);
  const sealedRecovery = checked.recovery
    ? await encryptStringForRecipient(request.deviceId, request.publicKeyJwk, JSON.stringify(keys.recoveryPrivateJwk))
    : undefined;
  const grant = JSON.parse(ask<string>('grantOf', {
    request: asText(request), keys: asText(keys), at: timestamp, signature, sealed, ...(sealedRecovery ? { sealedRecovery } : {}),
  })) as JoinGrant;
  getDeviceSync().sendEventTo(fromDeviceId, { type: 'identity_join', payload: grant, ts: timestamp });
  return grant;
}

/** The answer to this device's request: link into the cluster, keep the keys, lay the profile down. */
export async function completeJoin(grant: JoinGrant): Promise<boolean> {
  // Only for an own pending request, and only into the person's own anchor.
  const checked = ask<{ own: string; recovery: boolean } | null>('complete', {
    main: onMainIdentity(), pending: storedPending(), grant: asText(grant), eudi: getEudiHash(),
  });
  if (!checked) return false;
  const own = JSON.parse(checked.own) as PendingJoin;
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
  let recovery: string | null = null;
  if (checked.recovery) {
    // `JSON.parse` reads what opened as its text.
    try { recovery = String(await decryptStringFromSender(own.privateKeyJwk, own.deviceId, grant.sealedRecovery as string)); } catch { recovery = null; }
  }
  const done = ask<{ keys: string; place: string; change: string | null }>('joined', {
    own: checked.own, grant: asText(grant), secret, ...(recovery === null ? {} : { recovery }), record: asText(record), alId,
  });
  if (!writeIdentityKeys(JSON.parse(done.keys) as IdentityKeys)) return false;
  placeJoinedProfile(JSON.parse(done.place) as Parameters<typeof placeJoinedProfile>[0]);
  if (done.change !== null) updateIdentity(grant.identityId, JSON.parse(done.change) as Parameters<typeof updateIdentity>[1]);
  writePending(readPending(grant.identityId));
  return true;
}

let wired = false;

export function initIdentityJoin(): void {
  if (wired) return;
  wired = true;
  getDeviceSync().onEvent((event, fromDeviceId) => {
    if (event.type !== 'identity_join') return;
    const kind = ask<'request' | 'grant' | null>('kind', { payload: asText(event.payload) });
    if (kind === 'request') void grantJoin(event.payload as JoinRequest, fromDeviceId).catch(() => null);
    else if (kind === 'grant') void completeJoin(event.payload as JoinGrant).catch(() => false);
  });
  onOwnIdentityTakenOver(() => { void askForMissingIdentities().catch(() => 0); });
  void askForMissingIdentities().catch(() => 0);
  if (typeof setInterval !== 'undefined') {
    setInterval(() => { void askForMissingIdentities().catch(() => 0); }, ASK_AGAIN_MS);
  }
}
