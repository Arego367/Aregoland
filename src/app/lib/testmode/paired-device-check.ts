/**
 * 7180 — run by `connection.paired-device`. The device made up for the first
 * step stands in the own list for a moment only, and no listener hears of it:
 * no house and no contact is told.
 */

import { loadIdentity } from '@/app/auth/identity';
import { ACCOUNT_DEVICES_UPDATED_EVENT, ensureSelf, forgetAccountDevice, getAccountRoster, mergeDevice, type AccountDevice } from '@/app/lib/account-devices';
import { getAccountPublicKeyJwk } from '@/app/lib/account-key';
import { accountKeyCertPayload, ensureAccountKeyCert, getAccountKeyCertSig, verifyAccountKeyCertificate } from '@/app/lib/account-key-cert';
import { actCard, CoreCard } from '@/app/lib/core/app-core';
import { freshAccount, signAs } from '@/app/lib/testmode/virtual-accounts';

const AHEAD_MS = 2 * 60_000;
const at = (ms: number): string => new Date(ms).toISOString();
const entryOf = (id: string): AccountDevice | undefined => getAccountRoster().find((d) => d.deviceId === id);

/** Runs `job` while the list's change event reaches nobody. */
async function unheard<T>(job: () => Promise<T>): Promise<T> {
  const real = window.dispatchEvent;
  window.dispatchEvent = (e: Event) => (e.type === ACCOUNT_DEVICES_UPDATED_EVENT ? true : real.call(window, e));
  try { return await job(); } finally { window.dispatchEvent = real; }
}

async function clock(): Promise<void> {
  const other = await freshAccount();
  const now = Date.now();
  const note: AccountDevice = { deviceId: other.id, publicKeyJwk: other.jwk, isMain: false, updatedAt: at(now + AHEAD_MS) };
  const own: AccountDevice = { ...note, updatedAt: at(now), accountKeyCert: 'testlauf-cert' };
  await unheard(async () => {
    try {
      await mergeDevice(note);
      if (!entryOf(other.id)) throw new Error('das verbundene Gerät steht nicht in der eigenen Liste');
      await mergeDevice(own);
      if (entryOf(other.id)?.accountKeyCert !== 'testlauf-cert') throw new Error('die Beglaubigung des neuen Geräts wurde abgewiesen — kein Haus käme dort an');
      await mergeDevice({ ...own, updatedAt: at(now + 1), accountKeyCert: 'testlauf-cert-2' });
      if (entryOf(other.id)?.accountKeyCert !== 'testlauf-cert-2') throw new Error('eine spätere Beglaubigung des neuen Geräts wurde abgewiesen');
      await mergeDevice({ ...note, updatedAt: at(now + 2 * AHEAD_MS) });
      const held = entryOf(other.id);
      if (held?.accountKeyCert !== 'testlauf-cert-2' || held.updatedAt !== at(now + 1)) throw new Error('eine bloße Notiz hat die Angaben des Geräts überholt');
    } finally {
      forgetAccountDevice(other.id);
    }
  });
}

async function answer(): Promise<void> {
  const me = loadIdentity();
  const before = ensureSelf();
  if (!me?.publicKeyJwk || !before) throw new Error('keine Identität auf diesem Gerät');
  const ahead = Math.max(Date.now(), Date.parse(before.updatedAt)) + 1_000;
  await mergeDevice({ deviceId: me.deviceId, publicKeyJwk: me.publicKeyJwk, isMain: false, updatedAt: at(ahead) });
  const after = entryOf(me.deviceId);
  if (!after || Date.parse(after.updatedAt) <= ahead) throw new Error('die eigenen Angaben stehen nicht über der Notiz — das andere Gerät wiese sie ab');
  if (after.accountKeyCert !== before.accountKeyCert || JSON.stringify(after.signalBundle) !== JSON.stringify(before.signalBundle) || after.isMain !== before.isMain) {
    throw new Error('die Notiz hat die eigenen Angaben verändert');
  }
}

/**
 * Linking gives a device that already had an account a new identity, and the
 * certificate of the old one stays in the store. Laid down here as such a
 * device finds it: it must not count, and a new one must be made.
 */
async function certificate(): Promise<void> {
  const me = loadIdentity();
  const accountKeyJwk = getAccountPublicKeyJwk();
  const own = await ensureAccountKeyCert();
  if (!me?.publicKeyJwk || !accountKeyJwk || !own) throw new Error('dieses Gerät hat keine eigene Beglaubigung');
  const save = (sig: string): void => { actCard(CoreCard.Account, { cert: { op: 'save', jwk: JSON.stringify(accountKeyJwk), sig: JSON.stringify(sig) } }); };
  const before = await signAs(await freshAccount(), accountKeyCertPayload(accountKeyJwk));
  try {
    save(before);
    if (getAccountKeyCertSig() === before) throw new Error('die Beglaubigung der früheren Kennung gilt weiter — kein Haus nähme dieses Gerät auf');
    // 7365: the app asks from several places at once (the device list going out, the houses): one certificate for all.
    const [made, beside] = await Promise.all([ensureAccountKeyCert(), ensureAccountKeyCert()]);
    if (made !== beside) throw new Error('zwei gleichzeitige Anfragen stellten zwei verschiedene Beglaubigungen aus');
    const holds = await verifyAccountKeyCertificate({ deviceId: me.deviceId, identityPublicKeyJwk: me.publicKeyJwk, accountKeyJwk, accountKeyCert: made });
    if (!holds) throw new Error('die neu ausgestellte Beglaubigung passt nicht zu diesem Gerät');
    if (entryOf(me.deviceId)?.accountKeyCert !== made) throw new Error('die neue Beglaubigung steht nicht in den eigenen Angaben');
  } finally {
    const held = getAccountKeyCertSig();
    if (!held || held === before) save(own);
  }
}

export async function checkPairedDevice(step: 'clock' | 'answer' | 'certificate'): Promise<void> {
  await { clock, answer, certificate }[step]();
}
