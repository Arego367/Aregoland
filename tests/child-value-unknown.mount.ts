/**
 * Mount helper for `child-value-unknown.spec.ts` (`0 App Module.md` 0.1.65).
 *
 * Mounts the REAL Family tab in its child detail view for a guardian whose
 * mirror of the child's settings is either empty or pre-filled. The child is a
 * contact with a real key — without one `pushGuardianSetting` refuses to send
 * anything, and the "both directions sendable" check would pass on a device
 * that can send nothing at all.
 *
 * Network is stubbed: every request is recorded and answered with 200, so the
 * spec can see what went out without a server.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import FamilyTab from '@/app/components/settings/FamilyTab';
import i18n from '@/i18n/i18n';
import { generateIdentityKeyPair, exportKeyPairAsJWK } from '@/app/auth/crypto';
import { whenCards } from '@/app/lib/core/app-core';

export const HOST_ID = 'child-value-unknown-host';
const GUARDIAN_ID = 'AL-TEST-PAPA-0765';
export const CHILD_ID = 'AL-TEST-KIND-0765';
export const CHILD_NAME = 'Emma';

let root: Root | null = null;
let originalFetch: typeof window.fetch | null = null;
let keys: Promise<{ guardian: Record<string, unknown>; childPublic: JsonWebKey }> | null = null;

function ensureKeys() {
  keys ??= (async () => {
    const g = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    const c = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    return { guardian: { publicKeyJwk: g.publicKeyJwk, privateKeyJwk: g.privateKeyJwk }, childPublic: c.publicKeyJwk };
  })();
  return keys;
}

export interface MountOptions {
  /** Mirror entry for the child; `undefined` = this device knows nothing. */
  mirror?: Record<string, unknown>;
}

export async function mountChildValueUnknown(opts: MountOptions = {}): Promise<void> {
  unmountChildValueUnknown();
  localStorage.clear();
  await i18n.changeLanguage('de');
  const k = await ensureKeys();
  localStorage.setItem('aregoland_identity', JSON.stringify({
    deviceId: GUARDIAN_ID, displayName: 'Papa', ...k.guardian,
    createdAt: '2026-01-01T08:00:00.000Z', keyType: 'jwk',
  }));
  localStorage.setItem('aregoland_al_id', GUARDIAN_ID);
  localStorage.setItem('aregoland_contacts', JSON.stringify([
    { deviceId: CHILD_ID, displayName: CHILD_NAME, publicKeyJwk: k.childPublic, addedAt: 1 },
  ]));
  // Level 0: below 12 the guardian settings card is shown at all.
  localStorage.setItem('aregoland_linked_children', JSON.stringify([
    { childId: CHILD_ID, alId: CHILD_ID, fsk_stufe: 0, groupId: CHILD_ID, displayName: CHILD_NAME, firstName: CHILD_NAME },
  ]));
  if (opts.mirror) {
    localStorage.setItem('aregoland_child_guardian_settings', JSON.stringify({ [CHILD_ID]: opts.mirror }));
  }

  // The guardian setting is sealed with card 10's cross-owner key part, which
  // lives in the cards module (3835an): it loads before the stub below would
  // answer its wasm with JSON.
  await whenCards();
  (window as unknown as { __sentUrls: string[] }).__sentUrls = [];
  originalFetch ??= window.fetch.bind(window);
  window.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    (window as unknown as { __sentUrls: string[] }).__sentUrls.push(url);
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof window.fetch;

  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);
  const appRoot = document.getElementById('root');
  if (appRoot) appRoot.style.display = 'none';
  const noop = (): void => undefined;
  root = createRoot(host);
  root.render(React.createElement(FamilyTab, {
    t: i18n.t.bind(i18n), initialChildId: CHILD_ID, onBack: noop, onOpenProfile: noop,
    onOpenQRCode: noop, onOpenSettings: noop, onOpenHelp: noop, onOpenSearch: noop,
  } as never));
}

/** What this device now holds for the child — the value a tap really set. */
export function mirrorEntry(): Record<string, unknown> | null {
  const map = JSON.parse(localStorage.getItem('aregoland_child_guardian_settings') ?? '{}');
  return map[CHILD_ID] ?? null;
}

export function sentUrls(): string[] {
  return (window as unknown as { __sentUrls?: string[] }).__sentUrls ?? [];
}

export function unmountChildValueUnknown(): void {
  if (originalFetch) { window.fetch = originalFetch; originalFetch = null; }
  root?.unmount();
  root = null;
  document.getElementById(HOST_ID)?.remove();
  const appRoot = document.getElementById('root');
  if (appRoot) appRoot.style.display = '';
}
