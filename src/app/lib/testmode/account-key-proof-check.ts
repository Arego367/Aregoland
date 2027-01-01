/**
 * 4476ie (card 4 4.79): the account key is only believed through the device key
 * that stands for it. Run by `connection.account-key-proof` with made-up keys;
 * nothing is stored or sent.
 */
import { deriveDeviceId, exportKeyPairAsJWK, generateIdentityKeyPair, signData } from '@/app/auth/crypto';
import type { UserIdentity } from '@/app/auth/identity';
import { getAccountPublicKeyJwk } from '@/app/lib/account-key';
import { accountKeyCertPayload, getAccountKeyCertSig, verifyAccountKeyCertificate, verifyAccountKeyChain } from '@/app/lib/account-key-cert';

async function key() {
  const pair = await generateIdentityKeyPair();
  return { id: await deriveDeviceId(pair.publicKey), ...(await exportKeyPairAsJWK(pair)) };
}

type Key = Awaited<ReturnType<typeof key>>;
export interface ProofKeys { device: Key; account: Key; foreign: Key; cert: string }

export async function proofKeys(): Promise<ProofKeys> {
  const [device, account, foreign] = await Promise.all([key(), key(), key()]);
  return { device, account, foreign, cert: await signData({ privateKeyJwk: device.privateKeyJwk }, accountKeyCertPayload(account.publicKeyJwk)) };
}

/** Device id → device key → account key: whole it holds, with any link exchanged it does not. */
export async function certificateHolds({ device, account, foreign, cert }: ProofKeys): Promise<void> {
  const whole = { deviceId: device.id, identityPublicKeyJwk: device.publicKeyJwk, accountKeyJwk: account.publicKeyJwk, accountKeyCert: cert };
  if (!(await verifyAccountKeyCertificate(whole))) throw new Error('ein echter Beleg gilt nicht');
  const byForeign = await signData({ privateKeyJwk: foreign.privateKeyJwk }, accountKeyCertPayload(account.publicKeyJwk));
  const wrong: [string, Partial<typeof whole> | { accountKeyCert: null }][] = [
    ['mit untergeschobenem Konto-Schlüssel', { accountKeyJwk: foreign.publicKeyJwk }],
    ['für ein anderes Gerät', { deviceId: foreign.id }],
    ['mit fremdem Geräte-Schlüssel', { identityPublicKeyJwk: foreign.publicKeyJwk, accountKeyCert: byForeign }],
    ['von einem Fremden unterschrieben', { accountKeyCert: byForeign }],
    ['ohne Unterschrift', { accountKeyCert: null }],
  ];
  for (const [what, change] of wrong) if (await verifyAccountKeyCertificate({ ...whole, ...change })) throw new Error(`ein Beleg ${what} gilt`);
}

/** What the account key signed holds only as it was signed, and only from that account. */
export async function chainHolds({ device, account, foreign, cert }: ProofKeys, nonce: string): Promise<void> {
  const payload = `testlauf:${nonce}`;
  const whole = {
    senderDeviceId: device.id, identityPublicKeyJwk: device.publicKeyJwk, accountKeyJwk: account.publicKeyJwk, accountKeyCert: cert,
    payload, accountSignature: await signData({ privateKeyJwk: account.privateKeyJwk }, payload),
  };
  if (!(await verifyAccountKeyChain(whole))) throw new Error('eine echte Nachricht des Kontos gilt nicht');
  if (await verifyAccountKeyChain({ ...whole, payload: `${payload}!` })) throw new Error('eine veränderte Nachricht gilt');
  if (await verifyAccountKeyChain({ ...whole, accountSignature: await signData({ privateKeyJwk: foreign.privateKeyJwk }, payload) })) throw new Error('eine fremd unterschriebene Nachricht gilt');
  if (await verifyAccountKeyChain({ ...whole, accountKeyCert: null })) throw new Error('eine Nachricht ohne Beleg des Geräts gilt');
}

/** Why this device has nothing of its own to check, or null. */
export const ownCertMissing = (): string | null => (getAccountKeyCertSig() && getAccountPublicKeyJwk() ? null : 'this device has not certified its account key yet');

/** This device's own certificate, as a contact checks it. */
export async function ownCertHolds(me: UserIdentity): Promise<void> {
  const ok = await verifyAccountKeyCertificate({ deviceId: me.deviceId, identityPublicKeyJwk: me.publicKeyJwk, accountKeyJwk: getAccountPublicKeyJwk(), accountKeyCert: getAccountKeyCertSig() });
  if (!ok) throw new Error('der eigene Beleg gilt beim Gegenüber nicht');
}
