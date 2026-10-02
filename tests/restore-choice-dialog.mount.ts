/**
 * Test-Helfer zu `restore-choice-dialog.spec.ts` (Aufgabe 869). Liegt bewusst
 * unter tests/ (nicht src/), wird aber vom Vite-Dev-Server ausgeliefert und
 * transformiert — so lösen sich die nackten Import-Namen (react, @/…) wie im
 * echten App-Code auf. Vorbild: `link-safety-settings.mount.ts`.
 *
 * Gemountet wird die ECHTE Abfrage mit einem vorbereiteten Zustand: „Gerät
 * frisch verbunden" plus die Angebote zweier Geschwister-Geräte, wie sie sonst
 * über den Abgleich hereinkämen.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import RestoreChoiceDialog from '@/app/components/RestoreChoiceDialog';
import i18n from '@/i18n/i18n';
import { beginRestoreChoice, noteRestoreOffer, loadRestoreChoice, getRestorePhase } from '@/app/lib/restore-choice';

export const HOST_ID = 'restore-choice-host';

export interface MountOptions {
  language: string;
  /** Angebote der Geschwister-Geräte einspielen (sonst: „niemand meldet sich"). */
  withOffers?: boolean;
  /** 2779: als Rückweg aus Geräte & Sicherung öffnen, mit so vielen antwortenden Geschwistern. */
  wayBackSiblings?: number;
}

export async function mountRestoreChoice(opts: MountOptions): Promise<void> {
  for (const key of ['aregoland_restore_phase', 'aregoland_restore_choice', 'aregoland_restore_offers', 'aregoland_restore_floor']) {
    localStorage.removeItem(key);
  }
  beginRestoreChoice();
  if (opts.withOffers) {
    noteRestoreOffer({
      deviceId: 'handy-1',
      deviceName: 'Altes Handy',
      at: Date.now(),
      pots: {
        chat_message: { n: 1200, bytes: 400_000, oldest: '2024-01-01T00:00:00.000Z' },
        cal_event: { n: 40, bytes: 8_000 },
        account_device: { n: 2, bytes: 900 },
        // 1708: Kreise und Momente — früher still im Auffangbecken.
        group: { n: 3, bytes: 1_500 },
        moment: { n: 7, bytes: 2_500 },
        // „Aufgaben und Listen" hält auch das Kochbuch, „Taschengeld" nur Taschengeld.
        recipe: { n: 4, bytes: 900 },
        pocket_money_entry: { n: 5, bytes: 400 },
        // Ein Topf, den diese App-Fassung nicht kennt.
        pot_einer_neueren_fassung: { n: 2, bytes: 200 },
      },
    });
    noteRestoreOffer({
      deviceId: 'laptop-1',
      deviceName: 'Laptop',
      at: Date.now(),
      pots: { chat_message: { n: 900, bytes: 260_000 }, diary_entry: { n: 1, bytes: 300 } },
    });
  }

  await i18n.changeLanguage(opts.language);

  // Die echte App aus dem Weg räumen — sonst liegt sie unter dem Dialog und
  // fängt Klicks ab. Ausblenden statt entfernen, damit sie nichts merkt.
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }

  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);
  const props = opts.wayBackSiblings === undefined
    ? {}
    : { wayBack: { onClose: () => {}, siblingsOnline: opts.wayBackSiblings } };
  createRoot(host).render(React.createElement(RestoreChoiceDialog, props));
  await new Promise(resolve => setTimeout(resolve, 80));
}

/** Ein Geschwister-Gerät meldet sich NACH dem Öffnen — wie über das Mesh. */
export function deliverLateOffer(): void {
  noteRestoreOffer({
    deviceId: 'tablet-1',
    deviceName: 'Tablet',
    at: Date.now(),
    pots: { contact: { n: 3, bytes: 600 } },
  });
}

/** Was hat die Abfrage wirklich festgehalten? (Speicher, nicht Anzeige.) */
export function readChoice(): { phase: string; groups: string[]; days: number | null; floor: string | null } {
  const choice = loadRestoreChoice();
  return {
    phase: getRestorePhase(),
    groups: choice?.groups ?? [],
    days: choice?.days ?? null,
    floor: localStorage.getItem('aregoland_restore_floor'),
  };
}
