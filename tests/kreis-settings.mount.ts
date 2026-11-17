/**
 * Test helper for `kreis-settings.spec.ts` (1490bf, card 0.1.105).
 * Mounts the real settings screen with an adult identity.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import SettingsScreen from '@/app/components/SettingsScreen';
import { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } from '@/app/auth/crypto';
import { whenCards } from '@/app/lib/core/app-core';

// 3642aa: card 14 lives in the core's cards module (card 0.134.5); the app
// opens this screen only once it stands — these mounts wait for it the same way.
await whenCards();

let root: Root | null = null;
const NOOP = () => {};

/** 1490bq: `group` adds the group „Kegelclub"; `keepLink` opens the page as the gear in „Alle Momente" does (4949f: scrolled to „Momente aufbewahren"). */
/** 3444: `child` mounts it for a child account — with a stored „Ort mitschicken" default from before. */
export async function mount(opts: { group?: boolean; keepLink?: boolean; hiddenDay?: boolean; hiddenPerson?: boolean; child?: boolean } = {}): Promise<void> {
  unmount();
  localStorage.clear();
  const kp = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const me = await deriveDeviceIdFromJwk(kp.publicKeyJwk);
  localStorage.setItem('aregoland_identity', JSON.stringify({ ...kp, deviceId: me, displayName: 'Ich', keyType: 'jwk', createdAt: '2026-01-01T08:00:00.000Z', ...(opts.child ? { is_child: true } : {}) }));
  localStorage.setItem('aregoland_language', 'de');
  if (opts.child) localStorage.setItem('aregoland_moments_send_place_default', '1');
  localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: '2026-01-01T08:00:00.000Z', method: 'eudi', eudiHash: 'kreis-settings' }));
  // 1490bh: one day of 2019 already set to „nie mehr zeigen".
  if (opts.hiddenDay) localStorage.setItem('aregoland_moments_on_this_day_hidden', JSON.stringify([{ kind: 'day', date: '2019-10-18' }]));
  // 1490bw: Ben already hidden on this phone.
  if (opts.hiddenPerson) localStorage.setItem('aregoland_moments_hidden', JSON.stringify({ people: [{ deviceId: 'BEN-HANDY', name: 'Ben' }], periods: [] }));
  if (opts.group) {
    const groupId = 'group-' + 'e'.repeat(24);
    localStorage.setItem('aregoland_chats', JSON.stringify([{
      id: groupId, name: 'Kegelclub', avatarUrl: '', isGroup: true, lastMessage: '', roomId: groupId,
      time: '10:00', sortKey: 1_772_000_000_000, unreadCount: 0,
    }]));
  }
  const host = document.createElement('div');
  host.id = 'tmp-1490bf';
  host.style.cssText = 'position:fixed;inset:0;z-index:50;overflow:auto;background:var(--color-background, #fff)';
  document.body.appendChild(host);
  root = createRoot(host);
  root.render(React.createElement(SettingsScreen, {
    onBack: NOOP, onResetAccount: NOOP, onOpenProfile: NOOP, onOpenQRCode: NOOP, onOpenHelp: NOOP, onOpenDevices: NOOP,
    notificationDeepLink: opts.keepLink ? { submenu: 'kreis-keep', nonce: 1 } : null,
    onNotificationDeepLinkConsumed: NOOP,
  } as never));
  await new Promise((r) => setTimeout(r, 300));
}

export function unmount(): void { root?.unmount(); root = null; document.getElementById('tmp-1490bf')?.remove(); }
