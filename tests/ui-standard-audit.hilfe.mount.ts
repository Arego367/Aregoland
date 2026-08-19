/**
 * Faelle des UI-Standard-Pruefers — Bereich HILFE (Modul-Deckblatt 2).
 *
 * Ein NEUER Bereich seit 1172. Der Hilfe-Schirm fiel in keinen der bisherigen
 * elf Bereiche und war nirgends gemessen — obwohl er der Ort ist, an den ein
 * Mensch geht, wenn er nicht weiterkommt. Wer dort selbst nicht weiterkommt,
 * hat keinen naechsten Ort mehr.
 *
 * Ablauf und Regeln: `ui-standard-audit.suite.ts`.
 */
import React from 'react';

import HelpScreen from '@/app/components/HelpScreen';

import { makeCaseApi, IDENTITY, NOOP, type AuditCases } from './ui-standard-audit.base';

/**
 * Der Hilfe-Schirm mit allem, was er verlangt.
 *
 * Er nimmt die Identitaet als Eigenschaft (nicht aus dem Speicher) — mehrere
 * seiner Bereiche haengen daran (Anliegen, Diagnose). Sein Untermenue ist
 * INNERER Zustand; der Weg dorthin ist darum derselbe Griff wie beim Nutzer.
 */
function hilfe(): React.ReactElement {
  return React.createElement(HelpScreen, {
    onBack: NOOP,
    identity: IDENTITY,
    initialBedienungFile: null,
    onInitialBedienungConsumed: NOOP,
    onOpenProfile: NOOP,
    onOpenQRCode: NOOP,
    onOpenSettings: NOOP,
  } as never);
}

export const CASES: AuditCases = {
  // ── Ansichten ─────────────────────────────────────────────────────────────
  /** Das Hauptmenue der Hilfe — die Liste aller Wege. */
  'hilfe/uebersicht': {
    deck: '2',
    modus: 'ansicht',
    render: hilfe,
  },
  /**
   * Die Bedienungsanleitung — der laengste zusammenhaengende Text der App.
   * Formatierter Text (0.1.28) mit Ueberschriften, Listen und Verweisen, und
   * damit der ergiebigste Kontrast-Fall dieses Bereichs.
   */
  'hilfe/bedienung': {
    deck: '2',
    modus: 'ansicht',
    open: ['button:has-text("Bedienung")'],
    render: hilfe,
  },
  /**
   * Die Notfall-Hilfe. Sie ist unantastbar (R3) — also gehoert gerade sie
   * gemessen, und zwar in beiden Erscheinungsbildern.
   */
  'hilfe/notfall': {
    deck: '2',
    modus: 'ansicht',
    open: ['button:has-text("Notfall")'],
    render: hilfe,
  },
  /**
   * Der Sicherheits-Fragenkatalog — lange Antworten, viele Absaetze.
   */
  'hilfe/sicherheit': {
    deck: '2',
    modus: 'ansicht',
    open: ['button:has-text("Sicherheit")'],
    render: hilfe,
  },
  /**
   * Die Datenschutzerklaerung im Schirm. Sie muss lesbar sein, nicht nur
   * vorhanden — ein Rechtstext in zu blassem Grau ist keine Erklaerung.
   */
  'hilfe/datenschutz': {
    deck: '2',
    modus: 'ansicht',
    open: ['button:has-text("Datenschutz")'],
    render: hilfe,
  },
  /**
   * Die Diagnose-Seite — Zahlen, Zustaende und ein Ablesefeld (0.1.46) mit
   * Text in fester Schrittweite.
   */
  'hilfe/diagnose': {
    deck: '2',
    modus: 'ansicht',
    open: ['button:has-text("Diagnose")'],
    render: hilfe,
  },
};

export const { mountCase, caseTrigger, caseModus, caseIds, unmountCase } = makeCaseApi(CASES);
