/**
 * 7107 (cards 2 2.7.3, 6 6.74) — the second device of a separate profile is
 * known to the members of its house before it has opened the house itself, run
 * by `house.storage-access`.
 *
 * A made-up profile on this device with real keys, a made-up second device of
 * it and a made-up house joined under it. The second device's greeting goes
 * through the real way in; what the house would send its members must then name
 * that device's Signal keys, or nobody could seal anything for it. Nothing is
 * sent: the two events that start the sends are caught, and everything made up
 * is gone again at the end.
 */
import { deriveDeviceIdFromJwk, exportKeyPairAsJWK, generateIdentityKeyPair, signData } from '@/app/auth/crypto';
import { accountKeyCertPayload } from '@/app/lib/account-key-cert';
import { CoreCard, queryCard } from '@/app/lib/core/app-core';
import { HAUS_KIND, hausDeviceId } from '@/app/lib/identities/haus-identity';
import {
  IDENTITY_ACCOUNT_CHANGED_EVENT, IDENTITY_SIBLING_BUNDLE_EVENT, ensureIdentityAccountKey, takeIdentityAccountHello,
  type IdentityAccountHello,
} from '@/app/lib/identities/identity-account-key';
import { dropIdentityKeys, writeIdentityKeys } from '@/app/lib/identities/keys';
import { IDENTITIES_KEY, IDENTITY_BINDINGS_KEY, listBindings, listIdentities, type IdentityRecord } from '@/app/lib/identities/registry';
import { writeLocalList } from '@/app/lib/local-store';
import type { LocalSignalBundle } from '@/app/lib/signal/key-manager';
import { forgetLearnedBundle } from '@/app/lib/signal/peer-bundle-store';
import { buildSyncPayload, loadSpaces, type SpaceMember } from '@/app/lib/spaces-domain';
import { dropMadeUpHouse, layMadeUpHouse } from './made-up-house';

const HOUSE = 'testlauf-profilgeraet-haus';
const PROFILE = 'testlauf-profilgeraet';
const [FOUNDER, MEMBER] = ['gruender', 'mitglied'].map((n) => `testlauf-profilgeraet-${n}`);

const must = (ok: unknown, what: string) => { if (!ok) throw new Error(what); };

async function madeUpDevice() {
  const keys = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { ...keys, deviceId: await deriveDeviceIdFromJwk(keys.publicKeyJwk) };
}
type Device = Awaited<ReturnType<typeof madeUpDevice>>;

const signedBy = (d: Device, text: string) => signData({ keyType: 'jwk', privateKeyJwk: d.privateKeyJwk }, text);

async function bundleOf(d: Device, identityKey: string, signer = d): Promise<LocalSignalBundle> {
  const open = { v: 2 as const, deviceId: d.deviceId, registrationId: 1, olm: { identityKey, fallbackKey: `${identityKey}-fallback` } };
  const said = { deviceId: open.deviceId, registrationId: open.registrationId, ...open.olm };
  const text = queryCard<string>(CoreCard.App, { olm: { q: 'bundleText', a: JSON.stringify(said) } });
  return { ...open, accountSig: await signedBy(signer, text) };
}

/** Hidden, so that it never travels to the person's other devices. */
function layRecord(me: Device): void {
  const at = new Date().toISOString();
  const record = { id: PROFILE, deviceIds: [me.deviceId], nickname: 'Testlauf', hidden: true, createdAt: at, updatedAt: at } as unknown as IdentityRecord;
  must(writeLocalList(IDENTITIES_KEY, [...listIdentities(), record]), 'das Prüf-Profil ließ sich nicht ablegen');
}

function dropRecord(): void {
  const all = listIdentities();
  const rest = all.filter((r) => r.id !== PROFILE);
  if (rest.length !== all.length) writeLocalList(IDENTITIES_KEY, rest);
}

function tidy(): void {
  dropMadeUpHouse(HOUSE);
  dropRecord();
  const rest = listBindings().filter((b) => b.identityId !== PROFILE);
  if (rest.length !== listBindings().length) writeLocalList(IDENTITY_BINDINGS_KEY, rest);
  dropIdentityKeys(PROFILE);
}

/** The keys of the second device that a full house state to `to` names. */
function namedFor(to: string, me: Device, second: Device): string | undefined {
  const house = loadSpaces().find((s) => s.id === HOUSE);
  // Only now: a hidden profile takes no greeting, so the record is not there before.
  layRecord(me);
  try {
    must(hausDeviceId(HOUSE) === me.deviceId, 'das Prüf-Haus kennt dieses Gerät nicht unter dem Profil');
    const rows = (house && buildSyncPayload(house, to)?.members) as SpaceMember[] | undefined;
    return rows?.find((m) => m.deviceId === me.deviceId)?.deviceBundles?.[second.deviceId]?.bundle.olm.identityKey;
  } finally {
    dropRecord();
  }
}

export async function profileDeviceIsKnown(): Promise<void> {
  tidy();
  const [me, second] = await Promise.all([madeUpDevice(), madeUpDevice()]);
  let told = 0;
  const caught = (e: Event) => {
    if (e.type === IDENTITY_SIBLING_BUNDLE_EVENT) {
      if ((e as CustomEvent<{ deviceId?: string }>).detail?.deviceId !== second.deviceId) return;
      told += 1;
    }
    e.stopImmediatePropagation();
  };
  const caughtEvents = [IDENTITY_SIBLING_BUNDLE_EVENT, IDENTITY_ACCOUNT_CHANGED_EVENT];
  for (const name of caughtEvents) window.addEventListener(name, caught, true);
  try {
    const laid = writeIdentityKeys({
      identityId: PROFILE, deviceId: me.deviceId, publicKeyJwk: me.publicKeyJwk, privateKeyJwk: me.privateKeyJwk,
      eudiHash: 'testlauf', profileRoot: me.deviceId, accountSecret: null,
    }) && writeLocalList(IDENTITY_BINDINGS_KEY, [...listBindings(), { identityId: PROFILE, kind: HAUS_KIND, ref: HOUSE }]);
    must(laid, 'das Prüf-Profil ließ sich nicht ablegen');
    const account = await ensureIdentityAccountKey(PROFILE);
    if (!account) throw new Error('das Prüf-Profil bekam keinen Konto-Schlüssel');
    layMadeUpHouse({ id: HOUSE, me: me.deviceId, role: 'admin', founder: FOUNDER, further: [second.deviceId], others: [MEMBER] });
    const cert = await signedBy(second, accountKeyCertPayload(account.publicKeyJwk));
    const greets = (bundle: LocalSignalBundle) => takeIdentityAccountHello({
      kind: 'hello', identityId: PROFILE, deviceId: second.deviceId, publicKeyJwk: second.publicKeyJwk,
      accountKeyJwk: account.publicKeyJwk, createdAt: account.createdAt, cert, bundle, reply: true,
    } satisfies IdentityAccountHello, second.deviceId);

    must(await greets(await bundleOf(second, 'untergeschoben', me)) === 'kept', 'der Gruß des zweiten Geräts wurde nicht angenommen');
    must(told === 0 && !namedFor(FOUNDER, me, second), 'falsch unterschriebene Schlüssel gingen an das Haus');
    await greets(await bundleOf(second, 'erster'));
    must(told === 1, `die Mitglieder hörten ${told}-mal statt einmal vom zweiten Gerät`);
    for (const to of [FOUNDER, MEMBER]) must(namedFor(to, me, second) === 'erster', 'die Mitglieder bekommen die Schlüssel des zweiten Geräts nicht');
    await greets(await bundleOf(second, 'erster'));
    must(told === 1, 'dieselben Schlüssel gingen noch einmal an das ganze Haus');
    await greets(await bundleOf(second, 'neuer'));
    must(told === 2 && namedFor(FOUNDER, me, second) === 'neuer', 'neue Schlüssel des zweiten Geräts erreichen die Mitglieder nicht');
  } finally {
    for (const name of caughtEvents) window.removeEventListener(name, caught, true);
    tidy();
    await forgetLearnedBundle(second.deviceId);
  }
}
