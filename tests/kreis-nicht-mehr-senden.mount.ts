/**
 * Test helper for `kreis-nicht-mehr-senden.spec.ts` (4393): the row above the
 * group list at „Nicht zugestellt", on the REAL Kreis screen, with one ended
 * Sendung of mine into the group lying in a circle queue.
 *
 * Lies under tests/ on purpose (not src/): the dev server serves it, the
 * production build does not take it in.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import KreisScreen from '@/app/components/KreisScreen';
import i18n from '@/i18n/i18n';
import { generateIdentityKeyPair, exportKeyPairAsJWK } from '@/app/auth/crypto';
import { bindeGrundGruppe, IDENTITY, NAV, seedStorage } from './ui-standard-audit.base';
import { whenCards } from '@/app/lib/core/app-core';
import { stampReceipt } from '@/app/lib/circle-receipts';
import { pollReceipts, readCirclePending } from '@/app/lib/circle-receipt-queues';
import { writePollPending } from '@/app/lib/poll';
import { readCircleGroupStates } from '@/app/lib/sending-read';

await whenCards();

const HOST_ID = 'nicht-mehr-senden-host';
const PEER = 'AL-TEST-ANNA-0002';

declare global {
  interface Window {
    __nmsGruppe: string | null;
    __nmsLiegt: () => number;
    __nmsZustand: () => string | null;
  }
}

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

/** The Kreis takes its group cards from the chats (see kreis-anlegen-rueckkehr.mount.ts). */
function seedGruppenChat(gruppe: string): void {
  localStorage.setItem('aregoland_chats', JSON.stringify([{
    id: gruppe, name: 'Wandergruppe', avatarUrl: '', isGroup: true,
    lastMessage: '', roomId: gruppe, time: '10:00', sortKey: 1_772_000_000_000, unreadCount: 0,
  }]));
}

/** `count` polls of mine into the group, parked for Anna, whose trying ENDED. */
function parkEnded(gruppe: string, count = 1): void {
  const room = [IDENTITY.deviceId, PEER].sort().join(':');
  const now = new Date().toISOString();
  const questions = ['Grillen?', 'Wandern?', 'Kino?', 'Baden?', 'Zelten?'];
  const entries = questions.slice(0, count).map((question, i) => stampReceipt(
    { id: `nms-poll-${i}-${gruppe}`, groupId: gruppe, question, options: [], multi: false, votes: [], createdBy: IDENTITY.deviceId, createdAt: now, updatedAt: now },
    'group-area', `nms-ack-${i}`,
  ));
  if (!writePollPending(room, entries as never)) throw new Error('poll entries not stored');
  for (let i = 0; i < count; i++) pollReceipts.endTrying(room, `nms-ack-${i}`, Date.now() - 1000);
}

export async function mountKreisNichtZugestellt(count = 1): Promise<void> {
  await ensureRealKeyPair();
  seedStorage();
  const gruppe = await bindeGrundGruppe();
  seedGruppenChat(gruppe);
  parkEnded(gruppe, count);
  await i18n.changeLanguage('de');
  window.__nmsGruppe = gruppe;
  window.__nmsLiegt = () => readCirclePending().filter((e) => e.groupId === gruppe).length;
  window.__nmsZustand = () => readCircleGroupStates().states.get(gruppe) ?? null;
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  if (root) { root.unmount(); root = null; }
  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.height = '100%';
  host.style.overflow = 'hidden';
  document.body.appendChild(host);
  root = createRoot(host);
  root.render(React.createElement(KreisScreen, { ...NAV, identity: IDENTITY } as never));
  await new Promise((r) => setTimeout(r, 400));
}
