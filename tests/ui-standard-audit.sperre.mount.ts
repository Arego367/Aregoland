/**
 * Faelle des UI-Standard-Pruefers — Bereich SPERRE (Modul-Deckblatt 2).
 *
 * Ein NEUER Bereich seit 1172. Die Waende: Sperrbildschirm, Selbstheilungs-Tor
 * und die Aktualisierungs-Wand. Sie fielen in keinen der bisherigen elf
 * Bereiche und waren nirgends gemessen — dabei ist ein Mensch hier
 * NOTWENDIGERWEISE ausgesperrt. Ein Knopf, den er nicht trifft, oder ein Text,
 * den er nicht lesen kann, heisst hier nicht „unbequem", sondern „kommt nicht
 * mehr in seine App".
 *
 * Ablauf und Regeln: `ui-standard-audit.suite.ts`.
 */
import React from 'react';

import LockScreen from '@/app/components/LockScreen';
import SecurityGateScreen from '@/app/components/SecurityGateScreen';
import UpdateRequiredScreen from '@/app/components/UpdateRequiredScreen';

import { makeCaseApi, NOOP, type AuditCases } from './ui-standard-audit.base';

/**
 * Eine gesetzte PIN — sonst zeigt der Sperrbildschirm gar kein Ziffernfeld.
 *
 * Die Sperre haelt keinen Klartext, sondern einen PBKDF2-Abdruck; welcher Wert
 * dahintersteht, ist der Messung egal (es wird nichts entsperrt). Wichtig ist
 * allein, dass `isPinEnabled()` wahr wird — daran haengt das ganze Ziffernfeld.
 */
function seedPin(): void {
  localStorage.setItem(
    'aregoland_app_lock',
    JSON.stringify({
      pin: { salt: 'YXVkaXQtc2FsdA==', hash: 'YXVkaXQtaGFzaA==', iterations: 210_000 },
      biometric: false,
    }),
  );
}

/**
 * Die Aktualisierungs-Wand aufstellen, ohne einen Server zu haben.
 *
 * Sie steht nur bei `state === "hard"`, und dahin fuehren drei Bedingungen, die
 * ALLE erfuellt sein muessen (`version-sync.ts`):
 *   1. `/version` antwortet mit einem ANDEREN Bau-Commit als dem eingebauten,
 *   2. der Abstand dauert schon laenger als die Nachfrist,
 *   3. und die Nachfrist ist bekannt.
 *
 * Alle drei sind von hier aus erreichbar: das Netz kommt als Fenster-`fetch`
 * (nur `/version`, alles andere geht unveraendert durch), die Nachfrist steht
 * als Uebersteuerung im Speicher (Untergrenze 60 s), und der Anfang des
 * Abstands wird mit einer alten Uhrzeit vorgelegt.
 *
 * Der Zeitpunkt reicht: Die Abfrage laeuft NICHT beim Laden des Moduls, sondern
 * erst beim ersten Abonnenten — also wenn der Schirm eingehaengt wird. Der
 * Bestand hier ist da laengst gelegt.
 */
const HARD_AFTER_MS = 60_000;
const SERVER_COMMIT = 'a11a11a11a11a11a11a11a11a11a11a11a11a11a';

function seedAktualisierung(): void {
  const lokal = typeof __BUILD_COMMIT__ === 'string' ? __BUILD_COMMIT__ : 'unknown';
  localStorage.setItem('version-hard-after-ms', String(HARD_AFTER_MS));
  // Der Abstand besteht „seit einer Stunde" — damit ist die Nachfrist von oben
  // sicher abgelaufen und die Wand steht, statt nur einen Hinweis zu zeigen.
  localStorage.setItem(
    `version-drift-since:${lokal}:${SERVER_COMMIT}`,
    String(Date.now() - 60 * 60_000),
  );

  const echt = window.fetch.bind(window);
  window.fetch = ((eingabe: RequestInfo | URL, init?: RequestInit) => {
    const adresse = typeof eingabe === 'string' ? eingabe : eingabe instanceof URL ? eingabe.href : eingabe.url;
    if (adresse.includes('/version')) {
      return Promise.resolve(
        new Response(
          JSON.stringify({ buildCommit: SERVER_COMMIT, channel: 'stable', buildTime: '2026-08-19T10:00:00.000Z' }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
    }
    return echt(eingabe as RequestInfo, init);
  }) as typeof window.fetch;
}

export const CASES: AuditCases = {
  // ── Ansichten ─────────────────────────────────────────────────────────────
  /**
   * Der Sperrbildschirm mit Ziffernfeld — zwoelf Tasten, die man im Dunkeln
   * und mit einer Hand trifft. Die dichteste Tasten-Flaeche der App.
   */
  'sperre/ziffernfeld': {
    deck: '2',
    modus: 'ansicht',
    render: () => React.createElement(LockScreen, { onUnlock: NOOP } as never),
    seed: seedPin,
  },
  /**
   * Derselbe Schirm OHNE gesetzte PIN — dann steht dort kein Ziffernfeld,
   * sondern der Weg ueber die Biometrie bzw. der Hinweis. Eigene Oberflaeche,
   * eigener Fall.
   */
  'sperre/ohne-pin': {
    deck: '2',
    modus: 'ansicht',
    render: () => React.createElement(LockScreen, { onUnlock: NOOP } as never),
    seed: () => {
      localStorage.removeItem('aregoland_app_lock');
    },
  },
  /**
   * Das Selbstheilungs-Tor „kein Netz". Es traegt die Notfall-Hilfe (0.1.51) —
   * und die ist unantastbar (R3), also gehoert gerade sie gemessen.
   */
  'sperre/tor-offline': {
    deck: '2',
    modus: 'ansicht',
    render: () => React.createElement(SecurityGateScreen, { reason: 'offline' } as never),
  },
  /**
   * Dasselbe Tor mit dem zweiten Grund („zu lange ohne Verbindung"). Anderer
   * Text, anderes Symbol — und ein laengerer Absatz, der bei enger Breite
   * anders umbricht.
   */
  'sperre/tor-alt': {
    deck: '2',
    modus: 'ansicht',
    render: () => React.createElement(SecurityGateScreen, { reason: 'stale-contact' } as never),
  },
  /**
   * Die aufgeklappte Notfall-Hilfe im Tor — der Weg zu Hilfe-Nummern, wenn
   * sonst nichts mehr geht (R3). Zugeklappt misst ihn kein Fall.
   */
  'sperre/tor-notfall': {
    deck: '2',
    modus: 'ansicht',
    open: ['button:has-text("Notfall")'],
    render: () => React.createElement(SecurityGateScreen, { reason: 'offline' } as never),
  },
  /**
   * Die Aktualisierungs-Wand (Web). Der einzige Schirm dieses Bereichs, der
   * einen Server braucht — er bekommt ihn hier vorgetaeuscht (siehe
   * `seedAktualisierung`).
   */
  'sperre/aktualisierung': {
    deck: '2',
    modus: 'ansicht',
    render: () => React.createElement(UpdateRequiredScreen, {} as never),
    seed: seedAktualisierung,
  },
};

export const { mountCase, caseTrigger, caseModus, caseIds, unmountCase } = makeCaseApi(CASES);
