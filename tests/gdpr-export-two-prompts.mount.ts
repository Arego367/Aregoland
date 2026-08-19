/**
 * Test-Helfer zu `gdpr-export-two-prompts.spec.ts`. Liegt wie die übrigen
 * `*.mount.ts` unter tests/, wird vom Vite-Dev-Server ausgeliefert und
 * transformiert — so lösen sich die nackten Import-Namen (react, @/…) wie im
 * echten App-Code auf. Nur der Dev-Server lädt das; in den Produktions-Build
 * geht es nicht ein.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import GdprExportDialog from '@/app/components/settings/GdprExportDialog';
import i18n from '@/i18n/i18n';
import type { UserIdentity } from '@/app/auth/identity';

/** Schlüssel-Typ des Konts, mit dem der Dialog gemountet wird. */
export type MountKeyType = 'webauthn' | 'android-keystore' | 'jwk';

/**
 * Mountet den Export-Dialog mit einer Identität des gewünschten Schlüssel-Typs.
 * Die Identität muss nicht signierfähig sein: der Dialog entscheidet allein
 * über `identity.keyType`, und der Export selbst wird hier nie ausgelöst.
 */
export async function mountGdprExportDialog(keyType: MountKeyType): Promise<void> {
  localStorage.clear();
  localStorage.setItem('aregoland_language', 'de');
  await i18n.changeLanguage('de');

  const identity = {
    deviceId: 'AL-TEST-1178',
    displayName: 'Test',
    publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' },
    keyType,
    createdAt: new Date().toISOString(),
    ...(keyType === 'webauthn' ? { credentialId: 'test-credential' } : {}),
    ...(keyType === 'android-keystore' ? { keystoreAlias: 'test-alias' } : {}),
    ...(keyType === 'jwk' ? { privateKeyJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y', d: 'd' } } : {}),
  } as UserIdentity;

  // Eigener Host über der App: der Dialog rendert per Portal, aber die App
  // darunter würde den Screenshot bestimmen. Sie wird hier nicht gebraucht.
  const host = document.createElement('div');
  host.id = 'gdpr-dialog-host';
  host.style.cssText = 'position:fixed;inset:0;z-index:10;overflow:auto;';
  const root = document.getElementById('root');
  if (root) root.style.display = 'none';
  document.body.appendChild(host);

  createRoot(host).render(
    React.createElement(GdprExportDialog, {
      open: true,
      onClose: () => {},
      identity,
    }),
  );
  // `analyzeGdprMedia()` läuft beim Öffnen — ohne Chats ist es sofort fertig,
  // aber der Zustandswechsel „analyzing" → „ready" braucht einen Tick.
  await new Promise((r) => setTimeout(r, 250));
}
