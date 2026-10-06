/**
 * Test helper for `space-wish-rules.spec.ts` (2702): mounts the REAL „Regeln
 * für Wünsche" section for the founder of a house with Wünsche on.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import WishRulesSection from '@/app/components/spaces/WishRulesSection';
import { readWishRules } from '@/app/lib/space-wishes';
import { deriveDeviceIdFromJwk } from '@/app/auth/crypto';
import i18n from '@/i18n/i18n';

const SPACE = 'space-wish-rules';
let root: Root | null = null;

export async function mountWishRules(): Promise<void> {
  await i18n.changeLanguage('de');
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const me = await deriveDeviceIdFromJwk(publicKeyJwk);
  localStorage.setItem('aregoland_identity', JSON.stringify({
    deviceId: me, displayName: 'Sandra', publicKeyJwk, privateKeyJwk, keyType: 'jwk', keyMaterial: 'software', createdAt: new Date().toISOString(),
  }));
  localStorage.setItem('aregoland_spaces', JSON.stringify([{
    id: SPACE, name: 'TSV', founderId: me, createdAt: '2026-01-01T00:00:00.000Z',
    members: [{ deviceId: me, displayName: 'Sandra', role: 'founder', roles: ['founder'], joinedAt: '2026-01-01T00:00:00.000Z' }],
    channels: [], rooms: [], posts: [], customRoles: [],
    features: { channels: false, rooms: false, tasks: false, events: false, news: false, timetable: false, absence: false, customRoles: false, fsk: true, publicVisibility: false, wishes: true },
  }]));
  localStorage.removeItem('aregoland_space_wish_rules');
  document.getElementById('rules-host')?.remove();
  const host = document.createElement('div');
  host.id = 'rules-host';
  host.style.cssText = 'position:fixed;inset:0;z-index:10;overflow:auto;padding:12px;background:var(--background)';
  const appRoot = document.getElementById('root');
  if (appRoot) appRoot.style.display = 'none';
  document.body.appendChild(host);
  root?.unmount();
  root = createRoot(host);
  root.render(React.createElement(WishRulesSection, { spaceId: SPACE }));
}

export function rulesNow() {
  return readWishRules(SPACE);
}
