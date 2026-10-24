/**
 * Test-Helfer, heute von `event-time-row.spec.ts` genutzt (die eigene Spec fiel
 * im Schnitt 2870a69d). Liegt bewusst unter tests/ (nicht
 * src/), wird aber vom Vite-Dev-Server ausgeliefert und transformiert. Vorbild:
 * `select-menu.mount.ts`.
 *
 * Gemountet wird das ECHTE Termin-Formular (`EventFormModal`) — es geht um die
 * Verdrahtung zwischen dem Dauer-Auswahl-Feld (0.1.32), dem „Bis"-Feld und dem
 * „Bis-Datum" der Spanne (5.4.4).
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { EventFormModal } from '@/app/components/CalendarScreen';
import i18n from '@/i18n/i18n';
import {
  addDurationPreset,
  loadUserDurationPresets,
  removeDurationPreset,
} from '@/app/lib/duration-presets';
import { whenCards } from '@/app/lib/core/app-core';

// 3642aa: card 14 lives in the core's cards module (card 0.134.5); the app
// opens this screen only once it stands — these mounts wait for it the same way.
await whenCards();

export const HOST_ID = 'event-duration-test-host';

/** Was der Nutzer wirklich gespeichert hat. */
interface SavedEvent {
  duration: string;
  customDurationMinutes?: number;
  startTime: string;
  date: string;
  endDate?: string;
  spanMode?: string;
}
let saved: SavedEvent | null = null;

export interface MountOptions {
  /** Eigene Dauer-Vorschläge, die vor dem Mounten im Speicher liegen sollen. */
  presets?: number[];
  /** Bestehender Termin — dann öffnet das Formular im Bearbeiten-Modus. */
  initial?: Record<string, unknown> | null;
}

export async function mountEventForm(opts: MountOptions = {}): Promise<void> {
  saved = null;
  await i18n.changeLanguage('de');
  // Die Reihen-Messung (`event-time-row.spec.ts`) braucht das Stylesheet der
  // App schon beim Rendern — es kommt sonst womöglich erst danach (2789).
  await import('@/styles/index.css');
  await document.fonts.ready;

  // Speicher auf einen bekannten Stand bringen — sonst hängt das Ergebnis an
  // dem, was ein früherer Testlauf liegen ließ.
  for (const mins of loadUserDurationPresets()) removeDurationPreset(mins);
  for (const mins of opts.presets ?? []) addDurationPreset(mins);

  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }

  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);

  createRoot(host).render(
    React.createElement(EventFormModal, {
      initial: (opts.initial ?? null) as never,
      defaultDate: '2026-07-29',
      defaultStartTime: '09:00',
      onSave: (ev: SavedEvent) => {
        saved = {
          duration: ev.duration,
          customDurationMinutes: ev.customDurationMinutes,
          startTime: ev.startTime,
          date: ev.date,
          endDate: ev.endDate,
          spanMode: ev.spanMode,
        };
      },
      onClose: () => {},
    }),
  );
  await new Promise((resolve) => setTimeout(resolve, 200));
}

export function readSaved() {
  return saved;
}

/** Die eigenen Vorschläge, wie sie im Speicher stehen. */
export function readPresets(): number[] {
  return loadUserDurationPresets();
}
