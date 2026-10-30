/**
 * Test helper for `moment-media-waiting.spec.ts` (1490af, card 11.9).
 * Served by the Vite dev server like the other `*.mount.ts`.
 *
 * A group „Kegelclub" with one moment of Ben's whose video was not taken in:
 *   'size'     — 300 MB, above this device's value
 *   'cellular' — 12 MB, held because the device was on mobile data
 *   'small'    — 1490be: the small version of a photo lies here, the original (4 MB) waits at Ben
 *   'smallVideo' — 1490bd: the still frame of a 300-MB video lies here, the video waits at Ben
 *   'videoHere'  — 3892: the video itself lies here, nothing waits
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import KreisScreen from '@/app/components/KreisScreen';
import { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } from '@/app/auth/crypto';
import { putMomentMedia } from '@/app/lib/moment-media';
import { whenCards } from '@/app/lib/core/app-core';

// 3642aa: card 14 lives in the core's cards module (card 0.134.5); the app
// opens this screen only once it stands — these mounts wait for it the same way.
await whenCards();

let root: Root | null = null;
const NOOP = () => {};

export async function mount(lage: 'size' | 'cellular' | 'small' | 'smallVideo' | 'videoHere' | 'inCloud' | 'placeSent' | 'tagsSent'): Promise<void> {
  unmount();
  localStorage.clear();
  const kp = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const me = await deriveDeviceIdFromJwk(kp.publicKeyJwk);
  const identity = { ...kp, deviceId: me, displayName: 'Ich', keyType: 'jwk', createdAt: '2026-01-01T08:00:00.000Z' };
  localStorage.setItem('aregoland_identity', JSON.stringify(identity));
  localStorage.setItem('aregoland_language', 'de');
  localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: '2026-01-01T08:00:00.000Z', method: 'eudi', eudiHash: 'moment-media-waiting' }));

  const BEN = 'BEN-HANDY';
  const groupId = 'group-' + 'c'.repeat(24);
  localStorage.setItem('aregoland_group_meta', JSON.stringify({ [groupId]: { id: groupId, name: 'Kegelclub', createdAt: '2026-01-02T03:04:05.000Z' } }));
  localStorage.setItem('aregoland_group_members', JSON.stringify({ [groupId]: [
    { deviceId: BEN, displayName: 'Ben', role: 'owner' }, { deviceId: me, displayName: 'Ich', role: 'member' },
    // 4115t: a third member, so „Moment zuweisen“ can leave somebody out.
    { deviceId: 'CARA-HANDY', displayName: 'Cara', role: 'member' },
  ] }));
  localStorage.setItem('aregoland_device_sync_known_devices', JSON.stringify([]));
  localStorage.setItem('aregoland_chats', JSON.stringify([{
    id: groupId, name: 'Kegelclub', avatarUrl: '', isGroup: true, lastMessage: '', roomId: groupId,
    time: '10:00', sortKey: 1_772_000_000_000, unreadCount: 0,
  }]));
  localStorage.setItem('aregoland_group_area_config', JSON.stringify({
    [groupId]: { groupId, enabled: ['moments'], updatedAt: '2026-03-01T09:00:00.000Z', setBy: BEN },
  }));
  const now = new Date().toISOString();
  // 1490bv: this device takes tags from others (as a suggestion).
  if (lage === 'tagsSent') localStorage.setItem('aregoland_moments_tags_take', '1');
  const bytes = lage === 'size' ? 300 * 1024 * 1024 : 12 * 1024 * 1024;
  if (lage === 'small' || lage === 'smallVideo') {
    // A real little JPEG (red square), drawn here so the full view shows a picture.
    const cv = document.createElement('canvas'); cv.width = 64; cv.height = 48;
    const cx = cv.getContext('2d')!; cx.fillStyle = '#c33'; cx.fillRect(0, 0, 64, 48);
    await putMomentMedia({ id: 'mm-small-1490be', kind: 'photo', dataUrl: cv.toDataURL('image/jpeg', 0.7), storedAt: now });
  }
  if (lage === 'inCloud') {
    // 1490bq: the cleanup rule took the original to the own cloud — only the small version lies here.
    const cv = document.createElement('canvas'); cv.width = 64; cv.height = 48;
    const cx = cv.getContext('2d')!; cx.fillStyle = '#3c3'; cx.fillRect(0, 0, 64, 48);
    await putMomentMedia({ id: 'mm-cloud-1490bq', kind: 'photo', dataUrl: '', inCloud: true, storedAt: now });
    await putMomentMedia({ id: 'mm-cloud-1490bq.s', kind: 'photo', dataUrl: cv.toDataURL('image/jpeg', 0.7), storedAt: now });
  }
  localStorage.setItem('aregoland_moments', JSON.stringify([{
    id: 'moment-1490af', authorDeviceId: BEN, authorName: 'Ben', text: 'Alle neune, in Zeitlupe.',
    createdAt: now, updatedAt: now, groupId, groupIdVetted: true,
    recipients: [{ deviceId: me, name: 'Ich' }],
    ...(lage === 'tagsSent'
      // 1490bv: Ben gave his tags along.
      ? { tags: ['Ausflug', 'Kegeln'] }
      : lage === 'placeSent'
      // 1490bu: Ben switched „Ort mitschicken" on.
      ? { place: { lat: 48.13743, lon: 11.57549 } }
      : lage === 'inCloud'
      ? { mediaId: 'mm-cloud-1490bq', mediaKind: 'photo' }
      : lage === 'small'
      ? { mediaId: 'mm-small-1490be', mediaKind: 'photo', mediaSmall: true, mediaWaiting: { kind: 'photo', bytes: 4 * 1024 * 1024, cause: 'small', peer: BEN } }
      : lage === 'smallVideo'
        ? { mediaId: 'mm-small-1490be', mediaKind: 'video', mediaSmall: true, mediaWaiting: { kind: 'video', bytes: 300 * 1024 * 1024, cause: 'small', peer: BEN } }
        : lage === 'videoHere'
        ? { mediaId: 'mm-video-3892', mediaKind: 'video' }
        : { mediaWaiting: { kind: 'video', bytes, cause: lage, peer: BEN } }),
  }]));

  const host = document.createElement('div');
  host.id = 'tmp-1490af';
  host.style.cssText = 'position:fixed;inset:0;z-index:50;overflow:auto;background:var(--color-background, #fff)';
  document.body.appendChild(host);
  root = createRoot(host);
  root.render(React.createElement(KreisScreen, {
    onBack: NOOP, onOpenProfile: NOOP, onOpenQRCode: NOOP, onOpenSettings: NOOP, onOpenHelp: NOOP,
    identity,
  } as never));
  await new Promise((r) => setTimeout(r, 300));
}

export function unmount(): void { root?.unmount(); root = null; document.getElementById('tmp-1490af')?.remove(); }
