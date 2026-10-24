/**
 * Test-Helfer zu `moment-moderation-founder.spec.ts` (1673, Card 11.27/11.41).
 * Wird wie die anderen `*.mount.ts` vom Vite-Dev-Server ausgeliefert.
 *
 * Gemountet wird immer am ERSATZgeraet: Identitaet und Konto-Schluessel sind
 * echt (die Kennung ist der Fingerabdruck des Schluessels) — mit einer Attrappe
 * entstuende nie ein Gruender-Beleg, und der Anker-Weg waere still tot.
 *
 * `lage`:
 *   'ersatz-anker' — gebundene Kennung meines Kontos, der Gruender-Eintrag
 *                    benennt das abgemeldete alte Geraet          → Knopf
 *   'ohne-beglaubigung' — dieselbe Gruppe, aber ein Fingerabdruck-Konto ohne
 *                    Beglaubigung des Konto-Schluessels            → Grund + Geste
 *   'p14'          — alte Kennung, das alte Geraet abgemeldet     → Grund
 *   'ac-kennung'   — gebundene Kennung meines Kontos, aber DIESES Geraet traegt
 *                    eine Kennung der alten Sorte (1673f)            → Grund
 *   'fremd'        — Bens Gruppe, ich bin Mitglied                 → nichts
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import KreisScreen from '@/app/components/KreisScreen';
import { ensureAccountKey } from '@/app/lib/account-key';
import { ensureAccountKeyCert } from '@/app/lib/account-key-cert';
import { generateBoundGroupId } from '@/app/lib/group-founder-binding';
import { currentGroupId } from '@/app/lib/group-move';
import { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } from '@/app/auth/crypto';
import { whenCards } from '@/app/lib/core/app-core';

// 3642aa: card 14 lives in the core's cards module (card 0.134.5); the app
// opens this screen only once it stands — these mounts wait for it the same way.
await whenCards();

let root: Root | null = null;
const NOOP = () => {};

export async function mount(lage: string): Promise<void> {
  unmount();
  localStorage.clear();
  const kp = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const me = await deriveDeviceIdFromJwk(kp.publicKeyJwk);
  const identity = { ...kp, deviceId: me, displayName: 'Ich', keyType: 'jwk', createdAt: '2026-01-01T08:00:00.000Z' };
  localStorage.setItem('aregoland_identity', JSON.stringify(identity));
  localStorage.setItem('aregoland_language', 'de');
  localStorage.setItem('aregoland_eudi_hash', 'moment-moderation-founder');
  localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: '2026-01-01T08:00:00.000Z', method: 'eudi', eudiHash: 'moment-moderation-founder' }));
  await ensureAccountKey();
  await ensureAccountKeyCert({ allowTouch: false });

  const A1 = 'A1-ALTES-HANDY';
  const BEN = 'BEN-HANDY';
  const bound = lage === 'ersatz-anker' || lage === 'ohne-beglaubigung' || lage === 'ac-kennung';
  const groupId = bound ? (await generateBoundGroupId())! : 'group-' + 'b'.repeat(24);
  if (!groupId) throw new Error(`Aufbau '${lage}': keine gebundene Kennung`);

  if (lage === 'ohne-beglaubigung') {
    // Die ECHTE Lage eines Fingerabdruck-Kontos nach einer Konto-Schluessel-
    // Konvergenz: der Schluessel ist da, seine Beglaubigung durch dieses Geraet
    // nicht, und ohne Touch entsteht keine.
    localStorage.removeItem('aregoland_account_key_cert');
    localStorage.setItem('aregoland_identity', JSON.stringify({ ...identity, keyType: 'android-keystore' }));
  }

  if (lage === 'ac-kennung') {
    // Bestand der alten 48-Bit-Sorte (`crypto.ts`: weiter gueltig). Der Schluessel
    // bleibt echt und beglaubigt — nur die Kennung ist nicht sein Fingerabdruck.
    localStorage.setItem('aregoland_identity', JSON.stringify({ ...identity, deviceId: 'AC-0123-4567-89AB' }));
  }

  const members = lage === 'fremd'
    ? [{ deviceId: BEN, displayName: 'Ben', role: 'owner' }, { deviceId: me, displayName: 'Ich', role: 'member' }]
    : [{ deviceId: A1, displayName: 'Ich', role: 'owner' }, { deviceId: BEN, displayName: 'Ben', role: 'member' }];
  const owner = lage === 'fremd' ? BEN : A1;
  localStorage.setItem('aregoland_group_meta', JSON.stringify({ [groupId]: { id: groupId, name: 'Kegelclub', createdAt: '2026-01-02T03:04:05.000Z' } }));
  localStorage.setItem('aregoland_group_members', JSON.stringify({ [groupId]: members }));
  localStorage.setItem('aregoland_device_sync_known_devices', JSON.stringify([]));
  localStorage.setItem('aregoland_chats', JSON.stringify([{
    id: groupId, name: 'Kegelclub', avatarUrl: '', isGroup: true, lastMessage: '', roomId: groupId,
    time: '10:00', sortKey: 1_772_000_000_000, unreadCount: 0,
  }]));
  localStorage.setItem('aregoland_group_area_config', JSON.stringify({
    [groupId]: { groupId, enabled: ['moments'], updatedAt: '2026-03-01T09:00:00.000Z', setBy: owner },
  }));
  const now = new Date().toISOString();
  localStorage.setItem('aregoland_moments', JSON.stringify([{
    id: 'moment-1673', authorDeviceId: BEN, authorName: 'Ben', text: 'Neun Kegel auf einen Wurf.',
    createdAt: now, updatedAt: now, groupId, groupIdVetted: true, moderators: [owner],
    recipients: [{ deviceId: JSON.parse(localStorage.getItem('aregoland_identity')!).deviceId, name: 'Ich' }],
  }]));

  // Riegel wie in `group-ownership-notice.mount.ts`: laeuft der Umzug (11.36)
  // doch los, zeigte der Schirm auf eine Gruppe, die es nicht mehr gibt.
  if (currentGroupId(groupId) !== groupId) throw new Error(`Aufbau '${lage}': der Umzug hat die Gruppe weggezogen`);

  const host = document.createElement('div');
  host.id = 'tmp-1673';
  // Ueber der ausgeblendeten App im `#root` — sonst laege der Schirm unterhalb des Sichtfelds.
  host.style.cssText = 'position:fixed;inset:0;z-index:50;overflow:auto;background:var(--color-background, #fff)';
  document.body.appendChild(host);
  root = createRoot(host);
  root.render(React.createElement(KreisScreen, {
    onBack: NOOP, onOpenProfile: NOOP, onOpenQRCode: NOOP, onOpenSettings: NOOP, onOpenHelp: NOOP,
    identity: JSON.parse(localStorage.getItem('aregoland_identity')!),
  } as never));
  await new Promise((r) => setTimeout(r, 300));
  if (currentGroupId(groupId) !== groupId) throw new Error(`Aufbau '${lage}': der Umzug hat die Gruppe waehrend des Renderns weggezogen`);
}

export function unmount(): void { root?.unmount(); root = null; document.getElementById('tmp-1673')?.remove(); }
