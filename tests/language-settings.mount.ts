/**
 * Test-Helfer zu `language-settings.spec.ts`. Liegt bewusst unter tests/ (nicht
 * src/), wird aber vom Vite-Dev-Server ausgeliefert und transformiert — so lösen
 * sich die nackten Import-Namen (react, @/…) wie im echten App-Code auf. Nur der
 * Dev-Server lädt das; in den Produktions-Build geht es nicht ein.
 *
 * Vorbild: `app-lock-settings.mount.ts` (derselbe Aufbau).
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import AppSettingsTab from '@/app/components/settings/AppSettingsTab';
import { setLanguage } from '@/i18n/i18n';

export const HOST_ID = 'language-settings-host';

export interface MountOptions {
  /** Sprache, in der die Seite startet — sie gilt dann als „auf dem Gerät". */
  language: string;
}

export async function mountLanguageSettings(opts: MountOptions): Promise<void> {
  await setLanguage(opts.language);

  // Die echte App aus dem Weg räumen: sonst hängen die Sektionen unter ihr und
  // liegen außerhalb des sichtbaren Bereichs — Playwright kann dann nicht
  // klicken. Ausblenden statt entfernen, damit die laufende App nichts merkt.
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  document.getElementById(HOST_ID)?.remove();

  const host = document.createElement('div');
  host.id = HOST_ID;
  // Die Seite füllt die Höhe ihres Behälters (`h-full`) — ohne feste Höhe wäre
  // sie 0 px hoch und nichts anklickbar.
  host.style.height = '100vh';
  document.body.appendChild(host);
  const noop = () => {};
  createRoot(host).render(
    React.createElement(AppSettingsTab, {
      onBack: noop,
      onOpenProfile: noop,
      onOpenQRCode: noop,
      onOpenSettings: noop,
      onOpenSearch: noop,
    }),
  );

  await new Promise((r) => setTimeout(r, 250));
}
