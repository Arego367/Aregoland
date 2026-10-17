/**
 * Test helper for `haus-leave.spec.ts` (3386 b). Served and transformed by the
 * Vite dev server (bare imports resolve as in the app); never in the build.
 *
 * Mounts the REAL settings page „Haus" with one house, this device as a guest
 * (or as its founder), with real keys: the leave request is signed with the
 * account key chain like in the app.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import HausSettingsTab from '@/app/components/settings/HausSettingsTab';
import { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } from '@/app/auth/crypto';
import { ensureAccountKey } from '@/app/lib/account-key';
import { ensureAccountKeyCert } from '@/app/lib/account-key-cert';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'haus-leave-host';
export const SPACE_ID = 'space-leave-3386';
export const SPACE_NAME = 'Sonnenweg';
const FOUNDER_ID = 'founder-3386-aaaaaaaaaa';
const T0 = '2026-01-01T00:00:00.000Z';

export interface MountOptions {
  /** This device is the house's founder (else a guest). */
  founder?: boolean;
}

export async function mountHausLeave(opts: MountOptions): Promise<{ myId: string }> {
  for (const k of ['aregoland_identity', 'aregoland_account_key', 'aregoland_account_key_cert', 'aregoland_spaces', 'aregoland_space_leave_pending', 'aregoland_deleted_spaces']) {
    localStorage.removeItem(k);
  }
  const pair = await generateIdentityKeyPair();
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  const myId = await deriveDeviceIdFromJwk(publicKeyJwk);
  localStorage.setItem('aregoland_identity', JSON.stringify({
    deviceId: myId, displayName: 'Gerd', publicKeyJwk, privateKeyJwk, keyType: 'jwk', createdAt: T0, isMainDevice: true,
  }));
  await ensureAccountKey();
  await ensureAccountKeyCert({ allowTouch: false });

  const founderId = opts.founder ? myId : FOUNDER_ID;
  const members = [
    { deviceId: founderId, displayName: 'Fritz', role: 'founder', roles: ['founder'], joinedAt: T0, updatedAt: T0 },
    ...(opts.founder ? [] : [{ deviceId: myId, displayName: 'Gerd', role: 'guest', roles: ['guest'], joinedAt: T0, updatedAt: T0 }]),
    { deviceId: 'admin-3386-bbbbbbbbbbbb', displayName: 'Anna', role: 'admin', roles: ['admin'], joinedAt: T0, updatedAt: T0 },
  ];
  localStorage.setItem('aregoland_spaces', JSON.stringify([
    { id: SPACE_ID, name: SPACE_NAME, founderId, members, removedMembers: [], channels: [], rooms: [], createdAt: T0 },
  ]));
  await i18n.changeLanguage('de');

  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.height = '100vh';
  document.body.appendChild(host);
  const noop = () => {};
  createRoot(host).render(React.createElement(HausSettingsTab, {
    onBack: noop, onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop, onOpenSearch: noop,
  }));
  await new Promise((r) => setTimeout(r, 300));
  return { myId };
}
