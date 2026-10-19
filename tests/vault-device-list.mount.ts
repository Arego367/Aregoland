/**
 * Test helper for `vault-device-list.spec.ts` (3372d). Lives under tests/,
 * served and transformed by the Vite dev server; not in the build.
 *
 * Mounts the REAL „Deine Geräte" rows of the browser extensions with an
 * account on this page (identity + anchor through the real store keys); the
 * server's answers come from the spec's `page.route`.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import VaultDeviceList from '@/app/components/settings/VaultDeviceList';
import { subscribeAppToast } from '@/app/lib/app-toast';
import { setSessionToken } from '@/app/auth/session-token';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'vault-devices-host';

export async function mountVaultDevices(): Promise<void> {
  await i18n.changeLanguage('de');
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  localStorage.setItem('aregoland_identity', JSON.stringify({
    deviceId: 'AC-FU-LL-00-03', keyType: 'jwk', displayName: 'Mia',
    privateKeyJwk: await crypto.subtle.exportKey('jwk', pair.privateKey),
    publicKeyJwk: await crypto.subtle.exportKey('jwk', pair.publicKey),
  }));
  localStorage.setItem('aregoland_eudi_hash', 'eudi-anchor-vault-list');
  // 3435b: the list asks only with this run's session token (the line's auth_ok).
  setSessionToken('tok-vault-list');
  const w = window as unknown as { __toasts: string[] };
  w.__toasts = [];
  subscribeAppToast((list) => { for (const toast of list) if (!w.__toasts.includes(toast.text)) w.__toasts.push(toast.text); });
  document.getElementById(HOST_ID)?.remove();
  // The app's own first screen (welcome) would lie over the rows and take the taps.
  const root = document.getElementById('root');
  if (root) root.style.display = 'none';
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.cssText = 'position:fixed;inset:0;z-index:10;overflow:auto;';
  document.body.appendChild(host);
  createRoot(host).render(React.createElement(VaultDeviceList, { t: i18n.t.bind(i18n) as never, language: 'de' }));
  await new Promise((r) => setTimeout(r, 300));
}
