/**
 * Test-Helfer zu `guardian-lock-notice.spec.ts` (Aufgabe 989). Liegt bewusst
 * unter tests/ (nicht src/), wird aber vom Vite-Dev-Server ausgeliefert und
 * transformiert — so lösen sich die nackten Import-Namen (react, @/…) wie im
 * echten App-Code auf. Nur der Dev-Server lädt das; in den Produktions-Build
 * geht es nicht ein.
 *
 * Vorbild: `app-lock-settings.mount.ts` (derselbe Aufbau).
 *
 * Gemessen werden zwei ECHTE Einstellungs-Flächen mit dem Kind-Zustand
 * darunter: die Benachrichtigungen (vier gesperrte Schalter-Zeilen + Ruhezeiten)
 * und die Startseiten-Wahl (gesperrte Auswahl-Liste). Beide gehen durch
 * denselben Hook — was hier hält, hält auf allen neun Flächen.
 */
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import NotificationsTab from '@/app/components/settings/NotificationsTab';
import { StartScreenSettingsSections } from '@/app/components/settings/StartScreenSettingsTab';
import WorldSettingsTab from '@/app/components/settings/WorldSettingsTab';
import HausSettingsTab from '@/app/components/settings/HausSettingsTab';
import MenschenSettingsTab from '@/app/components/settings/MenschenSettingsTab';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'guardian-lock-host';

/** Geräte-ID des Verwalters, der im Test alles gesetzt hat. */
export const GUARDIAN_ID = 'guardian-mama-1';
/** Name, unter dem er im lokalen Kontakt-Eintrag steht. */
export const GUARDIAN_NAME = 'Mama';

export interface MountOptions {
  /** Welche Fläche gerendert wird. */
  screen: 'notifications' | 'startScreen' | 'world' | 'haus' | 'menschen';
  /** Kind-Konto mit Verwalter (sonst: Erwachsener ohne Verwalter). */
  child?: boolean;
  /**
   * Hat der Verwalter die Kategorien wirklich gesetzt? `false` = Kind-Konto,
   * aber keine Vorgabe — dann darf NICHTS gesperrt und kein Hinweis da sein.
   */
  locked?: boolean;
  /** Verwalter im lokalen Kontakt-Eintrag namentlich bekannt (Vorgabe: ja). */
  guardianKnown?: boolean;
  /** FSK-Stufe des Kontos (Vorgabe 6). Ab 12 fällt jede Sperre (987). */
  fsk?: 0 | 6 | 12;
}

const KEYS = [
  'aregoland_identity',
  'aregoland_fsk',
  'aregoland_contacts',
  'aregoland_guardian_locks',
  'aregoland_notifications',
  'aregoland_quiet_hours',
  'aregoland_quiet_hours_guardian',
  'aregoland_start_screen',
  'aregoland_child_world_mode',
  'aregoland_child_room_likes',
  'aregoland_child_settings',
];

function seed(opts: MountOptions): void {
  for (const k of KEYS) localStorage.removeItem(k);

  const fsk = opts.fsk ?? 6;
  if (opts.child) {
    localStorage.setItem('aregoland_identity', JSON.stringify({
      deviceId: 'kind-1',
      displayName: 'Kind',
      is_child: true,
      guardians: [GUARDIAN_ID],
    }));
    localStorage.setItem('aregoland_fsk', JSON.stringify({
      level: fsk,
      verified: fsk !== 0,
      verifiedAt: '2026-01-01T00:00:00.000Z',
      method: fsk >= 12 ? 'eudi' : 'parent',
    }));
    if (opts.guardianKnown !== false) {
      localStorage.setItem('aregoland_contacts', JSON.stringify([
        { deviceId: GUARDIAN_ID, displayName: GUARDIAN_NAME },
      ]));
    }
  } else {
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'erwachsen-1', displayName: 'Ich' }));
    localStorage.setItem('aregoland_fsk', JSON.stringify({
      level: 18, verified: true, verifiedAt: '2026-01-01T00:00:00.000Z', method: 'eudi',
    }));
  }

  if (opts.locked) {
    // Genau die Form, die `applyGuardianSetting` schreibt.
    const stamp = { guardianId: GUARDIAN_ID, at: '2026-08-01T10:00:00.000Z' };
    localStorage.setItem('aregoland_guardian_locks', JSON.stringify({
      notifications: stamp,
      quiet_hours: stamp,
      start_screen: stamp,
      world: stamp,
      calls: stamp,
      room_likes: stamp,
    }));
    // Die Werte, die der Verwalter damit gesetzt hat.
    localStorage.setItem('aregoland_child_world_mode', 'limited');
    localStorage.setItem('aregoland_child_settings', JSON.stringify({ calls_enabled: false }));
    localStorage.setItem('aregoland_notifications', JSON.stringify({
      push: false, messages: true, calls: true, sounds: false,
    }));
    localStorage.setItem('aregoland_quiet_hours_guardian', JSON.stringify({
      enabled: true,
      windows: [{ id: 'w1', label: 'Schule', start: '08:00', end: '13:00', days: [1, 2, 3, 4, 5] }],
    }));
    localStorage.setItem('aregoland_start_screen', 'calendar');
  }
}

/** Hält den Akkordeon-Zustand wie `AppSettingsTab` — nur eine Karte offen. */
function StartScreenHarness() {
  const [openSection, setOpenSection] = useState<string | null>('startScreen');
  return React.createElement(StartScreenSettingsSections, {
    openSection,
    onToggle: (key: string) => setOpenSection((prev) => (prev === key ? null : key)),
  });
}

const noop = () => {};

export async function mountGuardianLock(opts: MountOptions): Promise<void> {
  seed(opts);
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

  const t = i18n.t.bind(i18n) as (key: string, o?: Record<string, unknown>) => string;
  const headerProps = { onBack: noop, onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop, onOpenSearch: noop };
  const screens: Record<MountOptions['screen'], () => React.ReactElement> = {
    notifications: () => React.createElement(NotificationsTab, { ...headerProps, t }),
    startScreen: () => React.createElement(StartScreenHarness),
    world: () => React.createElement(WorldSettingsTab, headerProps),
    haus: () => React.createElement(HausSettingsTab, headerProps),
    menschen: () => React.createElement(MenschenSettingsTab, { ...headerProps, t }),
  };

  createRoot(host).render(screens[opts.screen]());
  await new Promise((r) => setTimeout(r, 300));
}
