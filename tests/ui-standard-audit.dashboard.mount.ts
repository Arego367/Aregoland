/**
 * Faelle des UI-Standard-Pruefers — Bereich DASHBOARD (Modul-Deckblatt 3).
 *
 * Ein NEUER Bereich seit 1172: die Startseite hatte bis dahin gar keinen —
 * weder Portal- noch Ansichts-Faelle. Sie ist der erste Schirm nach dem
 * Entsperren und war damit die groesste ungemessene Flaeche der App.
 *
 * Zwei Sorten in EINER Datei (Doku 0.1.8):
 *   - `modus: 'ansicht'` — der Schirm selbst, ueber den Einhaeng-Punkt gemessen.
 *   - `modus: 'portal'` (Standard) — Dialoge, Blaetter und Menues, ueber `open`
 *     aufgeklappt. Seit 1258 auch hier; bis dahin trug die Datei nur Ansichten.
 *
 * WAS DIE STARTSEITE AN PORTALEN HAT — und was nicht:
 *   - Das Konto-Menue am Avatar. Es ist das EINZIGE Portal des Moduls.
 *   - Der Hinweis an einer gesperrten Kachel ist KEINES. Er laeuft ueber den
 *     Toast-Stapel, und der haengt am `AppToastHost` in `App.tsx` — also in der
 *     echten App, im `#root`. Der Pruefer sucht Portal-Ebenen ausdruecklich
 *     AUSSERHALB davon; ein Toast traegt weder Dialog-Rolle noch die Marke
 *     `data-app-overlay` und waere selbst dann keine Ebene, wenn man den Wirt
 *     mit einhinge. Gemessen gehoert er trotzdem — aber als eigener Baustein,
 *     nicht als Startseiten-Fall.
 *   - Handgebaute Ueberlagerungen (`fixed inset-0` ohne Dialog-Rolle, die
 *     tueckischste Blindstelle aus 0.1.8) gibt es in `DashboardScreen.tsx`
 *     keine — nachgesehen, nicht vermutet.
 *
 * Der Grund-Bestand kommt aus `ui-standard-audit.base.ts` — hier steht nur, was
 * DIESEN Bereich betrifft. Ablauf und Regeln: `ui-standard-audit.suite.ts`.
 */
import React from 'react';

import DashboardScreen from '@/app/components/DashboardScreen';

import { makeCaseApi, IDENTITY, NOOP, type AuditCases } from './ui-standard-audit.base';

/**
 * Die Startseite mit allem, was sie zum Aufbau verlangt.
 *
 * `onNavigate` ist Pflicht — jede Kachel haengt daran; die vier Konto-Wege
 * kommen wie ueberall aus `NAV`, nur dass dieser Schirm kein `onBack` kennt
 * (er ist die Wurzel).
 */
function startseite(props: Record<string, unknown> = {}): React.ReactElement {
  return React.createElement(DashboardScreen, {
    onNavigate: NOOP,
    onOpenProfile: NOOP,
    onOpenQRCode: NOOP,
    onOpenSettings: NOOP,
    onOpenHelp: NOOP,
    onOpenWeather: NOOP,
    ...props,
  } as never);
}

/**
 * Ein Standort samt Wetter-Zwischenspeicher — dann steht die Wetter-Anzeige im
 * Kopf, statt sich stumm auszublenden.
 *
 * Die Stunden entstehen relativ zu JETZT, nicht als feste Kette: die Vorschau
 * wirft alles weg, was in der Vergangenheit liegt (`upcomingHours` vergleicht
 * gegen `Date.now()`). Eine fest eingetragene Kette waere ab dem Tag danach
 * vollstaendig vergangen und die Reihe stuende leer da — dieselbe Falle wie
 * beim faelligen Datum der Tages-Ansicht (siehe `heute()` in der Base).
 */
function seedWetter(): void {
  const jetzt = Date.now();
  const stunde = 3_600_000;
  const iso = (ms: number): string => new Date(ms).toISOString().slice(0, 16);
  const stunden = Array.from({ length: 12 }, (_, i) => jetzt + (i + 1) * stunde);
  localStorage.setItem(
    'aregoland_weather_locations',
    JSON.stringify([
      {
        id: 'home', name: 'Berlin', shortLabel: 'BE, Deutschland', kind: 'home',
        latitude: 52.52, longitude: 13.405, timezone: 'Europe/Berlin',
      },
    ]),
  );
  localStorage.setItem('aregoland_weather_active_id', 'home');
  localStorage.setItem(
    'aregoland_weather_cache_home',
    JSON.stringify({
      fetchedAt: jetzt,
      timezone: 'Europe/Berlin',
      utcOffsetSeconds: 0,
      current: {
        temperature: 17.4, windSpeed: 12, weatherCode: 3, time: iso(jetzt), isDay: true,
        uvIndex: 4, humidity: 62, precipitation: 0.2, cloudCover: 75,
        apparentTemperature: 16.1, surfacePressure: 1013, visibility: 18_000,
        windDirection: 225, windGusts: 28, dewPoint: 10.2,
      },
      hourly: {
        time: stunden.map(iso),
        temperature: stunden.map((_, i) => 17 - (i % 6)),
        weatherCode: stunden.map((_, i) => [0, 2, 3, 61, 80][i % 5]),
        precipitationProbability: stunden.map((_, i) => (i * 7) % 100),
        precipitation: stunden.map((_, i) => (i % 4) * 0.3),
        humidity: stunden.map((_, i) => 55 + (i % 20)),
        snowfall: stunden.map(() => 0),
      },
      daily: { time: [], weatherCode: [], temperatureMax: [], temperatureMin: [] },
    }),
  );
  // Die Stunden-Vorschau im Kopf haengt an einer GERAETE-Einstellung
  // (`weatherHeaderHoursStorageKey` in `weather.ts`). Der Vorgabewert ist zwar
  // schon 3, aber ausdruecklich gesetzt: ein Fall, dessen Inhalt an einem
  // Default haengt, wird stumm leer, sobald der Default sich aendert.
  localStorage.setItem(`aregoland.weather.headerHours.v1.${IDENTITY.deviceId}`, '3');
}

export const CASES: AuditCases = {
  // ── Ansichten ─────────────────────────────────────────────────────────────
  /**
   * Die Startseite, wie sie aufschlaegt: das Kachel-Raster in seiner
   * Vorgabe-Ordnung, der Kopf mit Profil-Weg.
   */
  'dashboard/startseite': {
    deck: '3',
    modus: 'ansicht',
    render: () => startseite(),
  },
  /**
   * Dieselbe Seite mit Wetter im Kopf und Zaehlern an zwei Kacheln — die
   * Fassung, die ein benutztes Konto wirklich sieht. Eigener Fall, weil beides
   * eigene Flaechen mitbringt (die Zaehler-Schildchen sitzen auf der
   * Kachel-Farbe, nicht auf dem Grund).
   */
  'dashboard/startseite-voll': {
    deck: '3',
    modus: 'ansicht',
    render: () => startseite({ chatUnreadCount: 3, kreisUnreadCount: 12 }),
    seed: seedWetter,
  },

  // ── Portal-Ebenen ─────────────────────────────────────────────────────────
  /**
   * Das Konto-Menue am Avatar — Profil, QR-Code, Einstellungen, Hilfe.
   *
   * Der Kopf haengt es ueber den gemeinsamen Menue-Baustein (0.1.33) an den
   * Dokument-Rumpf; gemessen wird also die aufgeklappte Ebene, nicht der Kopf.
   * Ausloeser ist der Avatar selbst (`[aria-label="Menue"]`, hier mit Umlaut) —
   * er IST der Knopf, ein zweites Kopf-Menue gibt es nicht (0.1.1).
   *
   * Der Fall misst die Startseiten-Fassung des Menues: vier Eintraege, keine
   * Seiten-Aktionen. Das ist keine Doppelung des Chat-Falls, sondern die andere
   * Haelfte derselben Flaeche — der Chat schiebt Seiten-Aktionen samt
   * Trennstrich dazu, die Startseite nicht, und die kurze Liste steht damit auf
   * einer anderen Hoehe im Fenster. Kommt hier je eine Seiten-Aktion dazu, faellt
   * sie ab dem Tag in diesen Fall.
   */
  'dashboard/kopf-menue': {
    deck: '3',
    open: ['[aria-label="Menü"]'],
    render: () => startseite(),
  },
};

export const { mountCase, caseTrigger, caseModus, caseIds, unmountCase } = makeCaseApi(CASES);
