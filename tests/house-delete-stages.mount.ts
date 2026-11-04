/**
 * Cases for `house-delete-stages.spec.ts` (3283, the delete questions of
 * 3276i). The base stock comes from `ui-standard-audit.base.ts` (identity,
 * house „Familie Wilkat" with me as founder, the template „Wochen-Putzplan");
 * here stands only what these cases render.
 */
import React from 'react';

import RoomTaskTemplatesSection from '@/app/components/RoomTaskTemplatesSection';
import SpacesScreen from '@/app/components/SpacesScreen';
import { deriveDeviceIdFromJwk, exportKeyPairAsJWK, generateIdentityKeyPair, signData } from '@/app/auth/crypto';
import { ensureAccountKey, getAccountPublicKeyJwk } from '@/app/lib/account-key';
import { replaceCustomEmojis } from '@/app/lib/space-custom-emojis';

import { IDENTITY, makeCaseApi, NAV, NOOP, SPACE, type AuditCases } from './ui-standard-audit.base';

/**
 * 3305: the same house, but made on the founder's OTHER device — this one is
 * the PC beside it. The founder member is a fresh device key whose id is its
 * fingerprint; it vouches for the account key this device holds too, and its
 * account-signed device proof lists this device (1221k). `foreignAccountKey`
 * makes the proof name another account key: the case where this device cannot
 * sign in the founder's name.
 *
 * The certificate is built the way `account-key-cert.ts` builds it
 * (`certPayload`: domain + the canonical public account key).
 */
async function seedFounderOnOtherDevice(foreignAccountKey: boolean): Promise<void> {
  await ensureAccountKey();
  const ownAccountKey = getAccountPublicKeyJwk();
  if (!ownAccountKey) throw new Error('test: no account key');
  const accountKey = foreignAccountKey
    ? (await exportKeyPairAsJWK(await generateIdentityKeyPair())).publicKeyJwk
    : ownAccountKey;
  const certPayload = (jwk: JsonWebKey) =>
    'aregoland-account-key-cert:v1:' + JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
  const founder = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const founderId = await deriveDeviceIdFromJwk(founder.publicKeyJwk);
  const sign = (privateKeyJwk: JsonWebKey, data: string) =>
    signData({ keyType: 'jwk', privateKeyJwk } as never, data);
  const memberDevices = {
    devices: [{
      deviceId: IDENTITY.deviceId,
      publicKeyJwk: IDENTITY.publicKeyJwk,
      accountKeyCert: await sign(IDENTITY.privateKeyJwk!, certPayload(accountKey)),
    }],
    issuedAt: '2026-01-02T08:00:00.000Z',
    identityPublicKeyJwk: founder.publicKeyJwk,
    accountKeyJwk: accountKey,
    accountKeyCert: await sign(founder.privateKeyJwk, certPayload(accountKey)),
    sig: 'not-checked-here',
  };
  const space = {
    ...SPACE,
    founderId,
    members: SPACE.members.map((m) =>
      m.deviceId === IDENTITY.deviceId ? { ...m, deviceId: founderId, memberDevices } : m),
  };
  localStorage.setItem('aregoland_spaces', JSON.stringify([space]));
  localStorage.setItem('test_3305_founder_id', founderId);
}

const settingsScreen = () =>
  React.createElement(SpacesScreen, { ...NAV, deepLink: { spaceId: 'space-1', tab: 'settings' }, onShowToast: NOOP } as never);

const CASES: AuditCases = {
  /** The settings page of the house, me as founder — the delete button stands at its foot. */
  'haus-einstellungen': {
    deck: '3283',
    modus: 'ansicht',
    render: () =>
      React.createElement(SpacesScreen, { ...NAV, deepLink: { spaceId: 'space-1', tab: 'settings' }, onShowToast: NOOP } as never),
  },
  /** 3305: the settings page on the founder's other device (the PC beside the phone). */
  'haus-einstellungen-zweitgeraet': {
    deck: '3305',
    modus: 'ansicht',
    seed: () => seedFounderOnOtherDevice(false),
    render: settingsScreen,
  },
  /** 3305: the same, but the founder's device proof names another account key. */
  'haus-einstellungen-zweitgeraet-fremder-schluessel': {
    deck: '3305',
    modus: 'ansicht',
    seed: () => seedFounderOnOtherDevice(true),
    render: settingsScreen,
  },
  /**
   * 4012bu: the house's own emojis with one emoji „:kuchen:" — deleting one
   * needs no house storage (only adding does), so this case holds P38's emoji
   * part, which the check seat cannot set up (no storage chain on dev).
   */
  'emojis': {
    deck: '4012bu',
    modus: 'ansicht',
    seed: () => {
      const ok = replaceCustomEmojis('space-1', [{
        id: 'em-1', spaceId: 'space-1', shortcode: 'kuchen', mime: 'image/png', createdAt: '2026-01-02T08:00:00.000Z',
        imageData: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      } as never]);
      if (!ok) throw new Error('test: emoji not stored');
    },
    render: settingsScreen,
  },
  /** The template section with one template, may manage. */
  'vorlagen': {
    deck: '3283',
    modus: 'ansicht',
    render: () =>
      React.createElement(RoomTaskTemplatesSection, {
        spaceId: 'space-1',
        myDeviceId: IDENTITY.deviceId,
        members: [{ deviceId: IDENTITY.deviceId, displayName: 'Ich selbst', role: 'founder' }],
        customRoleNames: [],
        canManage: true,
      } as never),
  },
};

export const { mountCase, unmountCase } = makeCaseApi(CASES);
