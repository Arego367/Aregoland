/**
 * Mount for `t2134-house-change.spec.ts` — the REAL house screen, with a house
 * change the way `App.tsx` makes it: a new `deepLink` PROP on the screen that
 * is already standing (a tapped notification while the screen is `spaces`).
 * That is why this mount owns its React root — the base's root is private, and
 * a second `mountCase` would be a remount, not a house change.
 *
 * Two houses, both mine, in two role layouts:
 *   `both`   — I may write in both channels (case 1 of 2134).
 *   `roles`  — in house A I am `member` and its channel is `writeRoles:
 *              ['admin']`; in house B I am `admin` (the role half).
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';

import i18n from '@/i18n/i18n';
import SpacesScreen from '@/app/components/SpacesScreen';
import { generateIdentityKeyPair, exportKeyPairAsJWK } from '@/app/auth/crypto';
import { SPACE_DEATHS_KEY } from '@/app/lib/space-death';

import { HOST_ID, IDENTITY, NAV, NOOP, SPACE, seedStorage } from './ui-standard-audit.base';

type Layout = 'both' | 'roles';

const ME = IDENTITY.deviceId;

function houses(layout: Layout): unknown[] {
  const a = {
    ...SPACE,
    founderId: layout === 'roles' ? 'AL-TEST-ANNA-0002' : ME,
    members: [
      layout === 'roles'
        ? { deviceId: ME, displayName: 'Ich selbst', role: 'member', roles: ['member'], joinedAt: '2026-01-02T08:00:00.000Z' }
        : { deviceId: ME, displayName: 'Ich selbst', role: 'founder', roles: ['founder'], joinedAt: '2026-01-02T08:00:00.000Z' },
      { deviceId: 'AL-TEST-ANNA-0002', displayName: 'Anna Bergmann', role: layout === 'roles' ? 'founder' : 'admin', roles: [layout === 'roles' ? 'founder' : 'admin'], joinedAt: '2026-01-03T08:00:00.000Z' },
    ],
    channels: [{
      id: 'chan-1', spaceId: 'space-1', name: 'Allgemein', isGlobal: false,
      readRoles: ['founder', 'admin', 'member'],
      writeRoles: layout === 'roles' ? ['admin'] : ['founder'],
      createdAt: '2026-01-02T08:00:00.000Z',
    }],
    rooms: [],
  };
  const b = {
    ...SPACE,
    id: 'space-2',
    name: 'Nachbarhaus',
    founderId: layout === 'roles' ? 'AL-TEST-BENE-0003' : ME,
    members: [
      layout === 'roles'
        ? { deviceId: ME, displayName: 'Ich selbst', role: 'admin', roles: ['admin'], joinedAt: '2026-01-02T08:00:00.000Z' }
        : { deviceId: ME, displayName: 'Ich selbst', role: 'founder', roles: ['founder'], joinedAt: '2026-01-02T08:00:00.000Z' },
      { deviceId: 'AL-TEST-BENE-0003', displayName: 'Bene Christensen', role: layout === 'roles' ? 'founder' : 'member', roles: [layout === 'roles' ? 'founder' : 'member'], joinedAt: '2026-01-04T08:00:00.000Z' },
    ],
    channels: [{
      id: 'chan-b', spaceId: 'space-2', name: 'Nachbarschaft', isGlobal: false,
      readRoles: ['founder', 'admin', 'member'],
      writeRoles: ['founder', 'admin'],
      createdAt: '2026-01-02T08:00:00.000Z',
    }],
    rooms: [],
  };
  return [a, b];
}

// One key pair per page — a second one would be a second identity (see the
// cheat sheet on the audit base identity).
let pairReady: Promise<void> | null = null;
function ensurePair(): Promise<void> {
  pairReady ??= (async () => {
    const pair = await generateIdentityKeyPair();
    const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
    IDENTITY.publicKeyJwk = publicKeyJwk;
    IDENTITY.privateKeyJwk = privateKeyJwk;
  })();
  return pairReady;
}

let root: Root | null = null;
let deepLinkNow: unknown = null;

function draw(): void {
  root?.render(
    React.createElement(SpacesScreen, { ...NAV, deepLink: deepLinkNow, onShowToast: NOOP } as never),
  );
}

export async function mountHouses(layout: Layout, link: unknown): Promise<void> {
  await ensurePair();
  seedStorage();
  localStorage.setItem('aregoland_spaces', JSON.stringify(houses(layout)));
  localStorage.removeItem(SPACE_DEATHS_KEY);
  await i18n.changeLanguage('de');
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.height = '100%';
  host.style.overflow = 'hidden';
  document.body.appendChild(host);
  root = createRoot(host);
  deepLinkNow = link;
  draw();
  await new Promise((resolve) => setTimeout(resolve, 250));
}

/** The house change: a new prop on the standing screen, no remount. */
export function setDeepLink(link: unknown): void {
  deepLinkNow = link;
  draw();
}

/**
 * The house dies behind the screen's back — a record in the book of the dead
 * without the event, the way a sync from elsewhere writes it. The screen learns
 * it on its next render, which the same deep link again provides.
 */
export function markDeadAndRedraw(spaceId: string): void {
  localStorage.setItem(SPACE_DEATHS_KEY, JSON.stringify({
    [spaceId]: {
      death: { v: 1, space_id: spaceId, founder_id: ME, died_at: Date.now(), account_signature: 'sig' },
    },
  }));
  deepLinkNow = { spaceId, tab: 'chats' };
  draw();
}
