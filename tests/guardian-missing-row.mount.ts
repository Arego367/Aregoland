/**
 * Mount helper for `guardian-missing-row.spec.ts` (`0 App Module.md` 0.1.91, 3212e).
 *
 * Mounts the REAL Family tab on a child device. The server (stubbed fetch)
 * names two guardians; the identity on this device holds only the first one
 * (`guardians`). The second is the dropped-guardian case: the server still
 * lists it, this device holds no witnessed anchor for it.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import FamilyTab from '@/app/components/settings/FamilyTab';
import i18n from '@/i18n/i18n';
import { generateIdentityKeyPair, exportKeyPairAsJWK } from '@/app/auth/crypto';
import { GUARDIAN_DROP_NOTE_EVENT } from '@/app/lib/guardian-drop-note';

export const HOST_ID = 'guardian-missing-row-host';
const CHILD_ID = 'AL-TEST-KIND-3212';
export const HELD_ID = 'AL-TEST-MAMA-3212';
export const MISSING_ID = 'AL-TEST-PAPA-3212';
const NAMES: Record<string, string> = { [HELD_ID]: 'Mama', [MISSING_ID]: 'Papa' };

let root: Root | null = null;
let originalFetch: typeof window.fetch | null = null;

export async function mountGuardianRows(): Promise<void> {
  unmountGuardianRows();
  localStorage.clear();
  await i18n.changeLanguage('de');
  const k = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  localStorage.setItem('aregoland_identity', JSON.stringify({
    deviceId: CHILD_ID, displayName: 'Emma', publicKeyJwk: k.publicKeyJwk, privateKeyJwk: k.privateKeyJwk,
    createdAt: '2026-01-01T08:00:00.000Z', keyType: 'jwk', is_child: true, guardians: [HELD_ID],
  }));
  localStorage.setItem('aregoland_al_id', CHILD_ID);

  originalFetch ??= window.fetch.bind(window);
  window.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    let body: unknown = { ok: true };
    if (url.includes('whoami')) body = { guardian_1: HELD_ID, guardian_2: MISSING_ID };
    const m = /\/child-settings\/([^?]+)/.exec(url);
    if (m) body = { firstName: NAMES[decodeURIComponent(m[1])] };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof window.fetch;

  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);
  const appRoot = document.getElementById('root');
  if (appRoot) appRoot.style.display = 'none';
  const noop = (): void => undefined;
  root = createRoot(host);
  root.render(React.createElement(FamilyTab, {
    t: i18n.t.bind(i18n), onBack: noop, onOpenProfile: noop,
    onOpenQRCode: noop, onOpenSettings: noop, onOpenHelp: noop, onOpenSearch: noop,
  } as never));
}

/** The dropped guardian is scanned again: this device now holds it, and the drop note says so. */
export function holdMissingGuardian(): void {
  const id = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}');
  id.guardians = [HELD_ID, MISSING_ID];
  localStorage.setItem('aregoland_identity', JSON.stringify(id));
  window.dispatchEvent(new Event(GUARDIAN_DROP_NOTE_EVENT));
}

export function unmountGuardianRows(): void {
  if (originalFetch) { window.fetch = originalFetch; originalFetch = null; }
  root?.unmount();
  root = null;
  document.getElementById(HOST_ID)?.remove();
  const appRoot = document.getElementById('root');
  if (appRoot) appRoot.style.display = '';
}
