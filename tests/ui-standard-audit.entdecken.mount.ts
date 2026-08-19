/**
 * Faelle des UI-Standard-Pruefers — Bereich ENTDECKEN (Modul-Deckblatt 8).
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

import DiscoverScreen from '@/app/components/DiscoverScreen';

import { makeCaseApi, NAV, type AuditCases } from './ui-standard-audit.base';

export const CASES: AuditCases = {
  // ── Ansichten ─────────────────────────────────────────────────────────────
  /**
   * Die Uebersicht: die fuenf Kategorie-Karten (Dating, Freundschaften,
   * Reisen, Veranstaltungen, Netzwerken) je mit eigenem Palette-Ton, darunter
   * der Schalter „nur bestaetigte" und der Anlege-Knopf.
   *
   * Fuenf verschiedene Toene auf einem Schirm sind fuer die Kontrast-Messung
   * der ergiebigste Fall des Moduls: ein Ton, der knapp danebenliegt, faellt
   * nur da auf, wo er auch wirklich steht.
   */
  'entdecken/uebersicht': {
    deck: '8',
    modus: 'ansicht',
    render: () => React.createElement(DiscoverScreen, NAV as never),
  },
  /**
   * Die Anlege-Maske (`view: 'create'`) — ein eigener Schirm im Schirm mit
   * Name, Kategorie-Wahl und Beschreibung. Innerer Zustand, kein Aufruf-Wert:
   * der Weg dorthin ist derselbe Knopf, den auch der Nutzer drueckt.
   */
  'entdecken/anlegen': {
    deck: '8',
    modus: 'ansicht',
    open: ['button:has-text("Neues Connect-Haus erstellen")'],
    render: () => React.createElement(DiscoverScreen, NAV as never),
  },
};

export const { mountCase, caseTrigger, caseModus, caseIds, unmountCase } = makeCaseApi(CASES);
