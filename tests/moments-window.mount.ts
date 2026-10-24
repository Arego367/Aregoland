/**
 * Test helper for `moments-window.spec.ts` (1490bc, card 0.1.105 / 11.8).
 * Served by the Vite dev server like the other `*.mount.ts`.
 *
 * A group „Kegelclub" with 30 moments in the warm feed (2025 and 2026) and 12
 * that lie only in the cold archive (2019) — the case nobody could reach
 * before: the window must show all three years and open the archived ones.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import KreisScreen from '@/app/components/KreisScreen';
import { archiveMoments, deleteArchivedMoments, readAllArchivedMoments } from '@/app/lib/moment-archive';
import { putMomentMedia, writeMomentMediaFlag } from '@/app/lib/moment-media';
import { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } from '@/app/auth/crypto';
import { whenCards } from '@/app/lib/core/app-core';

// 3642aa: card 14 lives in the core's cards module (card 0.134.5); the app
// opens this screen only once it stands — these mounts wait for it the same way.
await whenCards();

let root: Root | null = null;
const NOOP = () => {};

/**
 * 1490bq: the same window on a device with its own cloud and an announced
 * cleanup round (24 October: 2019 with 12 originals, 2018 with 3). The cloud
 * is only configured, never reached — the round lies ahead, so nothing lists.
 */
export async function mountWithCleanup(cloud = true): Promise<void> {
  await mount({ cloud });
}

/**
 * 1490bh: the same window with three pictures on today's date — two from last
 * year, one from seven years ago (warm, each with a little drawn photo).
 */
export async function mountOnThisDay(): Promise<void> {
  await mount({ onThisDay: true });
}

export async function mount(opts: { cloud?: boolean; onThisDay?: boolean } = {}): Promise<void> {
  unmount();
  localStorage.clear();
  await writeMomentMediaFlag('keep-round', null);
  await writeMomentMediaFlag('keep-next-not-before', null);
  if (opts.cloud !== undefined) {
    if (opts.cloud) {
      localStorage.setItem('aregoland_backup_cloud_access', JSON.stringify({ provider: 's3', config: { endpoint: 'https://s3.invalid', bucket: 'b' } }));
      localStorage.setItem('aregoland_eudi_hash', 'moments-window');
    }
    const items = [
      ...Array.from({ length: 12 }, (_, i) => ({ mediaId: `mm-a${i}`, year: 2019 })),
      ...Array.from({ length: 3 }, (_, i) => ({ mediaId: `mm-b${i}`, year: 2018 })),
    ];
    await writeMomentMediaFlag('keep-round', { day: '2026-10-24', items, kept: [] });
  }
  const kp = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const me = await deriveDeviceIdFromJwk(kp.publicKeyJwk);
  const identity = { ...kp, deviceId: me, displayName: 'Ich', keyType: 'jwk', createdAt: '2026-01-01T08:00:00.000Z' };
  localStorage.setItem('aregoland_identity', JSON.stringify(identity));
  localStorage.setItem('aregoland_language', 'de');
  localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: '2026-01-01T08:00:00.000Z', method: 'eudi', eudiHash: 'moments-window' }));

  const BEN = 'BEN-HANDY';
  const groupId = 'group-' + 'd'.repeat(24);
  localStorage.setItem('aregoland_group_meta', JSON.stringify({ [groupId]: { id: groupId, name: 'Kegelclub', createdAt: '2019-01-02T03:04:05.000Z' } }));
  localStorage.setItem('aregoland_group_members', JSON.stringify({ [groupId]: [
    { deviceId: BEN, displayName: 'Ben', role: 'owner' }, { deviceId: me, displayName: 'Ich', role: 'member' },
  ] }));
  localStorage.setItem('aregoland_device_sync_known_devices', JSON.stringify([]));
  localStorage.setItem('aregoland_chats', JSON.stringify([{
    id: groupId, name: 'Kegelclub', avatarUrl: '', isGroup: true, lastMessage: '', roomId: groupId,
    time: '10:00', sortKey: 1_772_000_000_000, unreadCount: 0,
  }]));
  localStorage.setItem('aregoland_group_area_config', JSON.stringify({
    [groupId]: { groupId, enabled: ['moments'], updatedAt: '2026-03-01T09:00:00.000Z', setBy: BEN },
  }));
  const moment = (id: string, at: string, text: string) => ({
    id, authorDeviceId: BEN, authorName: 'Ben', text, createdAt: at, updatedAt: at, groupId, groupIdVetted: true,
    recipients: [{ deviceId: me, name: 'Ich' }],
  });
  const warm = [];
  for (let i = 0; i < 30; i++) {
    const year = i < 18 ? 2026 : 2025;
    const month = i % 9;
    warm.push(moment(`w-${i}`, new Date(Date.UTC(year, month, 3 + (i % 20), 12)).toISOString(), `Warm ${i}`));
  }
  if (opts.onThisDay) {
    const now = new Date();
    const cv = document.createElement('canvas'); cv.width = 64; cv.height = 48;
    const cx = cv.getContext('2d')!; cx.fillStyle = '#36c'; cx.fillRect(0, 0, 64, 48);
    const photo = cv.toDataURL('image/jpeg', 0.7);
    const days: [string, number, number][] = [['t-1a', now.getFullYear() - 1, 10], ['t-1b', now.getFullYear() - 1, 16], ['t-7', now.getFullYear() - 7, 12]];
    for (const [id, year, hour] of days) {
      const at = new Date(year, now.getMonth(), now.getDate(), hour).toISOString();
      await putMomentMedia({ id: `mm-${id}`, kind: 'photo', dataUrl: photo, storedAt: at });
      warm.push({ ...moment(id, at, `Damals ${id}`), mediaId: `mm-${id}`, mediaKind: 'photo' } as never);
    }
  }
  warm.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  localStorage.setItem('aregoland_moments', JSON.stringify(warm));
  const old = (await readAllArchivedMoments()).map((m) => m.id);
  if (old.length) await deleteArchivedMoments(old);
  const cold = [];
  for (let i = 0; i < 12; i++) cold.push(moment(`a-${i}`, new Date(Date.UTC(2019, 2, 1 + i, 12)).toISOString(), `Alt ${i}`));
  await archiveMoments(cold);

  const host = document.createElement('div');
  host.id = 'tmp-1490bc';
  host.style.cssText = 'position:fixed;inset:0;z-index:50;overflow:auto;background:var(--color-background, #fff)';
  document.body.appendChild(host);
  root = createRoot(host);
  root.render(React.createElement(KreisScreen, {
    onBack: NOOP, onOpenProfile: NOOP, onOpenQRCode: NOOP, onOpenSettings: NOOP, onOpenHelp: NOOP,
    identity,
  } as never));
  await new Promise((r) => setTimeout(r, 300));
}

export function unmount(): void { root?.unmount(); root = null; document.getElementById('tmp-1490bc')?.remove(); }
