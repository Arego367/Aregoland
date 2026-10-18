/**
 * Test helper for `kreis-settings.spec.ts` (1490bf, card 0.1.105).
 * Mounts the real settings screen with an adult identity.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import SettingsScreen from '@/app/components/SettingsScreen';
import { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } from '@/app/auth/crypto';

let root: Root | null = null;
const NOOP = () => {};

export async function mount(): Promise<void> {
  unmount();
  localStorage.clear();
  const kp = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const me = await deriveDeviceIdFromJwk(kp.publicKeyJwk);
  localStorage.setItem('aregoland_identity', JSON.stringify({ ...kp, deviceId: me, displayName: 'Ich', keyType: 'jwk', createdAt: '2026-01-01T08:00:00.000Z' }));
  localStorage.setItem('aregoland_language', 'de');
  localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: '2026-01-01T08:00:00.000Z', method: 'eudi', eudiHash: 'kreis-settings' }));
  const host = document.createElement('div');
  host.id = 'tmp-1490bf';
  host.style.cssText = 'position:fixed;inset:0;z-index:50;overflow:auto;background:var(--color-background, #fff)';
  document.body.appendChild(host);
  root = createRoot(host);
  root.render(React.createElement(SettingsScreen, {
    onBack: NOOP, onResetAccount: NOOP, onOpenProfile: NOOP, onOpenQRCode: NOOP, onOpenHelp: NOOP, onOpenDevices: NOOP,
  } as never));
  await new Promise((r) => setTimeout(r, 300));
}

export function unmount(): void { root?.unmount(); root = null; document.getElementById('tmp-1490bf')?.remove(); }
