/**
 * Test-Helfer zu `official-space-removed.spec.ts` (Aufgabe 1135). Liegt bewusst
 * unter tests/ (nicht src/), wird aber vom Vite-Dev-Server ausgeliefert und
 * transformiert — so lösen sich die nackten Import-Namen (react, @/…) wie im
 * echten App-Code auf. Nur der Dev-Server lädt das; in den Produktions-Build
 * geht es nicht ein.
 *
 * Vorbild: `guardian-lock-notice.mount.ts` (derselbe Aufbau).
 *
 * Gemessen werden zwei ECHTE Flächen: die Haus-Liste (früher stand dort der
 * festverdrahtete „Aregoland"-Eintrag ganz oben) und die Hilfe (dort liegen
 * jetzt die zwei Sachen, die am Sonder-Raum hingen — Datenschutzerklärung und
 * App-Status).
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import SpacesScreen from '@/app/components/SpacesScreen';
import HelpScreen from '@/app/components/HelpScreen';
import { deriveDeviceIdFromJwk } from '@/app/auth/crypto';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';

export const HOST_ID = 'official-removed-host';

export interface MountOptions {
  /** Welche Fläche gerendert wird. */
  screen: 'spaces' | 'help';
  /** Ein eigenes Haus im Speicher (sonst: leerer Bestand). */
  withSpace?: boolean;
}

const KEYS = [
  'aregoland_identity',
  'aregoland_fsk',
  'aregoland_spaces',
  'aregoland_spaces_order',
  'aregoland_official_tiles',
];

async function seed(opts: MountOptions): Promise<void> {
  for (const k of KEYS) localStorage.removeItem(k);

  // Echtes Schlüsselpaar: `SpacesScreen` signiert beim Aufbau (Gründer-Anker,
  // Rollen-Kette). Eine Identität ohne privaten Schlüssel wirft dort sofort
  // `software_identity_missing_private_key` und der Bildschirm bleibt leer.
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
  );
  const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const myId = await deriveDeviceIdFromJwk(publicKeyJwk);

  localStorage.setItem('aregoland_identity', JSON.stringify({
    deviceId: myId,
    displayName: 'Ich',
    isMainDevice: true,
    publicKeyJwk,
    privateKeyJwk,
    keyType: 'jwk',
    keyMaterial: 'software',
    createdAt: '2026-01-01T00:00:00.000Z',
  }));
  localStorage.setItem('aregoland_fsk', JSON.stringify({
    level: 18, verified: true, verifiedAt: '2026-01-01T00:00:00.000Z', method: 'eudi',
  }));

  if (opts.withSpace) {
    localStorage.setItem('aregoland_spaces', JSON.stringify([{
      id: 'space-test-1',
      name: 'Mein Testhaus',
      description: 'Ein ganz gewöhnliches Haus',
      template: 'community',
      color: 'blue',
      founderId: myId,
      members: [{ deviceId: myId, displayName: 'Ich', role: 'founder', joinedAt: '2026-01-01T00:00:00.000Z' }],
      posts: [],
      channels: [],
      rooms: [],
      customRoles: [],
      createdAt: '2026-01-01T00:00:00.000Z',
      visibility: 'private',
      fsk: 6,
    }]));
  }
}

const noop = () => {};

export async function mountOfficialRemoved(opts: MountOptions): Promise<void> {
  // The app loads Hilfe and Haus only once the cards module stands
  // (`screen-chunks.ts`); mounted directly, the screen must wait the same way.
  await whenCards();
  await seed(opts);
  await i18n.changeLanguage('de');

  // Die echte App aus dem Weg räumen: sonst hängt die Fläche unter ihr und liegt
  // außerhalb des sichtbaren Bereichs — Playwright kann dann nicht klicken.
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  document.getElementById(HOST_ID)?.remove();

  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.height = '100vh';
  document.body.appendChild(host);

  const headerProps = { onBack: noop, onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop };
  const screens: Record<MountOptions['screen'], () => React.ReactElement> = {
    spaces: () => React.createElement(SpacesScreen, { ...headerProps, onOpenHelp: noop }),
    help: () => React.createElement(HelpScreen, { ...headerProps, onOpenSettings: noop }),
  };

  createRoot(host).render(screens[opts.screen]());
  await new Promise((r) => setTimeout(r, 400));
}
