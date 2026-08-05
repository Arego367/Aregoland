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

export const CASES: AuditCases = {
  'wetter/ort-suchen': {
    deck: '917',
    // Ohne gespeicherten Ort zeigt der Schirm seinen Leer-Zustand — von dort
    // fuehrt der Knopf „Heimat auswaehlen" in das Such-Fenster.
    open: ['button:has-text("Heimat auswählen")'],
    render: () => React.createElement(WeatherScreen, NAV as never),
  },
};

export const { mountCase, caseTrigger, caseIds, unmountCase } = makeCaseApi(CASES);
