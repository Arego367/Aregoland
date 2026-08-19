/**
 * Faelle des UI-Standard-Pruefers — Bereich WETTER (Modul-Deckblatt 917).
 *
 * Gemessen werden die ECHTEN Dialoge, Blaetter und Menues des Moduls, je mit
 * einem vorbereiteten Zustand, der die Oberflaeche fuellt (leere Listen messen
 * nichts). Der Grund-Bestand kommt aus `ui-standard-audit.base.ts` — hier steht
 * nur, was DIESEN Bereich betrifft. Ablauf und Regeln: `ui-standard-audit.suite.ts`.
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

export const CASES: AuditCases = {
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
