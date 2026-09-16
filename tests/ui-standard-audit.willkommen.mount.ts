/**
 * Faelle des UI-Standard-Pruefers — Bereich WILLKOMMEN (Modul-Deckblatt 2).
 *
 * Ein NEUER Bereich seit 1172. Diese Schirme fielen in keinen der bisherigen
 * elf Bereiche und waren darum nirgends gemessen — obwohl sie das ERSTE sind,
 * was ein Mensch von Aregoland sieht. Wer hier an einem zu kleinen Knopf oder
 * an blassem Text haengenbleibt, kommt gar nicht erst in die App.
 *
 * Die Schirme haengen an keinem Konto und brauchen keinen Bestand. Der
 * Grund-Bestand aus `ui-standard-audit.base.ts` laeuft trotzdem mit (er schadet
 * nicht), die Faelle raeumen nur weg, was ihrem Zustand widerspricht.
 *
 * WAS DER WILLKOMMENS-WEG AN PORTALEN HAT (1258 — bis dahin stand hier, es gebe
 * keins, und das war falsch): GENAU EINES, die Datenschutzerklaerung hinter dem
 * Tor. Und sie ist ausgerechnet der Bau, vor dem 0.1.8 warnt — eine von Hand
 * aus `fixed inset-0` gelegte Vollbild-Ueberlagerung, nicht der Dialog-Baustein.
 * Gefunden wird sie hier trotzdem, weil sie `role="dialog"` und `aria-modal`
 * selbst mitbringt; genau daran sucht der Pruefer seine Ebenen. Faellt diese
 * eine Zeile im Umbau weg, faellt die Flaeche lautlos aus JEDER Messung — der
 * Fall unten wuerde dann leer durchfallen und es melden.
 *
 * Sonst macht hier nichts auf: die Tuer-Wahl, der Verwalter-Weg, das
 * Geraete-Koppeln und die Konto-Rueckholung sind allesamt innere Zustaende
 * DESSELBEN Schirms (`mode`), und die Sprach-Wahl ist ein eigener Schirm ohne
 * Ueberlagerung. Nachgesehen, nicht vermutet.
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
   * Die Weg-Wahl dahinter. Seit 1348a sind es ZWEI Karten: ein neues Konto
   * anlegen oder ein vorhandenes auf dieses Geraet dazunehmen.
   */
  'willkommen/tuer-wahl': {
    deck: '2',
    modus: 'ansicht',
    render: () => React.createElement(OnboardingScreen, { onComplete: NOOP } as never),
    seed: mitZustimmung,
  },
  /**
   * Weg 2 (`mode: 'device'`) — dieses Geraet kommt zu einem vorhandenen Konto
   * dazu. Innerer Zustand des Schirms, erreicht ueber die zweite Karte.
   *
   * Trat bis 1348a als `willkommen/verwalter-weg` an: dort fuehrte dieselbe
   * Stelle in den Kind-Verwalter-Scanner, den Aras vom Einstieg genommen hat
   * („DAS mit Kind Einfuegen brauchen wir dort nicht"). Gemessen wird weiter der
   * innere Zustand hinter der Wahl — nur ist es jetzt der QR-Schirm mit dem
   * Wartehinweis und dem stillen Ausweg zur Konto-Rueckholung.
   */
  'willkommen/geraet-dazu': {
    deck: '2',
    modus: 'ansicht',
    open: ['button:has-text("Vorhandenes Konto")'],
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

  // ── Portal-Ebenen ─────────────────────────────────────────────────────────
  /**
   * Die Datenschutzerklaerung als Vollbild-Ueberlagerung ueber dem Tor.
   *
   * Der einzige Weg dorthin liegt IM Tor („Datenschutzerklaerung lesen") und
   * verschwindet mit der Zustimmung — der Fall raeumt sie darum weg, sonst
   * stuende schon die Tuer-Wahl da und der Knopf waere nirgends.
   *
   * Gemessen wird der laengste Rechtstext, den die App vor der ersten
   * Entscheidung zeigt: viele Absaetze, Ueberschriften und Aufzaehlungen auf
   * 390 px. Wer ihn hier nicht lesen kann, hat noch kein Konto, an dem er etwas
   * umstellen koennte — der Text muss also im Auslieferungs-Zustand tragen.
   */
  'willkommen/datenschutz-erklaerung': {
    deck: '2',
    open: ['button:has-text("Datenschutzerklärung lesen")'],
    render: () => React.createElement(OnboardingScreen, { onComplete: NOOP } as never),
    seed: ohneZustimmung,
  },
  /**
   * Die Nutzungsbedingungen ueber demselben Tor (1718n) — dieselbe
   * Ueberlagerung, zweiter Rechtstext, mit fetten Stellen und
   * Zwischen-Ueberschriften. Weg und Aufraeumen wie beim Fall darueber.
   */
  'willkommen/nutzungsbedingungen': {
    deck: '2',
    open: ['button:has-text("Nutzungsbedingungen lesen")'],
    render: () => React.createElement(OnboardingScreen, { onComplete: NOOP } as never),
    seed: ohneZustimmung,
  },
};

export const { mountCase, caseTrigger, caseModus, caseIds, unmountCase } = makeCaseApi(CASES);
