/**
 * 7180 — run by `connection.paired-device`. The device made up for the first
 * step stands in the own list for a moment only, and no listener hears of it:
 * no house and no contact is told.
 */

import { loadIdentity } from '@/app/auth/identity';
import { ACCOUNT_DEVICES_UPDATED_EVENT, ensureSelf, forgetAccountDevice, getAccountRoster, mergeDevice, type AccountDevice } from '@/app/lib/account-devices';
import { freshAccount } from '@/app/lib/testmode/virtual-accounts';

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

export async function checkPairedDevice(step: 'clock' | 'answer'): Promise<void> {
  await (step === 'clock' ? clock() : answer());
}
