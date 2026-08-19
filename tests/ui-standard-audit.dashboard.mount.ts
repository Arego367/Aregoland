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
 *     aufgeklappt. Hier steht heute keiner: Portal-Faelle dieses Moduls sind
 *     ausdruecklich NICHT Teil von 1172k und bekommen ein eigenes Deckblatt.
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
};

export const { mountCase, caseTrigger, caseModus, caseIds, unmountCase } = makeCaseApi(CASES);
