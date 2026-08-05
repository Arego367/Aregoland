/**
 * Faelle des UI-Standard-Pruefers — Bereich MEIN KONTO (Modul-Deckblatt 914).
 *
 * Gemessen werden die ECHTEN Dialoge, Blaetter und Menues des Moduls, je mit
 * einem vorbereiteten Zustand, der die Oberflaeche fuellt (leere Listen messen
 * nichts). Der Grund-Bestand kommt aus `ui-standard-audit.base.ts` — hier steht
 * nur, was DIESEN Bereich betrifft. Ablauf und Regeln: `ui-standard-audit.suite.ts`.
 */
import React from 'react';
import i18n from '@/i18n/i18n';

import { ThemeSettingsSections } from '@/app/components/settings/ThemeTab';
import { AppLockSettingsSections } from '@/app/components/settings/AppLockTab';
import ProfilesTab from '@/app/components/settings/ProfilesTab';
import { StartScreenSettingsSections } from '@/app/components/settings/StartScreenSettingsTab';
import DeviceConfirmBanner from '@/app/components/settings/DeviceConfirmBanner';
import FamilyGroupsManager from '@/app/components/settings/FamilyGroupsManager';
import FamilyTab from '@/app/components/settings/FamilyTab';
import ProfileScreen from '@/app/components/ProfileScreen';

import { makeCaseApi, IDENTITY, NAV, NOOP, type AuditCases } from './ui-standard-audit.base';

export const CASES: AuditCases = {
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
  'konto/familien-gruppen': {
    deck: '914',
    // „Kind/Verwalter hinzufuegen" sind hier IMMER gesperrt: die Gruppe nimmt
    // jedes verknuepfte Kind von selbst auf, also bleibt nie ein Kandidat
    // uebrig. Das Umbenennen ist der Dialog, der offen steht.
    open: ['button[aria-label*="umbenennen"]'],
    render: () =>
      React.createElement(
        'div',
        { style: { padding: 16 } },
        React.createElement(FamilyGroupsManager, { identity: IDENTITY, t: i18n.t.bind(i18n) } as never),
      ),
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

export const { mountCase, caseTrigger, caseIds, unmountCase } = makeCaseApi(CASES);
