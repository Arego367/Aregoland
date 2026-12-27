/**
 * 6916 (card 0 0.48): the lists beside contacts and calendar that a full key
 * store refuses — saved themes, pictures waiting for the cloud, which device
 * holds a picture, a house's new address, learned keys — and the permissions
 * built on such a list: refused they count for nothing, taken back they do
 * not count later.
 *
 * Each check runs in one synchronous moment (full-store-lists-check.ts) and
 * goes through the core's own act where the web's way tells other devices.
 * Made-up people and entries; nothing is sent, all of it is taken away again.
 */
import { CoreCard, actCard, queryCard } from '@/app/lib/core/app-core';
import { SPACE_AL_ID_FORCED_KEY } from '@/app/lib/al-id-forced-notice';
import { ROSTER_KEY, getAccountRoster } from '@/app/lib/account-devices';
import { getContactDevices, removeContactRoster } from '@/app/lib/contact-device-rosters';
import { consentedCoGuardianIds, forgetCoGuardianConsents, rememberCoGuardianConsent } from '@/app/lib/co-guardian-consents';
import { forgetDeviceLastSeen, getDeviceLastSeen, markDeviceSeen } from '@/app/lib/device-last-seen';
import { LEARNED_IDENTITY_KEYS_KEY, getLearnedIdentityName } from '@/app/lib/learned-identity-keys';
import { dropLocal, readLocal, writeLocal, type LocalKey } from '@/app/lib/local-store';
import { clearWaiting, parkWaiting } from '@/app/lib/media-capture-state';
import { MEDIA_HOLDERS_KEY } from '@/app/lib/media-holders';
import type { PhotoBackupItem } from '@/app/lib/native/photo-backup-bridge';
import { keepsBoth, roomIsBack, whileStoreRefuses } from '@/app/lib/testmode/full-store-lists-check';
import { addThemeProfile, deleteThemeProfile, loadTheme, loadThemeProfiles } from '@/app/lib/theme';

const account = <T>(action: Record<string, unknown>): T => actCard<T>(CoreCard.Account, action);
const JWK = { kty: 'EC', crv: 'P-256', x: 'testlauf', y: 'testlauf' };

/** Runs `act` and puts the text back that lay under `key` before. */
function putBack(key: LocalKey, act: () => void): void {
  const before = readLocal(key);
  try { act(); } finally {
    if (before === null) dropLocal(key);
    else writeLocal(key, before);
  }
}

export function themesKept(): void {
  keepsBoth({
    name: 'Gesicherte Designs',
    key: 'aregoland_theme_profiles',
    add: (id) => { addThemeProfile(id, loadTheme()); },
    has: (id) => loadThemeProfiles().some((p) => p.name === id),
    remove: (id) => loadThemeProfiles().filter((p) => p.name === id).forEach((p) => deleteThemeProfile(p.id)),
  });
}

export function picturesKept(): void {
  const device = 'testlauf-geraet';
  try {
    keepsBoth({
      name: 'Wartende Aufnahmen',
      key: `aregoland.nestCapture.waitingQueue.v1.${device}`,
      add: (id) => parkWaiting('nest', device, [{ uri: id, displayName: id } as unknown as PhotoBackupItem]),
      has: (id) => (readLocal(`aregoland.nestCapture.waitingQueue.v1.${device}`) ?? '').includes(id),
      remove: () => {},
    });
  } finally { clearWaiting('nest', device); }
  putBack(MEDIA_HOLDERS_KEY, () => keepsBoth({
    name: 'Geräte mit dem Bild',
    key: MEDIA_HOLDERS_KEY,
    add: (id) => { actCard(CoreCard.Cloud, { holders: { op: 'note', me: 'testlauf-geraet', id, held: true } }); },
    has: (id) => queryCard<string[]>(CoreCard.Cloud, { holders: { q: 'holdersOf', me: null, id, roster: ['testlauf-geraet'] } }).length === 1,
    remove: () => {},
  }));
}

export function noticesKept(): void {
  putBack(SPACE_AL_ID_FORCED_KEY, () => keepsBoth({
    name: 'Neue Adressen von Häusern',
    key: SPACE_AL_ID_FORCED_KEY,
    add: (id) => { account({ alIdForced: { op: 'spaceNote', spaceId: id, spaceName: '"Testlauf"', raw: JSON.stringify({ word: 'testlauf', at: '2020-01-01T00:00:00.000Z' }), alId: '"testlauf"' } }); },
    has: (id) => (readLocal(SPACE_AL_ID_FORCED_KEY) ?? '').includes(id),
    remove: () => {},
  }));
}

export function peopleKept(): void {
  putBack(LEARNED_IDENTITY_KEYS_KEY, () => keepsBoth({
    name: 'Gelernte Schlüssel',
    key: LEARNED_IDENTITY_KEYS_KEY,
    add: (id) => { account({ sealKeys: { op: 'store', device: id, jwk: JSON.stringify(JWK), name: 'Testlauf' } }); },
    has: (id) => getLearnedIdentityName(id) === 'Testlauf',
    remove: () => {},
  }));
  keepsBoth({
    name: 'Zuletzt gesehen',
    key: 'aregoland_device_last_seen',
    add: (id) => markDeviceSeen(id),
    has: (id) => getDeviceLastSeen(id) !== null,
    remove: (id) => forgetDeviceLastSeen([id]),
  });
}

interface Permission {
  name: string;
  give(id: string): void;
  counts(id: string): boolean;
  take(id: string): void;
}

/** Refused it counts for nothing; the next one keeps it; taken back it does not come later. */
export function staysShut(p: Permission): void {
  const run = Date.now().toString(36);
  const [first, second] = [`testlauf-a-${run}`, `testlauf-b-${run}`];
  try {
    whileStoreRefuses(() => {
      p.give(first);
      p.give(second);
      if (p.counts(first) || p.counts(second)) throw new Error(`${p.name}: nicht gespeichert, gilt aber schon`);
    });
    p.take(second);
    roomIsBack();
    if (p.counts(second)) throw new Error(`${p.name}: zurückgenommen, gilt später doch`);
    if (!p.counts(first)) throw new Error(`${p.name}: wieder Platz, aber der erste Eintrag fehlt`);
  } finally {
    p.take(first);
    p.take(second);
  }
}

export const consentShut = (): void => staysShut({
  name: 'Zustimmung zum zweiten Verwalter',
  give: (id) => { rememberCoGuardianConsent(id, 'testlauf-verwalter'); },
  counts: (id) => consentedCoGuardianIds(id).length > 0,
  take: (id) => { forgetCoGuardianConsents({ drop: [id] }); },
});

/** The own list through the core only: the web's way announces the device. */
export const ownDevicesShut = (): void => putBack(ROSTER_KEY, () => staysShut({
  name: 'Eigenes Gerät',
  give: (id) => { account({ roster: { op: 'merge', device: JSON.stringify({ deviceId: id, publicKeyJwk: JWK, isMain: false, updatedAt: new Date().toISOString() }), selfId: '' } }); },
  counts: (id) => getAccountRoster().some((d) => d.deviceId === id),
  take: (id) => { account({ roster: { op: 'forget', deviceId: id } }); },
}));

export const contactDevicesShut = (): void => staysShut({
  name: 'Geräte eines Kontakts',
  give: (id) => {
    const device = { deviceId: `${id}-geraet`, publicKeyJwk: JWK, isMain: true, updatedAt: '2020-01-01T00:00:00.000Z' };
    account({ rosters: { op: 'save', contact: id, msg: JSON.stringify({ devices: [device], updatedAt: '2020-01-01T00:00:00.000Z' }), kept: [JSON.stringify(device)], attested: [] } });
  },
  counts: (id) => getContactDevices(id).length > 0,
  take: (id) => removeContactRoster(id),
});
