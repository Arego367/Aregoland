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
 * DIE BESONDERHEIT DIESES BEREICHS (1258): Die Waende SIND Dialoge. Jede von
 * ihnen traegt `role="dialog"` bzw. `role="alertdialog"` samt `aria-modal` —
 * sie legen sich ueber die laufende App, statt sie abzuloesen, und ohne diese
 * Rolle liefe die Sprachausgabe hinter der Sperre weiter (S16). Fuer den
 * Pruefer heisst das: was 1172 als ANSICHT eintrug, ist zugleich eine
 * Portal-Ebene, und beide Modi messen dieselben Knoten — die Ansicht misst den
 * Einhaeng-Punkt, das Portal die Wand darin, und dazwischen liegt nichts.
 *
 * Portal-Faelle sind hier darum keine zweite Messung derselben Flaechen,
 * sondern die Flaechen, die es zusaetzlich gibt:
 *
 *   - Die WIEDERHERSTELLUNG im Sperrbildschirm („Ich komme nicht mehr rein") —
 *     eigenes Feld, eigene Fehlerzeile, eigene Knopf-Reihe. Bis 1258 von keinem
 *     Fall beruehrt.
 *   - Die KONTO-SPERREN (`AccountLockedModal`) — vier Waende auf einem Bau, die
 *     `App.tsx` ueber der ganzen App zeigt. Ebenfalls nirgends gemessen.
 *
 * EINE WAND BLEIBT UNGEMESSEN, und zwar benannt statt stillschweigend: die
 * Aktualisierungs-Wand der ANDROID-Huelle (`NativeUpdateRequiredScreen`). Sie
 * steht nur, wenn `getShellInfo()` eine Huellen-Version meldet — und das tut es
 * ausschliesslich im Tauri-Android-Webview, wo das native Plugin antwortet. Im
 * Browser des Pruefers gibt es diesen Wert nicht, und er laesst sich auch nicht
 * vorlegen: er liegt modul-privat hinter `initNativeBridge()`, das ohne echtes
 * Tauri gar nicht erst laeuft. Ein Fall dafuer braucht entweder einen Lauf IN
 * der Huelle oder eine Naht im Produktiv-Code — beides ist mehr als eine
 * Mess-Datei, und beides taete man nicht fuer die Messung allein.
 *
 * Was bewusst NICHT als eigener Fall dasteht: die Notfall-Hilfe aus dem
 * SPERRBILDSCHIRM. Sie ist derselbe `LockEmergencyPanel` wie im Tor, und den
 * misst `sperre/tor-notfall` bereits — die Wand darunter geht in keinen der vier
 * Messwerte ein. Ebenso die beiden Konto-Sperren `stale-contact` und
 * `device-removed`: gegenueber `self` tauschen sie NUR Titel, Text und Hinweis,
 * kein Bedienelement und keine Flaeche. `device-suspended` steht unten trotzdem
 * eigens, weil sie als einzige auch Feld-Beschriftung, Knopf-Aufschrift und
 * Wahrheits-Zeile wechselt.
 *
 * Ablauf und Regeln: `ui-standard-audit.suite.ts`.
 */
import React from 'react';

import AccountLockedModal from '@/app/components/AccountLockedModal';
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

  // ── Portal-Ebenen ─────────────────────────────────────────────────────────
  /**
   * Die Wiederherstellung im Sperrbildschirm — der Weg fuer den, der seine PIN
   * vergessen hat.
   *
   * GEFUELLT gemessen, nicht leer: erst tippen, dann absenden. Der Wert ist mit
   * Absicht falsch, denn es geht um die Fehlerzeile — sie traegt die
   * Gefahr-Rolle und ist damit der engste Kontrast-Wert dieses Bereichs. Ein
   * leeres Feld haette sie gar nicht, und der Absende-Knopf stuende gesperrt
   * daneben (er prueft `recoveryInput.trim()`), also waere auch der nur im
   * halben Zustand gemessen.
   *
   * Auf einem Geraet mit Konto-Anker (den legt der Grund-Bestand) endet ein
   * falscher Wert in „stimmt nicht" — der Zweig, den ein Mensch hier wirklich
   * trifft. Ohne Anker waere es die Sackgassen-Auskunft, ein anderer Text.
   */
  'sperre/wiederherstellung': {
    deck: '2',
    open: [
      'button:has-text("Ich komme nicht mehr rein")',
      { fill: '#app-lock-recovery-input', text: 'falscher-wert' },
      'button:has-text("App-Sperre entfernen")',
    ],
    render: () => React.createElement(LockScreen, { onUnlock: NOOP } as never),
    seed: seedPin,
  },
  /**
   * Die Konto-Sperre, wie sie der Notknopf „Geraet jetzt sperren" hinstellt.
   *
   * Sie liegt UEBER der laufenden App (`App.tsx` zeigt sie, ohne den Schirm
   * darunter abzuraeumen) und ist damit der Regelfall dieses Bereichs: Karte
   * mit Titel, drei Textstufen, Eingabefeld und eine Knopf-Reihe aus zwei
   * halbbreiten Knoepfen — die engste Stelle fuer das 44er-Antippziel.
   *
   * `onUnlock` bleibt leer: der Fall sperrt nichts auf, er stellt die Wand hin.
   */
  'sperre/konto-gesperrt': {
    deck: '2',
    render: () => React.createElement(AccountLockedModal, { onUnlock: NOOP } as never),
  },
  /**
   * Dieselbe Wand als FERN-STILLLEGUNG. Der einzige der vier Faelle, der mehr
   * tauscht als Text: Feld-Beschriftung, Knopf-Aufschrift („Wieder in Betrieb
   * nehmen" statt „Konto entsperren") und die Wahrheits-Zeile darueber haengen
   * alle am EUDI-Nachweis statt am Entsperr-Geheimnis. Die laengere Aufschrift
   * ist zugleich die Probe, ob die halbbreite Knopf-Reihe sie noch traegt.
   */
  'sperre/geraet-stillgelegt': {
    deck: '2',
    render: () =>
      React.createElement(AccountLockedModal, { variant: 'device-suspended', onUnlock: NOOP } as never),
  },
};

export const { mountCase, caseTrigger, caseModus, caseIds, unmountCase } = makeCaseApi(CASES);
