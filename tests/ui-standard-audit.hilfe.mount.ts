/**
 * Faelle des UI-Standard-Pruefers — Bereich HILFE (Modul-Deckblatt 2).
 *
 * Ein NEUER Bereich seit 1172. Der Hilfe-Schirm fiel in keinen der bisherigen
 * elf Bereiche und war nirgends gemessen — obwohl er der Ort ist, an den ein
 * Mensch geht, wenn er nicht weiterkommt. Wer dort selbst nicht weiterkommt,
 * hat keinen naechsten Ort mehr.
 *
 * WAS DIE HILFE AN PORTALEN HAT (1258): das Konto-Menue am Avatar, sonst
 * nichts. Sechs Unterseiten — Bedienung, Sicherheits-Fragen, Notfall,
 * Diagnose, Datenschutz, Nutzungsbedingungen — sind reine Lese- und
 * Listen-Schirme, die siebte ist das Support-Fenster (2729, ein Formular); keine oeffnet einen Dialog, ein Blatt oder ein Punkt-Menue,
 * und eine handgebaute Ueberlagerung (`fixed inset-0` ohne Dialog-Rolle, die
 * tueckischste Blindstelle aus 0.1.8) steht in keiner von ihnen.
 *
 * EINE Ebene waere denkbar und ist es heute doch nicht: die Nachfrage vor einer
 * gemeldeten Web-Adresse (`ContentLink`). Sie braucht eine Adresse IM Text —
 * die Bedienungs-Texte tragen keine einzige (weder als `[text](ziel)` noch als
 * blanke Adresse), also entsteht die Flaeche hier gar nicht erst. Kommt je eine
 * Adresse in einen Bedienungs-Text, gehoert der Fall nachgezogen.
 *
 * Ablauf und Regeln: `ui-standard-audit.suite.ts`.
 */
import React from 'react';

import HelpScreen from '@/app/components/HelpScreen';

import { makeCaseApi, NOOP, type AuditCases } from './ui-standard-audit.base';

/**
 * Der Hilfe-Schirm mit allem, was er verlangt.
 *
 * Sein Untermenue ist INNERER Zustand; der Weg dorthin ist darum derselbe Griff
 * wie beim Nutzer.
 */
function hilfe(): React.ReactElement {
  return React.createElement(HelpScreen, {
    onBack: NOOP,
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
   * Die Nutzungsbedingungen (1718) — der zweite Rechtstext, gleiche Machart,
   * dazu fette Stellen und Zwischen-Ueberschriften im Fliesstext.
   */
  'hilfe/nutzungsbedingungen': {
    deck: '2',
    modus: 'ansicht',
    open: ['button:has-text("Nutzungsbedingungen")'],
    render: hilfe,
  },
  /**
   * Das Support-Fenster (2729) — sieht aus wie ein Chat, ist ein Formular:
   * Hinweis, mehrzeiliges Feld, Senden-Knopf und die Absage darunter. Der
   * Menue-Eintrag heisst nur „Support"; `text-is` statt `has-text`, damit kein
   * anderer Knopf mit dem Wort darin gemeint ist.
   */
  'hilfe/support': {
    deck: '2',
    modus: 'ansicht',
    open: ['button:has(span:text-is("Support"))'],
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

  // ── Portal-Ebenen ─────────────────────────────────────────────────────────
  /**
   * Das Konto-Menue am Avatar — Profil, QR-Code, Einstellungen, Hilfe.
   *
   * Der Kopf haengt es ueber den gemeinsamen Menue-Baustein (0.1.33) an den
   * Dokument-Rumpf; gemessen wird die aufgeklappte Ebene, nicht der Kopf.
   * Ausloeser ist der Avatar selbst — er IST der Knopf (0.1.1).
   */
  'hilfe/kopf-menue': {
    deck: '2',
    open: ['[aria-label="Menü"]'],
    render: hilfe,
  },
};

export const { mountCase, caseTrigger, caseModus, caseIds, unmountCase } = makeCaseApi(CASES);
