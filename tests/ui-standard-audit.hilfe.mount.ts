/**
 * Faelle des UI-Standard-Pruefers — Bereich HILFE (Modul-Deckblatt 2).
 *
 * Ein NEUER Bereich seit 1172. Der Hilfe-Schirm fiel in keinen der bisherigen
 * elf Bereiche und war nirgends gemessen — obwohl er der Ort ist, an den ein
 * Mensch geht, wenn er nicht weiterkommt. Wer dort selbst nicht weiterkommt,
 * hat keinen naechsten Ort mehr.
 *
 * WAS DIE HILFE AN PORTALEN HAT (1258): das Konto-Menue am Avatar, sonst
 * nichts. Alle acht Unterseiten — Anliegen, Meine Anliegen, Bedienung,
 * Sicherheits-Fragen, Notfall, Diagnose, Datenschutz, Nutzungsbedingungen — sind reine Lese- und
 * Listen-Schirme; keine oeffnet einen Dialog, ein Blatt oder ein Punkt-Menue,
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
  /**
   * Dasselbe Menue mit dem roten Punkt an „Hilfe" — die Spur zu einer
   * ungelesenen Support-Antwort (Ticket #34).
   *
   * Eigener Fall, weil der Punkt eine eigene Flaeche mitbringt und genau hier
   * hingehoert: er ist der einzige Zusatz, den dieses Modul dem app-weiten
   * Menue gibt. Er sitzt auf dem Menue-Grund statt auf einer Kachel, traegt
   * seine Bedeutung nicht nur ueber die Farbe (er meldet sich als Bild MIT
   * Namen) — und beides faellt nur auf, wenn er wirklich dasteht.
   *
   * Der Bestand muss die UNGELESEN-Rechnung treffen, nicht bloss ein Anliegen
   * hinlegen: gezaehlt wird, ob die hoechste Nachrichten-Kennung des Teams
   * ueber dem zuletzt gelesenen Stand liegt (`hasUnreadReply`). Ein Anliegen
   * ohne Team-Antwort — oder mit `lastTeamId` auf gleicher Hoehe — laesst den
   * Punkt aus, und der Fall maesse stumm dasselbe wie der darueber.
   */
  'hilfe/kopf-menue-antwort': {
    deck: '2',
    open: ['[aria-label="Menü"]'],
    render: hilfe,
    seed: () => {
      localStorage.setItem(
        'aregoland_support_tickets',
        JSON.stringify([
          {
            issueNumber: 4242,
            token: 'ui-standard-audit',
            state: 'open',
            messages: [
              { id: '1', from: 'me', text: 'Mein Kalender zeigt den Feiertag doppelt.', ts: '2026-03-01T10:00:00.000Z' },
              { id: '7', from: 'team', text: 'Danke fuer die Meldung — wir schauen uns das an.', ts: '2026-03-01T11:00:00.000Z' },
            ],
            lastTeamId: 0,
            updatedAt: '2026-03-01T11:00:00.000Z',
          },
        ]),
      );
    },
  },
};

export const { mountCase, caseTrigger, caseModus, caseIds, unmountCase } = makeCaseApi(CASES);
