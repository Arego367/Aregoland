/**
 * Faelle des UI-Standard-Pruefers — Bereich TAGEBUCH (Modul-Deckblatt 918).
 *
 * Gemessen werden die ECHTEN Dialoge, Blaetter und Menues des Moduls, je mit
 * einem vorbereiteten Zustand, der die Oberflaeche fuellt (leere Listen messen
 * nichts). Der Grund-Bestand kommt aus `ui-standard-audit.base.ts` — hier steht
 * nur, was DIESEN Bereich betrifft. Ablauf und Regeln: `ui-standard-audit.suite.ts`.
 */
import React from 'react';

import DiaryScreen from '@/app/components/DiaryScreen';

import { makeCaseApi, NAV, type AuditCases } from './ui-standard-audit.base';

export const CASES: AuditCases = {
  'tagebuch/eintrag-lesen': {
    deck: '918',
    open: ['button:has-text("Ein langer Tag")'],
    render: () => React.createElement(DiaryScreen, NAV as never),
  },
};

export const { mountCase, caseTrigger, caseIds, unmountCase } = makeCaseApi(CASES);
