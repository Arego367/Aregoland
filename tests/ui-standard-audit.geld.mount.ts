/**
 * Faelle des UI-Standard-Pruefers — Bereich GELD (Modul-Deckblatt 9).
 *
 * Ein NEUER Bereich seit 1172: das Modul hatte bis dahin gar keinen — weder
 * Portal- noch Ansichts-Faelle.
 *
 * Zwei Sorten in EINER Datei (Doku 0.1.8):
 *   - `modus: 'ansicht'` — der Schirm selbst, ueber den Einhaeng-Punkt gemessen.
 *   - `modus: 'portal'` (Standard) — Dialoge, Blaetter und Menues, ueber `open`
 *     aufgeklappt. Seit 1258 auch hier; bis dahin trug die Datei nur Ansichten.
 *
 * WAS GELD AN PORTALEN HAT — vollstaendig, mitsamt dem, was hier NICHT steht:
 *
 *   1. Das Konto-Menue am Avatar. Steht unten als Fall.
 *   2. Der Bestaetigungs-Dialog des Geraete-Balkens. `MoneyScreen` setzt
 *      `DeviceConfirmBanner` oben auf die Seite; auf einem unbestaetigten Geraet
 *      OHNE mitgereisten Nachweis oeffnet dessen Knopf einen Dialog. Gemessen
 *      wird er in `konto/geraet-bestaetigen`, und dort GENAU EINMAL fuer die
 *      ganze App — der Balken sitzt auf jeder Seite mit gesperrten Aktionen.
 *      Ein zweiter Fall hier maesse nicht mehr, sondern dasselbe: eine
 *      Portal-Ebene haengt am Dokument-Rumpf, nicht in der Seite darunter; was
 *      hinter ihr liegt, geht in keinen der vier Messwerte ein. Verschwindet der
 *      Balken je aus diesem Schirm, faellt hier auch nichts weg.
 *
 * `MoneyScreen.tsx` selbst macht nichts auf: die Kopier-Rueckmeldung ist ein
 * Wimpernschlag am Knopf, die QR-Kachel steht fest in der Seite. Handgebaute
 * Ueberlagerungen (`fixed inset-0` ohne Dialog-Rolle, die tueckischste
 * Blindstelle aus 0.1.8) gibt es im Modul keine — nachgesehen, nicht vermutet.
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

  // ── Portal-Ebenen ─────────────────────────────────────────────────────────
  /**
   * Das Konto-Menue am Avatar — Profil, QR-Code, Einstellungen, Hilfe.
   *
   * Der Kopf haengt es ueber den gemeinsamen Menue-Baustein (0.1.33) an den
   * Dokument-Rumpf; gemessen wird die aufgeklappte Ebene, nicht der Kopf.
   * Ausloeser ist der Avatar selbst — er IST der Knopf (0.1.1).
   *
   * Die einzige Portal-Ebene, die dieses Modul selbst aufmacht (zum zweiten,
   * geliehenen siehe Datei-Kopf). Der Fall steht hier und nicht nur einmal
   * app-weit, weil `AppHeader` die Liste je Schirm aus Konto-Wegen PLUS dessen
   * Seiten-Aktionen zusammensetzt: Geld gibt heute keine mit, und kaeme je eine
   * dazu, wuerde sie ab dem Tag gemessen.
   */
  'geld/kopf-menue': {
    deck: '9',
    open: ['[aria-label="Menü"]'],
    render: () => React.createElement(MoneyScreen, NAV as never),
  },
};

export const { mountCase, caseTrigger, caseModus, caseIds, unmountCase } = makeCaseApi(CASES);
