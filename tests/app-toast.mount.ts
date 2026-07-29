/**
 * Test-Helfer zu `app-toast-keyboard.spec.ts`. Liegt bewusst unter tests/
 * (nicht src/), wird aber vom Vite-Dev-Server ausgeliefert und transformiert —
 * so lösen sich die nackten Import-Namen (react, @/…) wie im echten App-Code
 * auf. Vorbild: `restore-choice-dialog.mount.ts`.
 *
 * Gemountet wird der ECHTE Toast-Host (`0 App Modul.md` 0.1.20) mit einem
 * vorbereiteten Toast — nachgestellt ist die Haus-Beitrittsanfrage aus
 * `use-inbox-listener.ts`: ganzer Toast antippbar (Deep-Link) UND Aktions-Knopf.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import AppToastHost from '@/app/components/AppToast';
import i18n from '@/i18n/i18n';
import { hideAppToast, showAppToast } from '@/app/lib/app-toast';

export const HOST_ID = 'app-toast-test-host';

export interface MountOptions {
  /** Ganzer Toast antippbar (Deep-Link in den Mitglieder-Tab). */
  withOnClick: boolean;
  /** Aktions-Knöpfe „Annehmen"/„Ablehnen" anhängen. */
  withActions: boolean;
}

/** Was der Nutzer wirklich ausgelöst hat — in der Reihenfolge des Auslösens. */
const fired: string[] = [];

export async function mountAppToast(opts: MountOptions): Promise<void> {
  fired.length = 0;
  hideAppToast();
  await i18n.changeLanguage('de');

  // Die echte App aus dem Weg räumen — sonst liegt sie unter dem Toast und
  // fängt Klicks ab. Ausblenden statt entfernen, damit sie nichts merkt.
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }

  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);
  createRoot(host).render(React.createElement(AppToastHost));
  await new Promise((resolve) => setTimeout(resolve, 80));

  showAppToast({
    text: 'Neue Beitrittsanfrage von Mia',
    type: 'info',
    // Lange Standzeit: gemessen wird an der Tastatur, nicht gegen die Uhr.
    durationMs: 120_000,
    ...(opts.withOnClick ? { onClick: () => fired.push('open') } : {}),
    ...(opts.withActions
      ? {
          actions: [
            { label: 'Annehmen', onAction: () => fired.push('accept') },
            { label: 'Ablehnen', onAction: () => fired.push('reject') },
          ],
        }
      : {}),
  });

  // Einblend-Animation (motion/react, y −80 → 0) abwarten. Vorher wandert der
  // Toast noch: Tastendrücke träfen einen bewegten Zustand und die Tap-Ziel-
  // Messung läse die verkleinerte Zwischenstufe statt der Endgröße.
  await new Promise((resolve) => setTimeout(resolve, 500));
}

export function readFired(): string[] {
  return [...fired];
}
