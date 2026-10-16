/**
 * Test helper for `own-profiles-section.spec.ts` (3301 U1).
 *
 * Mounts the REAL „Deine Profile" section of Mein Profil over a laid store:
 * three profiles — one in a Haus, one ready (no Haus), one hidden in a Haus —
 * and two Häuser that know the person as the main profile. The section reads
 * everything through its own libs (registry, bindings, spaces, FSK, unlock).
 *
 * Lies under tests/ (not src/) and is served and transformed by the Vite dev
 * server. Pattern: `verwalter-inbox-name.mount.ts`.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import OwnProfilesSection from '@/app/components/profile/OwnProfilesSection';
import i18n from '@/i18n/i18n';
import { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceId } from '@/app/auth/crypto';

export const HOST_ID = 'own-profiles-host';
/** The legacy anchor opens while the device has no unlock secret of its own. */
export const ANCHOR = 'hash-own-profiles-1';

let root: Root | null = null;

export async function mountOwnProfiles(level: number, pending?: unknown[], opts: { realKeys?: boolean; leftProfile?: boolean } = {}): Promise<void> {
  localStorage.clear();
  await i18n.changeLanguage('de');
  const T0 = '2026-10-01T00:00:00.000Z';
  if (opts.realKeys) {
    // 3301 (U2): creating a profile signs with the page's key — a real one.
    const pair = await generateIdentityKeyPair();
    const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
    localStorage.setItem('aregoland_identity', JSON.stringify({
      deviceId: await deriveDeviceId(pair.publicKey), displayName: 'Lena Brandt', publicKeyJwk, privateKeyJwk,
      createdAt: '2026-10-01T00:00:00.000Z', keyType: 'jwk', isMainDevice: true,
    }));
  } else {
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'AC-PAGE-1111-2222-3333-4444-0001', displayName: 'Lena Brandt', publicKeyJwk: { kty: 'EC' } }));
  }
  // The main profile a new profile can take things over from.
  localStorage.setItem('aregoland_profile', JSON.stringify({ firstName: 'Lena', lastName: 'Brandt', status: 'Gärtnerin', nickname: 'Lena' }));
  localStorage.setItem('aregoland_al_id', 'AL-LENA-0001');
  localStorage.setItem('aregoland_eudi_hash', ANCHOR);
  localStorage.setItem('aregoland_fsk', JSON.stringify({ level, verified: true, method: 'eudi' }));
  const rec = (id: string, nickname: string, alId: string, hidden = false) => ({
    id, deviceIds: [`AC-${id.toUpperCase()}-1111-2222-3333-4444-0001`], alId, nickname, avatar: null, createdAt: T0, hidden, updatedAt: T0,
  });
  localStorage.setItem('aregoland_identities', JSON.stringify([
    rec('pia', 'Lena B.', 'AL-3HX9TP'),
    rec('leni', 'Leni', 'AL-5TQ8MZ'),
    rec('geheim', 'Nachtfalter', 'AL-9GHT00', true),
    // 3301 (U5): left its Haus 7 months ago.
    ...(opts.leftProfile ? [{ ...rec('garten', 'Lena G.', 'AL-W5N7CJ'), createdAt: new Date(Date.now() - 400 * 864e5).toISOString(), leftAt: new Date(Date.now() - 213 * 864e5).toISOString(), leftPlace: 'Gartenverein Nord' }] : []),
  ]));
  localStorage.setItem('aregoland_identity_bindings', JSON.stringify([
    { identityId: 'pia', kind: 'haus', ref: 'space-sonnenweg' },
    { identityId: 'geheim', kind: 'haus', ref: 'space-geheim' },
  ]));
  const space = (id: string, name: string) => ({ id, name, founderId: 'AC-F', createdAt: T0, members: [] });
  localStorage.setItem('aregoland_spaces', JSON.stringify([
    space('space-sonnenweg', 'Sonnenweg'),
    space('space-geheim', 'Mondschein'),
    space('space-elternrat', 'Elternrat Klasse 4b'),
    space('space-lauftreff', 'Lauftreff Ost'),
  ]));

  // 3301 (U1b): swaps waiting for (or refused by) a Haus.
  if (pending) localStorage.setItem('aregoland_space_continue_pending', JSON.stringify(pending));
  let host = document.getElementById(HOST_ID);
  if (!host) {
    host = document.createElement('div');
    host.id = HOST_ID;
    document.body.innerHTML = '';
    document.body.appendChild(host);
  }
  root?.unmount();
  root = createRoot(host);
  root.render(React.createElement(OwnProfilesSection, {}));
}

/** What the store says now — read by the spec after an action. */
export function storeState(): { identities: Array<{ id: string; nickname: string; hidden: boolean; cardAt?: string; keptAt?: string }>; alwaysMain: string | null } {
  return {
    identities: JSON.parse(localStorage.getItem('aregoland_identities') ?? '[]'),
    alwaysMain: localStorage.getItem('aregoland_join_always_main'),
  };
}
