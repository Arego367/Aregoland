/**
 * Test helper for the „… zuweisen" audience specs (4115t, card 11 11.13):
 * the REAL `KreisScreen` with one group of four — me, Anna, Bene, Caro — and
 * the areas Pinnwand, Abstimmungen, „Wer bringt was" and „Essen" switched on.
 *
 * Every send of the four items leaves the screen as a window event the outbox
 * hook picks up; this helper records them (kind, item id, recipients), so a
 * spec can say who an item — and each later change to it — went to.
 *
 * Lies under tests/ (not src/): the dev server serves it, the build never sees it.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import KreisScreen from '@/app/components/KreisScreen';
import AppToastHost from '@/app/components/AppToast';
import i18n from '@/i18n/i18n';
import { generateIdentityKeyPair, exportKeyPairAsJWK } from '@/app/auth/crypto';
import { bindeGrundGruppe, IDENTITY, NAV, seedStorage } from './ui-standard-audit.base';
import { whenCards } from '@/app/lib/core/app-core';
import { FOOD_SEND_EVENT } from '@/app/lib/food-offers';

await whenCards();

const HOST_ID = 'zielgruppe-host';
export const ANNA = 'AL-TEST-ANNA-0002';
export const BENE = 'AL-TEST-BENE-0003';
export const CARO = 'AL-TEST-CARO-0004';

type Sent = { kind: string; id: string; to: string[]; audience: string[] | null };
const sent: Sent[] = [];
const EVENTS: Array<[string, string, string]> = [
  ['aregoland-send-pinboard', 'pinboard', 'entry'],
  ['aregoland-send-poll', 'poll', 'poll'],
  ['aregoland-send-bring-list', 'bring', 'list'],
  [FOOD_SEND_EVENT, 'food', 'offer'],
];
let listening = false;
function listen(): void {
  if (listening) return;
  listening = true;
  for (const [name, kind, field] of EVENTS) {
    window.addEventListener(name, (e) => {
      const d = (e as CustomEvent).detail as Record<string, unknown> & { recipientDeviceIds: string[] };
      const item = d[field] as { id: string; audience?: string[] };
      sent.push({ kind, id: item.id, to: [...d.recipientDeviceIds].sort(), audience: item.audience ?? null });
    });
  }
}

/** Every recorded send, oldest first. */
export function sendsNow(): Sent[] { return sent.map((s) => ({ ...s })); }

let root: Root | null = null;
let keyPairReady: Promise<void> | null = null;
function ensureRealKeyPair(): Promise<void> {
  keyPairReady ??= (async () => {
    const pair = await generateIdentityKeyPair();
    const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
    IDENTITY.publicKeyJwk = publicKeyJwk;
    IDENTITY.privateKeyJwk = privateKeyJwk;
  })();
  return keyPairReady;
}

export async function mountZielgruppe(): Promise<void> {
  await ensureRealKeyPair();
  seedStorage();
  for (const k of ['aregoland_pinboard', 'aregoland_polls', 'aregoland_bring_lists', 'aregoland_food_offers']) localStorage.removeItem(k);
  const gruppe = await bindeGrundGruppe();
  localStorage.setItem('aregoland_chats', JSON.stringify([{
    id: gruppe, name: 'Wandergruppe', avatarUrl: '', isGroup: true,
    lastMessage: '', roomId: gruppe, time: '10:00', sortKey: 1_772_000_000_000, unreadCount: 0,
  }]));
  localStorage.setItem('aregoland_group_members', JSON.stringify({
    [gruppe]: [
      { deviceId: IDENTITY.deviceId, displayName: 'Ich selbst', role: 'owner' },
      { deviceId: ANNA, displayName: 'Anna Bergmann' },
      { deviceId: BENE, displayName: 'Bene Christensen' },
      { deviceId: CARO, displayName: 'Caro Delfs' },
    ],
  }));
  localStorage.setItem('aregoland_group_area_config', JSON.stringify({
    [gruppe]: { groupId: gruppe, enabled: ['pinboard', 'polls', 'bring', 'food'], updatedAt: '2026-03-01T09:00:00.000Z', setBy: IDENTITY.deviceId },
  }));
  listen();
  sent.length = 0;
  await i18n.changeLanguage('de');
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  if (root) { root.unmount(); root = null; }
  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.height = '100%';
  host.style.overflow = 'auto';
  document.body.appendChild(host);
  root = createRoot(host);
  root.render(React.createElement(React.Fragment, null,
    React.createElement(KreisScreen, { ...NAV, identity: IDENTITY, initialOpenGroupId: gruppe } as never),
    React.createElement(AppToastHost),
  ));
  await new Promise((r) => setTimeout(r, 400));
}
