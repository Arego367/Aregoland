/**
 * Faelle des UI-Standard-Pruefers — Bereich KREIS (Modul-Deckblatt 918).
 *
 * Gemessen werden die ECHTEN Dialoge, Blaetter und Menues des Moduls, je mit
 * einem vorbereiteten Zustand, der die Oberflaeche fuellt (leere Listen messen
 * nichts). Der Grund-Bestand kommt aus `ui-standard-audit.base.ts` — hier steht
 * nur, was DIESEN Bereich betrifft. Ablauf und Regeln: `ui-standard-audit.suite.ts`.
 */
import React from 'react';

import KreisScreen from '@/app/components/KreisScreen';

import { makeCaseApi, IDENTITY, NAV, type AuditCases } from './ui-standard-audit.base';

export const CASES: AuditCases = {
  'kreis/gruppe-erstellen': {
    deck: '918',
    open: ['[aria-label="Menü"]', '[role="menuitem"]:has-text("Gruppe erstellen")'],
    render: () => React.createElement(KreisScreen, { ...NAV, identity: IDENTITY } as never),
  },
};

export const { mountCase, caseTrigger, caseIds, unmountCase } = makeCaseApi(CASES);
