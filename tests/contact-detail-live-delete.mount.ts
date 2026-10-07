/**
 * Test helper for `contact-detail-live-delete.spec.ts` (2958jc). Served and
 * transformed by the Vite dev server like the other `*.mount.ts` helpers, so
 * bare imports (react, @/…) resolve as in the app; it never enters the build.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { ContactDetailModal } from '@/app/components/ContactDetailModal';
import { saveContact, clearContactDisplayName } from '@/app/auth/contacts';
import { saveSharedContactProfile, removeSharedContactProfile } from '@/app/lib/shared-contact-profiles';
import i18n from '@/i18n/i18n';

export const BEA = 'bea-test-device';
export const OTHER = 'otto-test-device';

function seed(deviceId: string, name: string, alId: string): void {
  saveContact({ deviceId, displayName: name, publicKeyJwk: {}, addedAt: new Date().toISOString(), alId });
  saveSharedContactProfile(deviceId, { displayName: name, status: 'Hallo' }, new Date().toISOString());
}

/** B (with AL-ID) shares a name; its detail opens with that name as snapshot, as App.tsx builds it. */
export async function mountDetail(nickname?: string): Promise<void> {
  await i18n.changeLanguage('de');
  seed(BEA, 'Prüf-Bea', 'AL-102QQ');
  seed(OTHER, 'Prüf-Otto', 'AL-102QR');
  const host = document.createElement('div');
  host.id = 'contact-detail-host';
  const root = document.getElementById('root');
  if (root) root.style.display = 'none';
  document.body.appendChild(host);
  createRoot(host).render(React.createElement(ContactDetailModal, {
    contact: { id: BEA, name: 'Prüf-Bea', avatar: '', categories: [], type: 'individual', ...(nickname ? { nickname } : {}) },
    onClose: () => {},
    onUpdateContact: () => {},
    tabs: [],
  }));
  await new Promise((r) => setTimeout(r, 250));
}

/** The receive branch of a profile deletion (`share.deleted` in use-p2p-handlers). */
export function deleteProfile(deviceId: string): void {
  removeSharedContactProfile(deviceId);
  clearContactDisplayName(deviceId);
  window.dispatchEvent(new CustomEvent('aregoland-shared-profile-updated', { detail: { deviceId } }));
}
