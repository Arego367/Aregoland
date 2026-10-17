/**
 * Test helper for `contact-insert-own-child.spec.ts` (2822u) and
 * `contact-insert-unconfirmed.spec.ts` (2822y) — 3385c/3385d test gaps. Served
 * and transformed by the Vite dev server like the other `*.mount.ts` helpers;
 * never in the build.
 *
 * Mounts the REAL ContactDetailModal for a guardian who manages two children
 * under 12 (Mia, Leo) in the local auth_ok cache, with this device confirmed
 * or not (`setDeviceTrust`).
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ContactDetailModal } from '@/app/components/ContactDetailModal';
import { saveContact } from '@/app/auth/contacts';
import { setDeviceTrust } from '@/app/auth/device-trust';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'contact-insert-host';
export const MIA = 'mia-child-device-0001';
export const LEO = 'leo-child-device-0002';
export const BEA = 'bea-test-device-0003';

let root: Root | null = null;

/**
 * @param contactId  whose detail is open — BEA (a stranger) or MIA (one of my
 *   own children as a contact)
 * @param children   which of Mia/Leo I manage
 */
export async function mountInsert(contactId: string, children: string[], trusted: boolean): Promise<void> {
  root?.unmount();
  document.getElementById(HOST_ID)?.remove();
  await i18n.changeLanguage('de');
  const names: Record<string, string> = { [MIA]: 'Mia', [LEO]: 'Leo', [BEA]: 'Prüf-Bea' };
  localStorage.setItem('aregoland_linked_children', JSON.stringify(children.map((id) => ({
    childId: id, alId: id, fsk_stufe: 6, groupId: id, displayName: names[id],
  }))));
  saveContact({ deviceId: contactId, displayName: names[contactId], publicKeyJwk: {} as JsonWebKey, addedAt: new Date().toISOString() });
  setDeviceTrust(trusted);

  const appRoot = document.getElementById('root');
  if (appRoot) appRoot.style.display = 'none';
  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);
  root = createRoot(host);
  root.render(React.createElement(ContactDetailModal, {
    contact: { id: contactId, name: names[contactId], avatar: '', categories: [], type: 'individual' },
    onClose: () => {},
    onUpdateContact: () => {},
    tabs: [],
  }));
  await new Promise((r) => setTimeout(r, 250));
}
