/**
 * 3301 (H2b): the account key of a further identity.
 *
 * Everything a Haus signs touch-free runs over the account-key chain
 * (`account-key-cert.ts`): the member id hashes to the device key, the device
 * key certifies the account key, the account key signs. A Haus that knows the
 * person under a profile must see the PROFILE's chain — the main account key
 * under a profile's member id would link the two outward, and its cert (made
 * by the main device key) would fail every check from the profile's id.
 *
 * So each further identity has an account key of its own, the same on all the
 * devices that carry it, kept in its key store (`keys.ts`, never in a profile's
 * put-away stand). Each of those devices certifies it with its own key for the
 * identity; the certs of the siblings are kept too — the member-device proof
 * lists the siblings with them (`space-member-devices.ts`).
 *
 * How the devices of an identity agree, over the main identity's device sync
 * (end-to-end, own devices only — the channel the join uses):
 *   - `hello` (public): „I carry identity I as device d with key k; my account
 *     key is A (made at t), here is my cert". A device that carries I keeps the
 *     cert when A is its own key too, and answers once with its own hello.
 *   - Two devices with different keys: the older key wins (the main account
 *     key's rule). The holder of the winning key sends it SEALED to the other
 *     device's identity key (`key`) — a device that does not carry the identity
 *     never gets it, it cannot open the seal and is not addressed.
 *   - The device that took the older key certifies it anew and says hello again.
 * 7107: a hello also brings the device's public Signal bundle for the identity.
 * The receiver checks it, keeps it and hands it to the members of the
 * identity's Häuser in the roster, so they reach that device before it has
 * opened the Haus itself.
 * A hidden identity (2.7.4) says nothing by itself and takes nothing.
 *
 * 5457: the rules — the canonical key form, which cert and binding belong to
 * the CURRENT key, the siblings' certs, who speaks, which key is older, what
 * a hello and a gift change — are card 2's part `identityRegistry` (`held`,
 * `siblings`, `speaks`, `event`, `hello`, `gift`, `fresh`, `stamp`); this
 * file keeps the key store, the crypto, the calendar and the channel.
 */

import { exportKeyPairAsJWK, generateIdentityKeyPair, signData } from '@/app/auth/crypto';
import { decryptStringFromSender, encryptStringForRecipient } from '@/app/lib/cross-owner-crypto';
import { hereText, num } from '@/app/lib/core/identity-places-core';
import { asText, registryAsk } from '@/app/lib/core/identity-registry-core';
import type { PeerBundleOffer } from '@/app/lib/space-bundle-exchange';
import { oneRun } from '@/app/lib/one-run';
import { loadLocalSignalBundle, saveSiblingBundle } from '@/app/lib/signal/local-bundle-mirror';
import { readIdentityKeys, writeIdentityKeys, type IdentityAccountKey, type IdentityKeys, type IdentitySiblingCert } from './keys';

/** Fired when an identity's account key or its siblings' certs changed here. */
export const IDENTITY_ACCOUNT_CHANGED_EVENT = 'aregoland-identity-account-changed';

/** 7107: another device of an identity sent Signal keys the others do not know yet (detail `{ deviceId }`). */
export const IDENTITY_SIBLING_BUNDLE_EVENT = 'aregoland-identity-sibling-bundle';

function changed(): void {
  try { if (typeof window !== 'undefined') window.dispatchEvent(new Event(IDENTITY_ACCOUNT_CHANGED_EVENT)); } catch { /* no window */ }
}

/** The keys as they cross (`null` without any). */
const keysText = (identityId: string): string => asText(readIdentityKeys(identityId));

/** The device's signature of the identity's CURRENT account key in `slot`, or null. */
function heldSig(identityId: string, slot: 'accountKeyCert' | 'deviceBinding'): string | null {
  const held = registryAsk<{ sig?: string } | null>('held', { keys: keysText(identityId), slot });
  if (held === null) return null;
  return held.sig === undefined ? (undefined as unknown as null) : (JSON.parse(held.sig) as string);
}

/** Write a signature into `slot` — only while `publicKeyJwk` is still the identity's key. */
function stampSig(identityId: string, publicKeyJwk: JsonWebKey, slot: 'accountKeyCert' | 'deviceBinding', sig: string): boolean {
  const now = readIdentityKeys(identityId);
  if (!now) return false;
  const plan = registryAsk<{ keys: string } | null>('stamp', { keys: asText(now), key: asText(publicKeyJwk), slot, sig });
  return !!plan && writeIdentityKeys(JSON.parse(plan.keys) as IdentityKeys);
}

/** The identity's public account key, or null while it has none here. */
export function identityAccountPublicKey(identityId: string): JsonWebKey | null {
  return readIdentityKeys(identityId)?.accountKey?.publicKeyJwk ?? null;
}

/** Sign with the identity's account key (raw ECDSA, Base64) — null without one. */
export async function signWithIdentityAccountKey(identityId: string, data: string): Promise<string | null> {
  const key = readIdentityKeys(identityId)?.accountKey;
  if (!key) return null;
  try {
    return await signData({ keyType: 'jwk', privateKeyJwk: key.privateKeyJwk }, data);
  } catch {
    return null;
  }
}

/** This device's cert of the identity's CURRENT account key, or null. */
export function identityAccountKeyCertSig(identityId: string): string | null {
  return heldSig(identityId, 'accountKeyCert');
}

/** Make the identity's account key on first need (kept; a sibling's older one replaces it). */
export async function ensureIdentityAccountKey(identityId: string): Promise<IdentityAccountKey | null> {
  const keys = readIdentityKeys(identityId);
  if (!keys) return null;
  if (keys.accountKey) return keys.accountKey;
  const pair = await generateIdentityKeyPair();
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  const accountKey: IdentityAccountKey = { publicKeyJwk, privateKeyJwk, createdAt: new Date().toISOString() };
  const now = readIdentityKeys(identityId);
  if (!now) return null;
  const plan = registryAsk<{ keys: string } | null>('fresh', { keys: asText(now), key: asText(accountKey) });
  if (!plan) return now.accountKey!;
  return writeIdentityKeys(JSON.parse(plan.keys) as IdentityKeys) ? accountKey : null;
}

/** This device certifies the identity's account key with its key for the identity (software, no touch). */
export async function ensureIdentityAccountKeyCert(identityId: string): Promise<string | null> {
  const existing = identityAccountKeyCertSig(identityId);
  if (existing) return existing;
  return oneRun(`identity-cert:${identityId}`, () => issueIdentityCert(identityId));
}

async function issueIdentityCert(identityId: string): Promise<string | null> {
  const key = await ensureIdentityAccountKey(identityId);
  const keys = readIdentityKeys(identityId);
  if (!key || !keys) return null;
  try {
    const { accountKeyCertPayload } = await import('@/app/lib/account-key-cert');
    const sig = await signData({ keyType: 'jwk', privateKeyJwk: keys.privateKeyJwk }, accountKeyCertPayload(key.publicKeyJwk));
    if (!stampSig(identityId, key.publicKeyJwk, 'accountKeyCert', sig)) return null;
    changed();
    return sig;
  } catch {
    return null;
  }
}

/**
 * 3301 (H4d): the identity's account key signs this device's id for it — the
 * second half of the anchor a contact binds (`provenAccountAnchor`). Kept in
 * the key store so the (synchronous) share payload can carry it.
 */
export function identityDeviceBindingSig(identityId: string): string | null {
  return heldSig(identityId, 'deviceBinding');
}

export async function ensureIdentityDeviceBinding(identityId: string): Promise<string | null> {
  const existing = identityDeviceBindingSig(identityId);
  if (existing) return existing;
  return oneRun(`identity-binding:${identityId}`, () => issueIdentityBinding(identityId));
}

async function issueIdentityBinding(identityId: string): Promise<string | null> {
  const key = await ensureIdentityAccountKey(identityId);
  const keys = readIdentityKeys(identityId);
  if (!key || !keys) return null;
  try {
    const { accountDeviceBindingPayload } = await import('@/app/lib/account-key-cert');
    const sig = await signData({ keyType: 'jwk', privateKeyJwk: key.privateKeyJwk }, accountDeviceBindingPayload(keys.deviceId));
    return stampSig(identityId, key.publicKeyJwk, 'deviceBinding', sig) ? sig : null;
  } catch {
    return null;
  }
}

/** The siblings' certs of the identity's CURRENT account key (for the member-device proof). */
export function identitySiblingCerts(identityId: string): IdentitySiblingCert[] {
  const keys = readIdentityKeys(identityId);
  return registryAsk<number[]>('siblings', { keys: asText(keys) }).map((i) => keys!.siblingCerts![i]);
}

// ── Agreeing among the identity's devices ───────────────────────────────────

export interface IdentityAccountHello {
  kind: 'hello';
  identityId: string;
  /** The sender's device id under the identity. */
  deviceId: string;
  publicKeyJwk: JsonWebKey;
  accountKeyJwk: JsonWebKey;
  createdAt: string;
  cert: string;
  /** 7107: the sender's signed Signal bundle for the identity — absent from an older app or before its keys are up. */
  bundle?: PeerBundleOffer['bundle'];
  /** An answer to a hello — never answered again. */
  reply?: boolean;
}

export interface IdentityAccountKeyGift {
  kind: 'key';
  identityId: string;
  /** The receiving device's id under the identity (the seal is made for its key). */
  deviceId: string;
  sealed: string;
}

/** The device sync (main identity only, like the join). Tests replace it. */
export interface IdentityAccountChannel {
  broadcast(payload: IdentityAccountHello): void;
  sendTo(fromDeviceId: string, payload: IdentityAccountHello | IdentityAccountKeyGift): void;
}

let channel: IdentityAccountChannel | null = null;
export function setIdentityAccountChannel(next: IdentityAccountChannel | null): void { channel = next; }

/** Only on the main identity's device sync, never for a hidden identity. */
function speaks(identityId: string): boolean {
  return registryAsk<boolean>('speaks', { here: hereText(), identity: identityId });
}

async function buildHello(identityId: string, reply: boolean): Promise<IdentityAccountHello | null> {
  const cert = await ensureIdentityAccountKeyCert(identityId);
  const keys = readIdentityKeys(identityId);
  if (!cert || !keys?.accountKey) return null;
  const bundle = loadLocalSignalBundle(keys.deviceId);
  return {
    kind: 'hello', identityId, deviceId: keys.deviceId, publicKeyJwk: keys.publicKeyJwk,
    accountKeyJwk: keys.accountKey.publicKeyJwk, createdAt: keys.accountKey.createdAt, cert,
    ...(bundle ? { bundle } : {}),
    ...(reply ? { reply: true } : {}),
  };
}

/** Say hello for one identity to all own devices. */
export async function announceIdentityAccount(identityId: string): Promise<boolean> {
  if (!channel || !speaks(identityId)) return false;
  const hello = await buildHello(identityId, false);
  if (!hello) return false;
  channel.broadcast(hello);
  return true;
}

/** `"hello"`, `"key"`, or null for anything else on the channel. */
function eventKind(v: unknown): 'hello' | 'key' | null {
  return registryAsk<'hello' | 'key' | null>('event', { payload: asText(v) });
}

/**
 * 7107: learn and keep the sibling's bundle (`learnPeerBundleOffer` checks it
 * against the device id the cert was checked for). `true` when the Haus
 * members have to hear of it.
 */
async function keepSiblingBundle(hello: IdentityAccountHello): Promise<boolean> {
  if (!hello.bundle) return false;
  const offer: PeerBundleOffer = { publicKeyJwk: hello.publicKeyJwk, bundle: hello.bundle };
  const { learnPeerBundleOffer } = await import('@/app/lib/space-bundle-exchange');
  if (!(await learnPeerBundleOffer(hello.deviceId, offer)).ok) return false;
  return !!readIdentityKeys(hello.identityId) && saveSiblingBundle(hello.identityId, hello.deviceId, offer);
}

/** A hello from another own device. */
export async function takeIdentityAccountHello(hello: IdentityAccountHello, fromDeviceId: string): Promise<'kept' | 'gave' | 'waits' | 'ignored'> {
  if (!speaks(hello.identityId)) return 'ignored';
  const local = await ensureIdentityAccountKey(hello.identityId);
  const keys = readIdentityKeys(hello.identityId);
  if (!local || !keys || hello.deviceId === keys.deviceId) return 'ignored';
  const { verifyAccountKeyCertificate } = await import('@/app/lib/account-key-cert');
  // The sender's device key hashes to its id under the identity and certifies the key it names.
  if (!(await verifyAccountKeyCertificate({
    deviceId: hello.deviceId, identityPublicKeyJwk: hello.publicKeyJwk,
    accountKeyJwk: hello.accountKeyJwk, accountKeyCert: hello.cert,
  }))) return 'ignored';
  // Before the plan: the Haus push that `changed()` starts must find it kept.
  const newBundle = await keepSiblingBundle(hello);
  const now = readIdentityKeys(hello.identityId);
  if (!now) return 'ignored';
  const plan = registryAsk<{ outcome: 'kept'; keys: string; changed: boolean } | { outcome: 'gave' | 'waits' }>('hello', {
    keys: asText(now), local: asText(local), hello: asText(hello),
    helloAt: num(Date.parse(hello.createdAt)), localAt: num(Date.parse(local.createdAt)),
  });
  if (plan.outcome === 'kept') {
    writeIdentityKeys(JSON.parse(plan.keys) as IdentityKeys);
    if (plan.changed) changed();
    if (newBundle) {
      try { window.dispatchEvent(new CustomEvent(IDENTITY_SIBLING_BUNDLE_EVENT, { detail: { deviceId: hello.deviceId } })); } catch { /* no window */ }
    }
  } else if (plan.outcome === 'gave') {
    // Mine is older: it goes to that device, sealed to its key for the identity.
    const sealed = await encryptStringForRecipient(hello.deviceId, hello.publicKeyJwk, JSON.stringify(local));
    channel?.sendTo(fromDeviceId, { kind: 'key', identityId: hello.identityId, deviceId: hello.deviceId, sealed });
  }
  // 'waits': theirs is older — my hello tells them, their key comes sealed.
  const outcome = plan.outcome;
  if (!hello.reply) {
    const answer = await buildHello(hello.identityId, true);
    if (answer) channel?.sendTo(fromDeviceId, answer);
  }
  return outcome;
}

/** The identity's older account key, sealed to this device. */
export async function takeIdentityAccountKeyGift(gift: IdentityAccountKeyGift): Promise<boolean> {
  if (!speaks(gift.identityId)) return false;
  const keys = readIdentityKeys(gift.identityId);
  if (!keys || gift.deviceId !== keys.deviceId) return false;
  let incoming: unknown;
  try {
    incoming = JSON.parse(await decryptStringFromSender(keys.privateKeyJwk, keys.deviceId, gift.sealed));
  } catch {
    return false;
  }
  const at = (v: unknown) => num(Date.parse(v as string));
  const plan = registryAsk<{ keys: string } | null>('gift', {
    keys: asText(keys), incoming: asText(incoming),
    incomingAt: at((incoming as { createdAt?: unknown } | null)?.createdAt), localAt: at(keys.accountKey?.createdAt),
  });
  if (!plan || !writeIdentityKeys(JSON.parse(plan.keys) as IdentityKeys)) return false;
  changed();
  await ensureIdentityDeviceBinding(gift.identityId);
  await announceIdentityAccount(gift.identityId);
  return true;
}

/** Hand a device-sync payload in (`identity_account` events). */
export function takeIdentityAccountEvent(payload: unknown, fromDeviceId: string): void {
  const kind = eventKind(payload);
  if (kind === 'hello') void takeIdentityAccountHello(payload as IdentityAccountHello, fromDeviceId).catch(() => 'ignored');
  else if (kind === 'key') void takeIdentityAccountKeyGift(payload as IdentityAccountKeyGift).catch(() => false);
}
