/**
 * Test helper for `rescue-profiles.spec.ts` (2941at). Served and transformed
 * by the Vite dev server like `fsk-guardian-ask.mount.ts`, so the bare import
 * names resolve as in the app; it never goes into the production build.
 *
 * Mounts the rescue step in front of „Lokal löschen" with the profiles of the
 * device in storage, and the FSK page with an account anchor — the two places
 * Aras chose in 2941as (B, and A for the anchor).
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import RescueBeforeWipeDialog from '@/app/components/settings/RescueBeforeWipeDialog';
import FskTab from '@/app/components/settings/FskTab';
import i18n from '@/i18n/i18n';

const NOOP = () => {};

function hideApp(): HTMLElement {
  // Same reason as in fsk-guardian-ask.mount.ts: the booting app stays under
  // `#root`, hidden and not removed, or its own boot throws over this rig.
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  const host = document.createElement('div');
  host.style.position = 'fixed';
  host.style.inset = '0';
  host.style.overflow = 'auto';
  document.body.appendChild(host);
  return host;
}

/**
 * @param others how many profiles lie on the device besides the active one (0, 1 or 2).
 * 2941bj: sets `window.__rescueReopen` to close and reopen the dialog — it
 * stays mounted between openings, as in DataDeletionSection.
 */
export async function mountRescue(others: number): Promise<void> {
  await i18n.changeLanguage('de');
  const now = new Date().toISOString();
  const list = [
    { id: 'p-main', name: 'Anna', deviceId: 'p-main', isSeparated: false, isHidden: false, createdAt: now },
    { id: 'p-split', name: 'Anna Verein', deviceId: 'p-split', isSeparated: true, isHidden: false, createdAt: now },
    { id: 'p-sleep', name: 'Arbeit', deviceId: 'p-sleep', isSeparated: false, isHidden: false, createdAt: now },
  ].slice(0, 1 + others);
  localStorage.setItem('aregoland_profiles', JSON.stringify(list));
  localStorage.setItem('aregoland_active_profile_id', 'p-main');
  // 3301 (H5f): the other profiles lie in stands of their own — a device
  // before its start into the one view (only such a profile is a part of its
  // own in the archive; after the merge its data are in the page's).
  for (const p of list.slice(1)) {
    localStorage.setItem(`__p_${p.id}__aregoland_identity`, JSON.stringify({ deviceId: p.id, displayName: p.name }));
  }
  // An identity that can sign, so the archive can really be built (2941bj).
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  localStorage.setItem('aregoland_identity', JSON.stringify({
    deviceId: 'AC-TE-ST-29-41', keyType: 'jwk', displayName: 'Anna',
    privateKeyJwk: await crypto.subtle.exportKey('jwk', pair.privateKey),
    publicKeyJwk: await crypto.subtle.exportKey('jwk', pair.publicKey),
  }));
  const root = createRoot(hideApp());
  const render = (open: boolean) => root.render(
    React.createElement(RescueBeforeWipeDialog, {
      open, keepsAccount: true, withOtherProfiles: true, onProceed: NOOP, onCancel: NOOP,
    }),
  );
  render(true);
  (window as unknown as { __rescueReopen: () => Promise<void> }).__rescueReopen = async () => {
    render(false);
    await new Promise((r) => setTimeout(r, 300));
    render(true);
    await new Promise((r) => setTimeout(r, 300));
  };
  await new Promise((r) => setTimeout(r, 150));
}

export async function mountAnchor(hash: string): Promise<void> {
  await i18n.changeLanguage('de');
  localStorage.setItem('aregoland_eudi_hash', hash);
  createRoot(hideApp()).render(
    React.createElement(FskTab, {
      onBack: NOOP, t: i18n.t.bind(i18n), onOpenProfile: NOOP, onOpenQRCode: NOOP,
      onOpenSettings: NOOP, onOpenSearch: NOOP,
    } as never),
  );
  await new Promise((r) => setTimeout(r, 150));
}
