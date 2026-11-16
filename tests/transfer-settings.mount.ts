/**
 * Test-Helfer zu `transfer-settings.spec.ts`. Liegt bewusst unter tests/ (nicht
 * src/), wird aber vom Vite-Dev-Server ausgeliefert und transformiert — so lösen
 * sich die nackten Import-Namen (react, @/…) wie im echten App-Code auf.
 * Vorbild: `small-parts.mount.ts`.
 *
 * Gemountet werden die beiden Teile zur Übertragungs-Schleuse (894, 0.36):
 * der app-weite Tempo-Regler (4937l: offene Gruppe „Übertragen“) und der Vorrang je Art. Beide hängen in echten
 * Einstellungs-Seiten; hier stehen sie für sich, damit der Test das Verhalten
 * prüft und nicht den Weg dorthin.
 */
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  TransferSpeedGroup,
  TransferPrioritySection,
} from '@/app/components/settings/TransferSettingsTab';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'transfer-settings-host';

const h = React.createElement;

function Harness() {
  // Beide Karten dauerhaft aufgeklappt: der Auf-/Zu-Weg gehört dem
  // Aufklapp-Baustein (0.1.5) und wird dort geprüft, nicht hier. Darum je
  // Karte ein eigener Zustand statt des Akkordeons der echten Seite — sonst
  // wäre immer nur eine der beiden sichtbar.
  const [zu, setZu] = useState<Record<string, boolean>>({});
  const toggle = (key: string) => setZu((cur) => ({ ...cur, [key]: !cur[key] }));

  return h(
    'div',
    { style: { width: 420 } },
    // 4937l: the speed cap is the open ÜBERTRAGEN group now — nothing to open.
    h(TransferSpeedGroup),
    h(TransferPrioritySection, {
      kinds: ['menschen', 'sicherung'],
      openSection: zu.transferPriority ? null : 'transferPriority',
      onToggle: toggle,
    }),
  );
}

export async function mountTransferSettings(): Promise<void> {
  // Jeder Lauf startet ohne Vorbelegung — sonst hinge das Ergebnis am
  // vorherigen Test.
  localStorage.removeItem('aregoland_transfer_rate');
  localStorage.removeItem('aregoland_transfer_priority');
  await i18n.changeLanguage('de');

  // Die echte App aus dem Weg räumen — sonst liegt sie darunter und fängt
  // Klicks ab. Ausblenden statt entfernen, damit sie nichts merkt.
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }

  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);
  createRoot(host).render(h(Harness));
  await new Promise((resolve) => setTimeout(resolve, 120));
}

/** Was wirklich auf dem Gerät steht (die Schleuse liest genau das). */
export function readStored(): { rate: string | null; priority: string | null } {
  return {
    rate: localStorage.getItem('aregoland_transfer_rate'),
    priority: localStorage.getItem('aregoland_transfer_priority'),
  };
}
