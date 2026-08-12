/**
 * Test-Helfer zu `device-unlisted-banner.spec.ts` (Aufgabe 1131b). Liegt wie die
 * anderen `*.mount.ts` unter tests/, wird vom Vite-Dev-Server ausgeliefert und
 * transformiert — so lösen sich die nackten Import-Namen (react, @/…) wie im
 * echten App-Code auf. Nur der Dev-Server lädt das; in den Produktions-Build
 * geht es nicht ein.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import DeviceUnlistedBanner from '@/app/components/DeviceUnlistedBanner';
import { noteOwnRegistryEntry } from '@/app/lib/device-unlisted';
import type { OwnRegistryEntryState } from '@/app/auth/identity';

const EVIDENCE_KEY = 'aregoland_device_unlisted';

/**
 * Mountet den app-weiten Hinweis. `evidence` ist die Beweislage, die das echte
 * Modul sonst über Tage aufbaut — hier direkt gelegt, damit der Test nicht 24 h
 * warten muss. `null` = keine Beweislage (der Hinweis darf dann nicht kommen).
 *
 * Der Zähl-Weg selbst (Entprellung) ist NICHT hier geprüft, sondern in
 * `tests/device-unlisted.smoke.mjs` über eine gestellte Uhr. Dieser Test schaut
 * auf die Oberfläche: erscheint der Hinweis nur, wenn er verdient ist, sagt er
 * das Ehrliche, ist er bedienbar, und lässt er sich NICHT wegklicken.
 */
export function mountDeviceUnlistedBanner(evidence: { firstAt: number; lastAt: number; count: number } | null): void {
  if (evidence) localStorage.setItem(EVIDENCE_KEY, JSON.stringify(evidence));
  else localStorage.removeItem(EVIDENCE_KEY);

  const host = document.createElement('div');
  host.id = 'device-unlisted-host';
  host.style.cssText = 'position:fixed;inset:0;z-index:10;overflow:auto;';
  const root = document.getElementById('root');
  if (root) root.style.display = 'none';
  document.body.appendChild(host);

  // Zählt mit, ob der Knopf den VORHANDENEN Weg zu den Geräte-Einstellungen
  // feuert (App.tsx hört darauf) — statt sich einen eigenen zu erfinden.
  const w = window as unknown as { __deviceSettingsOpened?: number };
  w.__deviceSettingsOpened = 0;
  window.addEventListener('aregoland-open-device-settings', () => {
    w.__deviceSettingsOpened = (w.__deviceSettingsOpened ?? 0) + 1;
  });

  createRoot(host).render(React.createElement(DeviceUnlistedBanner));
}

/** Eine Registry-Antwort ins echte Modul geben (fürs Enden-von-selbst). */
export function feedRegistryAnswer(state: OwnRegistryEntryState): void {
  noteOwnRegistryEntry(state);
}
