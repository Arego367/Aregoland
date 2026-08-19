/**
 * Faelle des UI-Standard-Pruefers — Bereich WETTER (Modul-Deckblatt 917).
 *
 * Zwei Sorten in EINER Datei (Doku 0.1.8):
 *   - `modus: 'ansicht'` — der Schirm selbst, ueber den Einhaeng-Punkt gemessen.
 *   - `modus: 'portal'` (Standard) — die ECHTEN Dialoge, Blaetter und Menues,
 *     ueber `open` aufgeklappt.
 *
 * Beides je mit einem vorbereiteten Zustand, der die Oberflaeche fuellt (leere
 * Listen messen nichts). Der Grund-Bestand kommt aus `ui-standard-audit.base.ts`
 * — hier steht nur, was DIESEN Bereich betrifft. Ablauf und Regeln:
 * `ui-standard-audit.suite.ts`.
 */
import React from 'react';

import WeatherScreen from '@/app/components/WeatherScreen';

import { makeCaseApi, NAV, type AuditCases } from './ui-standard-audit.base';

/** Ein gespeicherter Standort — dann steht die Reiter-Leiste samt Kachel da. */
const HOME_LOCATION = {
  id: 'home',
  name: 'Berlin',
  shortLabel: 'BE, Deutschland',
  kind: 'home',
  latitude: 52.52,
  longitude: 13.405,
  timezone: 'Europe/Berlin',
};

/**
 * Ein voller Wetter-Bestand im Zwischenspeicher.
 *
 * Ohne ihn zeigt der Schirm nur seinen Lade-Zustand: die echten Werte holt er
 * bei Open-Meteo, und im Pruefer gibt es kein Netz. Gemessen wuerde dann ein
 * Spinner — genau die Sorte „gruen, aber nichts geprueft", die der Ansichts-
 * Modus vermeiden soll.
 *
 * Die Stunden-Zeitstempel entstehen relativ zu JETZT, nicht als feste Kette:
 * `upcomingHours` wirft alles weg, was in der Vergangenheit liegt (es
 * vergleicht gegen `Date.now()`). Eine fest eingetragene Kette waere ab dem
 * Tag danach komplett vergangen, die Stunden-Reihe stuende leer da — dieselbe
 * Falle wie beim faelligen Datum der Tages-Ansicht (siehe `heute()` in der
 * Base). `utcOffsetSeconds: 0` passt dazu: die Zeitstempel sind hier echtes
 * UTC, und `upcomingHours` liest sie mit angehaengtem `Z`.
 */
function schnappschuss(): unknown {
  const jetzt = Date.now();
  const stunde = 3_600_000;
  const iso = (ms: number): string => new Date(ms).toISOString().slice(0, 16);
  const tag = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
  const stunden = Array.from({ length: 24 }, (_, i) => jetzt + (i + 1) * stunde);
  const tage = Array.from({ length: 7 }, (_, i) => jetzt + i * 24 * stunde);
  return {
    fetchedAt: jetzt,
    timezone: 'Europe/Berlin',
    utcOffsetSeconds: 0,
    current: {
      temperature: 17.4, windSpeed: 12, weatherCode: 3, time: iso(jetzt), isDay: true,
      uvIndex: 4, humidity: 62, precipitation: 0.2, cloudCover: 75,
      apparentTemperature: 16.1, surfacePressure: 1013, visibility: 18_000,
      windDirection: 225, windGusts: 28, dewPoint: 10.2,
      cloudCoverLow: 40, cloudCoverMid: 25, cloudCoverHigh: 10,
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
    daily: {
      time: tage.map(tag),
      weatherCode: tage.map((_, i) => [0, 3, 61, 71, 80, 95, 2][i]),
      temperatureMax: tage.map((_, i) => 20 - i),
      temperatureMin: tage.map((_, i) => 9 - (i % 3)),
      precipitationProbabilityMax: tage.map((_, i) => (i * 13) % 100),
      uvIndexMax: tage.map((_, i) => 2 + (i % 5)),
      sunrise: tage.map((ms) => `${tag(ms)}T06:12`),
      sunset: tage.map((ms) => `${tag(ms)}T20:41`),
      precipitationSum: tage.map((_, i) => (i % 3) * 1.4),
      snowfallSum: tage.map(() => 0),
      sunshineDuration: tage.map((_, i) => (6 + i) * 3600),
    },
  };
}

/**
 * Luft und Pollen — die zweite Kachel, mit ihrem eigenen Zwischenspeicher.
 *
 * Eigener Endpunkt bei Open-Meteo, eigener Topf. Sie steht nur da, wenn Werte
 * vorliegen; ohne sie fehlte der ganze aufklappbare Bereich samt „Details".
 */
function luftSchnappschuss(): unknown {
  const pollen = (current: number, dayMax: number) => ({ current, dayMax });
  return {
    fetchedAt: Date.now(),
    current: {
      europeanAqi: 34, pm2_5: 7.2, pm10: 14.8, nitrogenDioxide: 21.3, ozone: 68.4,
      time: new Date().toISOString().slice(0, 16),
    },
    pollen: {
      alder: pollen(0, 0), birch: pollen(1.2, 3.4), grass: pollen(12.5, 24.1),
      mugwort: pollen(0.4, 1.1), olive: pollen(0, 0), ragweed: pollen(2.3, 5.6),
    },
  };
}

/**
 * Standort + voller Zwischenspeicher — der Schirm mit allen Kacheln.
 *
 * Marine und Klima bleiben bewusst ungefuellt: Marine liefert fuer einen
 * Binnenland-Ort ohnehin nur Nullen (die Kachel blendet sich dann selbst aus),
 * und die Klima-Reihe waeren hundert Jahres-Punkte je Szenario — Bestand, der
 * mehr Platz braucht als die Kachel Oberflaeche hat. Beide sind damit die
 * benannte Rest-Luecke dieses Bereichs.
 */
function seedVollerSchirm(): void {
  localStorage.setItem('aregoland_weather_locations', JSON.stringify([HOME_LOCATION]));
  localStorage.setItem('aregoland_weather_active_id', 'home');
  localStorage.setItem('aregoland_weather_cache_home', JSON.stringify(schnappschuss()));
  localStorage.setItem('aregoland_air_cache_home', JSON.stringify(luftSchnappschuss()));
}

export const CASES: AuditCases = {
  // ── Ansichten ─────────────────────────────────────────────────────────────
  /**
   * Der volle Schirm: Reiter-Leiste, Jetzt-Kachel, Stunden-Reihe, Tages-Reihe
   * und die Werte-Kacheln. Bis 1172 war davon nichts gemessen — der Bereich
   * kannte nur seine zwei Portal-Faelle.
   */
  'wetter/uebersicht': {
    deck: '917',
    modus: 'ansicht',
    render: () => React.createElement(WeatherScreen, NAV as never),
    seed: seedVollerSchirm,
  },
  /**
   * Luft und Pollen aufgeklappt — die Werte-Tabelle hinter „Details". Eigener
   * Fall, weil dort eine ganze Zahlen-Liste steht, die zugeklappt niemand misst.
   */
  'wetter/luft-details': {
    deck: '917',
    modus: 'ansicht',
    open: ['button:has-text("Details")'],
    render: () => React.createElement(WeatherScreen, NAV as never),
    seed: seedVollerSchirm,
  },
  /**
   * Der Leer-Zustand — was ein frisches Geraet zuerst sieht. Eigener Fall, weil
   * er eine ganz andere Oberflaeche ist als der volle Schirm (Hinweis-Text plus
   * die beiden Einstiegs-Knoepfe) und darum eigene Tap-Ziele und Kontraste hat.
   */
  'wetter/leer': {
    deck: '917',
    modus: 'ansicht',
    render: () => React.createElement(WeatherScreen, NAV as never),
    seed: () => {
      localStorage.removeItem('aregoland_weather_locations');
      localStorage.removeItem('aregoland_weather_active_id');
    },
  },

  // ── Portal-Ebenen ─────────────────────────────────────────────────────────
  'wetter/standort-menue': {
    deck: '917',
    // Mit gespeichertem Standort verschwindet der Leer-Zustand; der sichtbare
    // Weg zu einem weiteren Ort ist die Plus-Kachel am Ende der Reiter-Leiste
    // (Deckblatt 1185, Support #108). Sie oeffnet das Menue mit den drei Wegen.
    open: ['button[aria-label="Hinzufügen"]'],
    render: () => React.createElement(WeatherScreen, NAV as never),
    seed: () => {
      localStorage.setItem('aregoland_weather_locations', JSON.stringify([HOME_LOCATION]));
      localStorage.setItem('aregoland_weather_active_id', 'home');
    },
  },
  'wetter/ort-suchen': {
    deck: '917',
    // Ohne gespeicherten Ort zeigt der Schirm seinen Leer-Zustand — von dort
    // fuehrt der Knopf „Heimat auswaehlen" in das Such-Fenster.
    open: ['button:has-text("Heimat auswählen")'],
    render: () => React.createElement(WeatherScreen, NAV as never),
    // Ausdruecklich raeumen: der Grund-Bestand legt keine Standorte an, leert
    // den Speicher aber auch nicht — der Fall davor haette seinen Ort sonst
    // stehen lassen, und der Leer-Zustand waere weg.
    seed: () => {
      localStorage.removeItem('aregoland_weather_locations');
      localStorage.removeItem('aregoland_weather_active_id');
    },
  },
};

export const { mountCase, caseTrigger, caseModus, caseIds, unmountCase } = makeCaseApi(CASES);
