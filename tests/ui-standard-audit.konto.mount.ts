/**
 * Faelle des UI-Standard-Pruefers — Bereich MEIN KONTO (Modul-Deckblatt 914).
 *
 * Zwei Sorten in EINER Datei (Doku 0.1.8):
 *   - `modus: 'ansicht'` — der Schirm bzw. die Liste selbst, ueber den
 *     Einhaeng-Punkt gemessen.
 *   - `modus: 'portal'` (Standard) — die ECHTEN Dialoge, Blaetter und Menues,
 *     ueber `open` aufgeklappt.
 *
 * Beides je mit einem vorbereiteten Zustand, der die Oberflaeche fuellt (leere
 * Listen messen nichts). Der Grund-Bestand kommt aus `ui-standard-audit.base.ts`
 * — hier steht nur, was DIESEN Bereich betrifft. Ablauf und Regeln:
 * `ui-standard-audit.suite.ts`.
 */
import React from 'react';
import i18n from '@/i18n/i18n';

import { ThemeSettingsSections } from '@/app/components/settings/ThemeTab';
import { AppLockSettingsSections } from '@/app/components/settings/AppLockTab';
import ProfilesTab from '@/app/components/settings/ProfilesTab';
import { StartScreenSettingsSections } from '@/app/components/settings/StartScreenSettingsTab';
import DeviceConfirmBanner from '@/app/components/settings/DeviceConfirmBanner';
import FamilyTab from '@/app/components/settings/FamilyTab';
import ProfileScreen from '@/app/components/ProfileScreen';
import QRCodeScreen from '@/app/components/QRCodeScreen';
import SettingsScreen from '@/app/components/SettingsScreen';

import { makeCaseApi, NAV, NOOP, type AuditCases } from './ui-standard-audit.base';

/**
 * Der Einstellungs-Schirm mit allen Rueckrufen, die er verlangt.
 *
 * Die Untermenues sind INNERER Zustand des Schirms (`activeSubmenu`) — es gibt
 * keine Eigenschaft, die eines davon aufschlaegt. Ein Ansichts-Fall kommt darum
 * ueber `open` dorthin: derselbe Weg, den der Nutzer geht.
 */
function einstellungen(): React.ReactElement {
  return React.createElement(SettingsScreen, {
    ...NAV,
    onResetAccount: NOOP,
    onExitFskDeepLink: NOOP,
    onOpenDevices: NOOP,
    notificationDeepLink: null,
    onNotificationDeepLinkConsumed: NOOP,
  } as never);
}

export const CASES: AuditCases = {
  // ── Ansichten ─────────────────────────────────────────────────────────────
  /**
   * Das Hauptmenue: Profil-Chip, vier Gruppen Listen-Zeilen, die Modul-Kacheln.
   * Bis 1172 stand davon nichts in einer Messung — der Bereich kannte nur seine
   * acht Portal-Faelle.
   */
  'konto/uebersicht': {
    deck: '914',
    modus: 'ansicht',
    render: einstellungen,
  },
  /**
   * Dieselbe Liste mit offener Suche: das Suchfeld im Kopf-Bereich und die
   * gefilterte Liste darunter. Eigener Fall, weil beides nur in diesem Zustand
   * dasteht — das Feld gibt es sonst nicht, und die Liste sieht anders aus.
   */
  'konto/suche': {
    deck: '914',
    modus: 'ansicht',
    // Die Kopf-Aktion sitzt IM Konto-Menue (0.1.1) — der Kopf traegt selbst
    // keine seiten-eigenen Knoepfe. Der Weg ist darum Menue, dann Eintrag.
    open: [
      '[aria-label="Menü"]',
      '[role="menuitem"]:has-text("Einstellungen durchsuchen")',
      { fill: 'input[type="search"]', text: 'e' },
    ],
    render: einstellungen,
  },
  /**
   * Die Untermenues, je einzeln. Jedes ist ein eigener Schirm mit eigenem Kopf
   * und eigener Karten-Liste — zusammen der groesste Teil der Oberflaeche des
   * Moduls.
   */
  'konto/app-einstellungen': {
    deck: '914',
    modus: 'ansicht',
    // Ueber den sichtbaren Text, nicht ueber `aria-label`: eine Listen-Zeile
    // traegt nur dann eines, wenn der Aufrufer es ausdruecklich setzt (heute
    // allein „Sicherheit"). Sonst IST die Aufschrift der Name.
    open: ['button:has-text("App Einstellungen")'],
    render: einstellungen,
  },
  'konto/erscheinungsbild': {
    deck: '914',
    modus: 'ansicht',
    open: ['button:has-text("Erscheinungsbild")'],
    render: einstellungen,
  },
  'konto/benachrichtigungen': {
    deck: '914',
    modus: 'ansicht',
    open: ['button:has-text("Benachrichtigungen")'],
    render: einstellungen,
  },
  'konto/sicherheit': {
    deck: '914',
    modus: 'ansicht',
    open: ['[aria-label="Sicherheit"]'],
    render: einstellungen,
  },
  'konto/fsk': {
    deck: '914',
    modus: 'ansicht',
    // 1714hl: hiess bis dahin "FSK Verifizierung". Der Oeffner haengt am
    // sichtbaren Text (wie seine Nachbarn hier) — trifft er nicht, wird der Fall
    // NICHT rot: die Suite gibt einen unerreichbaren Ausloeser bewusst auf und
    // misst weiter, dann aber die Einstellungs-LISTE statt des FSK-Schirms. Wer
    // den Namen aendert, aendert diese Zeile mit.
    open: ['button:has-text("FSK-Stufe")'],
    render: einstellungen,
  },
  /**
   * Die Modul-Einstellungen liegen alle hinter demselben Untermenue und
   * unterscheiden sich nur im Inhalt. Menschen steht hier fuer die Form.
   */
  'konto/modul-einstellungen': {
    deck: '914',
    modus: 'ansicht',
    open: ['button:has-text("Menschen")'],
    render: einstellungen,
  },
  /**
   * Die Profil-Liste als ganzer Schirm — im Portal-Fall `konto/profil-anlegen`
   * wird nur ihr Dialog gemessen, die Liste dahinter nie.
   */
  'konto/profile': {
    deck: '914',
    modus: 'ansicht',
    render: () =>
      React.createElement(ProfilesTab, {
        onBack: NOOP,
        onNavigateFsk: NOOP,
        onOpenProfile: NOOP,
        onOpenQRCode: NOOP,
        onOpenSettings: NOOP,
        onOpenHelp: NOOP,
        onOpenSearch: NOOP,
      } as never),
  },
  /**
   * Der Familien-Schirm mit den verknuepften Kindern — der Grund-Bestand bringt
   * zwei mit.
   */
  'konto/familie': {
    deck: '914',
    modus: 'ansicht',
    render: () =>
      React.createElement(FamilyTab, {
        // `t` ist PFLICHT: der Schirm ruft es beim Aufbau und bricht ohne ab —
        // er rendert dann gar nichts, und der Fall faellt als „ging nicht auf"
        // heraus statt als Fehler in seinem Inhalt.
        t: i18n.t.bind(i18n),
        onBack: NOOP,
        onOpenProfile: NOOP,
        onOpenQRCode: NOOP,
        onOpenSettings: NOOP,
        onOpenHelp: NOOP,
        onOpenSearch: NOOP,
      } as never),
  },

  /**
   * Der eigene Profil-Schirm als ANSICHT. Der Portal-Fall daneben
   * (`konto/profil-plattform`) misst nur ein Blatt darueber; der Schirm mit
   * seinen Feldern, dem Ablesefeld der AL-ID und den vielen Icon-Knoepfen war
   * nie vermessen — dabei sitzen dort allein sieben davon (1172a).
   */
  'konto/profil-schirm': {
    deck: '914',
    modus: 'ansicht',
    render: () => React.createElement(ProfileScreen, NAV as never),
  },
  /**
   * Der QR-Schirm in seiner Anzeige-Form — der eine zentrale QR-Platz der App
   * (Mein Konto -> QR-Code). Bis zum Abschluss-Blick (1172m) in keinem Fall,
   * obwohl er acht Icon-Knoepfe traegt.
   */
  'konto/qr-anzeigen': {
    deck: '914',
    modus: 'ansicht',
    render: () =>
      React.createElement(QRCodeScreen, {
        onBack: NOOP,
        initialMode: 'display',
        onOpenProfile: NOOP,
        onOpenSettings: NOOP,
        onOpenHelp: NOOP,
        onJoinSpace: NOOP,
      } as never),
  },
  /**
   * Derselbe Schirm in der SCAN-Form. Eigene Oberflaeche (Kamera-Flaeche statt
   * Code-Kachel) und eigene Knoepfe — der Anzeige-Fall misst davon nichts.
   */
  'konto/qr-scannen': {
    deck: '914',
    modus: 'ansicht',
    render: () =>
      React.createElement(QRCodeScreen, {
        onBack: NOOP,
        initialMode: 'scan',
        onOpenProfile: NOOP,
        onOpenSettings: NOOP,
        onOpenHelp: NOOP,
        onJoinSpace: NOOP,
      } as never),
  },

  // ── Portal-Ebenen ─────────────────────────────────────────────────────────
  'konto/erscheinungsbild-speichern': {
    deck: '914',
    open: ['button:has-text("Jetzige Einstellung speichern")'],
    render: () =>
      React.createElement(
        'div',
        { style: { padding: 16 } },
        React.createElement(ThemeSettingsSections, { openSection: 'profiles', onToggle: NOOP } as never),
      ),
  },
  'konto/pin-einrichten': {
    deck: '914',
    // Der PIN-Dialog haengt am Schalter „PIN" in der aufgeklappten Karte.
    open: ['button[role="switch"]'],
    render: () =>
      React.createElement(
        'div',
        { style: { padding: 16 } },
        React.createElement(AppLockSettingsSections, { openSection: 'appLockPin', onToggle: NOOP } as never),
      ),
  },
  'konto/profil-anlegen': {
    deck: '914',
    open: ['button:has-text("Erstellen")'],
    render: () =>
      React.createElement(ProfilesTab, {
        onBack: NOOP,
        onNavigateFsk: NOOP,
        onOpenProfile: NOOP,
        onOpenQRCode: NOOP,
        onOpenSettings: NOOP,
        onOpenHelp: NOOP,
        onOpenSearch: NOOP,
      } as never),
  },
  'konto/kachel-anpassen': {
    deck: '914',
    // Erst die Kachel-Karte aufklappen, dann eine Kachel zum Anpassen.
    open: ['button:has-text("Kacheln")', '[aria-label*="anpassen"]'],
    render: () =>
      React.createElement(
        'div',
        { style: { padding: 16 } },
        React.createElement(StartScreenSettingsSections, { openSection: 'startTiles', onToggle: NOOP } as never),
      ),
  },
  'konto/startseite-wetterstunden': {
    deck: '914',
    // Die Vorschau-Stunden im Wetter-Kopf. Das aufgeklappte Auswahl-Feld (0.1.32)
    // haengt per Portal am Dokument-Rumpf — ohne diesen Fall wird es NIE gemessen;
    // die Karte darueber steht mit zugeklapptem Feld da. Genau hier sass bis zur
    // Umstellung eine umbrechende Eigenbau-Reihe, deren gewaehlte Stunde in der
    // vollen Akzent-Flaeche stand (Lautstaerke der Haupt-Aktion, 0.1.7).
    open: ['#start-weather-header-hours'],
    render: () =>
      React.createElement(
        'div',
        { style: { padding: 16 } },
        React.createElement(StartScreenSettingsSections, { openSection: 'startWeather', onToggle: NOOP } as never),
      ),
  },
  'konto/geraet-bestaetigen': {
    deck: '914',
    // Der Balken zeigt sich nur auf einem noch unbestaetigten Geraet — UND der
    // Dialog kommt nur, wenn KEIN Nachweis mitgereist ist: liegt einer lokal
    // vor, siegelt der Knopf mit einem Tipp durch, ganz ohne Dialog.
    seed: () => {
      localStorage.setItem('aregoland_device_trusted', 'false');
      localStorage.removeItem('aregoland_eudi_hash');
    },
    open: ['button:has-text("Gerät bestätigen")'],
    render: () => React.createElement(DeviceConfirmBanner, {} as never),
  },
  'konto/kind-ruhezeiten': {
    deck: '914',
    // Kind aufschlagen → Reiter „Einstellungen" → Karte „Verwalter-
    // Einstellungen" → der Dialog dahinter.
    open: [
      'button:has-text("Mia Wilkat")',
      'button:has-text("Einstellungen")',
      'button:has-text("Verwalter-Einstellungen")',
      // Genau ueber die Beschriftung, nicht ueber `has-text`: letzteres trifft
      // auch den Karten-Knopf, der den Text nur enthaelt.
      '[aria-label="Ruhezeiten für Mia Wilkat ändern"]',
    ],
    render: () => React.createElement(FamilyTab, { ...NAV, t: i18n.t.bind(i18n), onFskUpdated: NOOP } as never),
  },
  'konto/profil-plattform': {
    deck: '914',
    open: ['button:has-text("Social-Link hinzufügen")'],
    render: () => React.createElement(ProfileScreen, NAV as never),
  },
};

export const { mountCase, caseTrigger, caseModus, caseIds, unmountCase } = makeCaseApi(CASES);
