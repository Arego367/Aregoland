/**
 * Test helper for `space-cloud-guest-read.spec.ts` (3260). Lies under tests/,
 * is served and transformed by the Vite dev server. Mounts the REAL house-cloud
 * tab with the rights SpacesScreen hands it for a role (`houseCloudRights`),
 * over a house-cloud index with one top folder.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import SpaceCloudTab from '@/app/components/SpaceCloudTab';
import { houseCloudRights } from '@/app/lib/house-cloud-rights';
import { deriveDeviceIdFromJwk } from '@/app/auth/crypto';
import i18n from '@/i18n/i18n';

const SPACE = 'space-guest-cloud';
const T = '2026-10-01T10:00:00.000Z';
let root: Root | null = null;

export async function mountHouseCloud(role: string): Promise<void> {
  await i18n.changeLanguage('de');
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const me = await deriveDeviceIdFromJwk(publicKeyJwk);
  localStorage.setItem('aregoland_identity', JSON.stringify({
    deviceId: me, displayName: 'Ich', publicKeyJwk, privateKeyJwk, keyType: 'jwk', keyMaterial: 'software', createdAt: T,
  }));
  localStorage.setItem('aregoland_space_index_folders', JSON.stringify([{
    spaceId: SPACE, id: 'folder-fotos', updatedAt: T, parentFolderId: null,
    name: 'Fotos Sommerfest', createdByDeviceId: 'founder-1', createdAt: T,
  }]));
  localStorage.removeItem('aregoland_space_index_files');

  document.getElementById('house-cloud-host')?.remove();
  const host = document.createElement('div');
  host.id = 'house-cloud-host';
  host.style.cssText = 'position:fixed;inset:0;z-index:10;overflow:auto;padding:12px;background:var(--color-bg, #fff);';
  const appRoot = document.getElementById('root');
  if (appRoot) appRoot.style.display = 'none';
  document.body.appendChild(host);
  root?.unmount();
  root = createRoot(host);
  root.render(React.createElement(SpaceCloudTab, {
    spaceId: SPACE,
    spaceName: 'TSV Lindenau',
    actorDeviceId: me,
    signingKey: null,
    ...houseCloudRights(role),
    spaceMembers: [
      { deviceId: 'founder-1', displayName: 'Sandra', role: 'founder' },
      { deviceId: me, displayName: 'Ich', role },
    ],
  }));
}
