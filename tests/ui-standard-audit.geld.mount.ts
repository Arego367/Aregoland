/**
 * Faelle des UI-Standard-Pruefers — Bereich GELD (Modul-Deckblatt 9).
 *
 * Ein NEUER Bereich seit 1172: das Modul hatte bis dahin gar keinen — weder
 * Portal- noch Ansichts-Faelle.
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

import MoneyScreen from '@/app/components/MoneyScreen';

import { makeCaseApi, NAV, type AuditCases } from './ui-standard-audit.base';

export const CASES: AuditCases = {
  // ── Ansichten ─────────────────────────────────────────────────────────────
  /**
   * Der ganze Schirm: Spenden-Text, die drei kopierbaren Felder (Empfaenger,
   * IBAN, Verwendungszweck) und die QR-Kachel (0.1.19).
   *
   * Der Schirm hat keinen zweiten Zustand, den ein Fall ansteuern koennte: die
   * Kopier-Rueckmeldung ist ein Wimpernschlag und traegt keine eigene Flaeche.
   * Ein Fall reicht darum fuer das ganze Modul — und ist trotzdem ein Fall
   * mehr, als es bis 1172 gab.
   */
  'geld/uebersicht': {
    deck: '9',
    modus: 'ansicht',
    render: () => React.createElement(MoneyScreen, NAV as never),
  },
};

export const { mountCase, caseTrigger, caseModus, caseIds, unmountCase } = makeCaseApi(CASES);
