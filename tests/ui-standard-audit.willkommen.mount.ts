/**
 * Faelle des UI-Standard-Pruefers — Bereich WILLKOMMEN (Modul-Deckblatt 2).
 *
 * Ein NEUER Bereich seit 1172. Diese Schirme fielen in keinen der bisherigen
 * elf Bereiche und waren darum nirgends gemessen — obwohl sie das ERSTE sind,
 * was ein Mensch von Aregoland sieht. Wer hier an einem zu kleinen Knopf oder
 * an blassem Text haengenbleibt, kommt gar nicht erst in die App.
 *
 * Beide Schirme sind reine Ansichten: sie haengen an keinem Konto, brauchen
 * keinen Bestand und tragen selbst kein Portal. Der Grund-Bestand aus
 * `ui-standard-audit.base.ts` laeuft trotzdem mit (er schadet nicht), die
 * Faelle raeumen nur weg, was ihrem Zustand widerspricht.
 *
 * Ablauf und Regeln: `ui-standard-audit.suite.ts`.
 */
import React from 'react';

import LanguageSetupScreen from '@/app/components/LanguageSetupScreen';
import OnboardingScreen from '@/app/components/OnboardingScreen';
import { PRIVACY_POLICY_VERSION } from '@/app/lib/privacy-consent';

import { makeCaseApi, NOOP, type AuditCases } from './ui-standard-audit.base';

/**
 * Der Willkommens-Weg beginnt HINTER dem Datenschutz-Tor.
 *
 * Ohne abgelegte Zustimmung zeigt der Schirm zuerst das Tor (Text plus
 * Haekchen) und die Tuer-Wahl gar nicht. Beide Zustaende sind eigene
 * Oberflaechen und darum eigene Faelle — der Schluessel wird je Fall gesetzt
 * bzw. geraeumt, statt sich auf den Zustand des vorigen Falls zu verlassen.
 */
const CONSENT_KEY = 'aregoland_privacy_consent';

function mitZustimmung(): void {
  // Die Fassung kommt aus dem Modul, nicht als abgetippte Zahl: `hasPrivacyConsent`
  // vergleicht auf GENAU diese Fassung, und eine neue Datenschutz-Fassung
  // wuerde den Fall sonst stumm zurueck ans Tor werfen — der Fall „Tuer-Wahl"
  // maesse dann dasselbe wie der Fall „Tor" darueber.
  localStorage.setItem(
    CONSENT_KEY,
    JSON.stringify({ version: PRIVACY_POLICY_VERSION, acceptedAt: '2026-01-01T08:00:00.000Z' }),
  );
}

function ohneZustimmung(): void {
  localStorage.removeItem(CONSENT_KEY);
}

export const CASES: AuditCases = {
  // ── Ansichten ─────────────────────────────────────────────────────────────
  /**
   * Das Datenschutz-Tor — der allererste Schirm eines frischen Geraets.
   * Erklaer-Text, das Haekchen und der gesperrte Weiter-Knopf.
   */
  'willkommen/datenschutz-tor': {
    deck: '2',
    modus: 'ansicht',
    render: () => React.createElement(OnboardingScreen, { onComplete: NOOP } as never),
    seed: ohneZustimmung,
  },
  /**
   * Die Tuer-Wahl dahinter: neues Konto, Kind-Konto ueber einen Verwalter,
   * Geraet hinzufuegen, Konto wiederherstellen.
   */
  'willkommen/tuer-wahl': {
    deck: '2',
    modus: 'ansicht',
    render: () => React.createElement(OnboardingScreen, { onComplete: NOOP } as never),
    seed: mitZustimmung,
  },
  /**
   * Der Verwalter-Weg (`mode: 'guardian'`) — der Weg eines KINDES in die App.
   * Innerer Zustand des Schirms, erreicht ueber denselben Knopf wie beim
   * Nutzer.
   */
  'willkommen/verwalter-weg': {
    deck: '2',
    modus: 'ansicht',
    open: ['button:has-text("Kind")'],
    render: () => React.createElement(OnboardingScreen, { onComplete: NOOP } as never),
    seed: mitZustimmung,
  },
  /**
   * Die Sprach-Wahl beim allerersten Start.
   *
   * Sie ist ein Sonderfall in der ganzen App: ihre Beschriftungen kommen NICHT
   * aus i18n, sondern aus fest eingebauten Start-Zeichenketten (`bootStrings`)
   * — zu diesem Zeitpunkt ist noch keine Sprache geladen. Gerade darum gehoert
   * sie gemessen: was hier schiefsteht, faellt keinem Sprach-Durchgang auf.
   */
  'willkommen/sprach-wahl': {
    deck: '2',
    modus: 'ansicht',
    render: () => React.createElement(LanguageSetupScreen, { onDone: NOOP } as never),
  },
};

export const { mountCase, caseTrigger, caseModus, caseIds, unmountCase } = makeCaseApi(CASES);
