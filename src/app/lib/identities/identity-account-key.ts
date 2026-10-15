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
 * A hidden identity (2.7.4) says nothing by itself and takes nothing.
 */

import { exportKeyPairAsJWK, generateIdentityKeyPair, signData } from '@/app/auth/crypto';
import { decryptStringFromSender, encryptStringForRecipient } from '@/app/lib/cross-owner-crypto';
import { activeSignalIdentityId } from '@/app/lib/signal/identity-scope';
import { getIdentity } from './registry';
import { readIdentityKeys, writeIdentityKeys, type IdentityAccountKey, type IdentitySiblingCert } from './keys';

/** Fired when an identity's account key or its siblings' certs changed here. */
export const IDENTITY_ACCOUNT_CHANGED_EVENT = 'aregoland-identity-account-changed';

function changed(): void {
  try { if (typeof window !== 'undefined') window.dispatchEvent(new Event(IDENTITY_ACCOUNT_CHANGED_EVENT)); } catch { /* no window */ }
}

/** Canonical public form — the one `account-key.ts` and `account-key-cert.ts` use. */
function canonicalPub(jwk: JsonWebKey | null | undefined): string {
  if (!jwk) return '';
  return JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
}

/** Older wins; on a tie the smaller public key (the main account key's rule). */
function incomingWins(incoming: IdentityAccountKey, local: IdentityAccountKey | null | undefined): boolean {
  if (!local) return true;
  const ti = Date.parse(incoming.createdAt);
  const tl = Date.parse(local.createdAt);
  if (Number.isFinite(ti) && Number.isFinite(tl) && ti !== tl) return ti < tl;
  return canonicalPub(incoming.publicKeyJwk) < canonicalPub(local.publicKeyJwk);
}

function isAccountKey(v: unknown): v is IdentityAccountKey {
  const k = v as Partial<IdentityAccountKey> | null;
  return !!k && typeof k === 'object' && !!k.publicKeyJwk && !!k.privateKeyJwk
    && typeof k.privateKeyJwk.d === 'string' && typeof k.createdAt === 'string';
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
  const keys = readIdentityKeys(identityId);
  const pub = canonicalPub(keys?.accountKey?.publicKeyJwk);
  return pub && keys?.accountKeyCert?.pub === pub ? keys.accountKeyCert.sig : null;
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
  if (now.accountKey) return now.accountKey;
  return writeIdentityKeys({ ...now, accountKey, accountKeyCert: null, siblingCerts: [] }) ? accountKey : null;
}

/** This device certifies the identity's account key with its key for the identity (software, no touch). */
export async function ensureIdentityAccountKeyCert(identityId: string): Promise<string | null> {
  const existing = identityAccountKeyCertSig(identityId);
  if (existing) return existing;
  const key = await ensureIdentityAccountKey(identityId);
  const keys = readIdentityKeys(identityId);
  if (!key || !keys) return null;
  try {
    const { accountKeyCertPayload } = await import('@/app/lib/account-key-cert');
    const sig = await signData({ keyType: 'jwk', privateKeyJwk: keys.privateKeyJwk }, accountKeyCertPayload(key.publicKeyJwk));
    const now = readIdentityKeys(identityId);
    if (!now || canonicalPub(now.accountKey?.publicKeyJwk) !== canonicalPub(key.publicKeyJwk)) return null;
    if (!writeIdentityKeys({ ...now, accountKeyCert: { pub: canonicalPub(key.publicKeyJwk), sig } })) return null;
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
  const keys = readIdentityKeys(identityId);
  const pub = canonicalPub(keys?.accountKey?.publicKeyJwk);
  return pub && keys?.deviceBinding?.pub === pub ? keys.deviceBinding.sig : null;
}

export async function ensureIdentityDeviceBinding(identityId: string): Promise<string | null> {
  const existing = identityDeviceBindingSig(identityId);
  if (existing) return existing;
  const key = await ensureIdentityAccountKey(identityId);
  const keys = readIdentityKeys(identityId);
  if (!key || !keys) return null;
  try {
    const { accountDeviceBindingPayload } = await import('@/app/lib/account-key-cert');
    const sig = await signData({ keyType: 'jwk', privateKeyJwk: key.privateKeyJwk }, accountDeviceBindingPayload(keys.deviceId));
    const now = readIdentityKeys(identityId);
    if (!now || canonicalPub(now.accountKey?.publicKeyJwk) !== canonicalPub(key.publicKeyJwk)) return null;
    return writeIdentityKeys({ ...now, deviceBinding: { pub: canonicalPub(key.publicKeyJwk), sig } }) ? sig : null;
  } catch {
    return null;
  }
}

/** The siblings' certs of the identity's CURRENT account key (for the member-device proof). */
export function identitySiblingCerts(identityId: string): IdentitySiblingCert[] {
  const keys = readIdentityKeys(identityId);
  const pub = canonicalPub(keys?.accountKey?.publicKeyJwk);
  if (!pub) return [];
  return (keys?.siblingCerts ?? []).filter((c) => c.pub === pub && c.deviceId !== keys?.deviceId);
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

function speaks(identityId: string): boolean {
  if (activeSignalIdentityId() !== null) return false; // only on the main identity's device sync
  if (identityId === activeSignalIdentityId()) return false;
  return !getIdentity(identityId)?.hidden;
}

async function buildHello(identityId: string, reply: boolean): Promise<IdentityAccountHello | null> {
  const cert = await ensureIdentityAccountKeyCert(identityId);
  const keys = readIdentityKeys(identityId);
  if (!cert || !keys?.accountKey) return null;
  return {
    kind: 'hello', identityId, deviceId: keys.deviceId, publicKeyJwk: keys.publicKeyJwk,
    accountKeyJwk: keys.accountKey.publicKeyJwk, createdAt: keys.accountKey.createdAt, cert,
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

function isHello(v: unknown): v is IdentityAccountHello {
  const h = v as Partial<IdentityAccountHello> | null;
  return !!h && h.kind === 'hello' && typeof h.identityId === 'string' && typeof h.deviceId === 'string'
    && !!h.publicKeyJwk && !!h.accountKeyJwk && typeof h.createdAt === 'string' && typeof h.cert === 'string';
}

function isGift(v: unknown): v is IdentityAccountKeyGift {
  const g = v as Partial<IdentityAccountKeyGift> | null;
  return !!g && g.kind === 'key' && typeof g.identityId === 'string' && typeof g.deviceId === 'string'
    && typeof g.sealed === 'string';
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
  let outcome: 'kept' | 'gave' | 'waits';
  if (canonicalPub(hello.accountKeyJwk) === canonicalPub(local.publicKeyJwk)) {
    const entry: IdentitySiblingCert = {
      deviceId: hello.deviceId, publicKeyJwk: hello.publicKeyJwk, pub: canonicalPub(local.publicKeyJwk), cert: hello.cert,
    };
    const before = (keys.siblingCerts ?? []).find((c) => c.deviceId === hello.deviceId);
    writeIdentityKeys({ ...keys, siblingCerts: [...(keys.siblingCerts ?? []).filter((c) => c.deviceId !== hello.deviceId), entry] });
    if (before?.cert !== entry.cert || before?.pub !== entry.pub) changed();
    outcome = 'kept';
  } else if (!incomingWins({ publicKeyJwk: hello.accountKeyJwk, privateKeyJwk: {}, createdAt: hello.createdAt }, local)) {
    // Mine is older: it goes to that device, sealed to its key for the identity.
    const sealed = await encryptStringForRecipient(hello.deviceId, hello.publicKeyJwk, JSON.stringify(local));
    channel?.sendTo(fromDeviceId, { kind: 'key', identityId: hello.identityId, deviceId: hello.deviceId, sealed });
    outcome = 'gave';
  } else {
    // Theirs is older: my hello tells them, their key comes sealed.
    outcome = 'waits';
  }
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
  if (!isAccountKey(incoming) || !incomingWins(incoming, keys.accountKey)) return false;
  const pub = canonicalPub(incoming.publicKeyJwk);
  if (!writeIdentityKeys({
    ...keys,
    accountKey: { publicKeyJwk: incoming.publicKeyJwk, privateKeyJwk: incoming.privateKeyJwk, createdAt: incoming.createdAt },
    accountKeyCert: null,
    siblingCerts: (keys.siblingCerts ?? []).filter((c) => c.pub === pub),
  })) return false;
  changed();
  await ensureIdentityDeviceBinding(gift.identityId);
  await announceIdentityAccount(gift.identityId);
  return true;
}

/** Hand a device-sync payload in (`identity_account` events). */
export function takeIdentityAccountEvent(payload: unknown, fromDeviceId: string): void {
  if (isHello(payload)) void takeIdentityAccountHello(payload, fromDeviceId).catch(() => 'ignored');
  else if (isGift(payload)) void takeIdentityAccountKeyGift(payload).catch(() => false);
}
