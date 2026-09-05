/**
 * Faelle des UI-Standard-Pruefers — Bereich MENSCHEN (Modul-Deckblatt 913).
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

import { ContactDetailModal } from '@/app/components/ContactDetailModal';
import { ContactRequestDialog } from '@/app/components/ContactRequestDialog';
import { ContactShareDialog } from '@/app/components/ContactShareDialog';
import { ContactLinkDialog } from '@/app/components/ContactLinkDialog';
import { MenschenTabEditor } from '@/app/components/MenschenTabEditor';
import NewGroupModal from '@/app/components/NewGroupModal';
import MenschenSettingsTab from '@/app/components/settings/MenschenSettingsTab';
import MenschenScreen from '@/app/components/MenschenScreen';
import GroupProfileScreen from '@/app/components/GroupProfileScreen';
import { AddContactScreen } from '@/app/components/AddContactScreen';

import { makeCaseApi, IDENTITY, NAV, NOOP, PUBLIC_KEY_JWK, type AuditCases } from './ui-standard-audit.base';

const CONTACT = {
  id: 'AL-TEST-ANNA-0002',
  name: 'Anna Bergmann',
  role: 'Freundin',
  type: 'individual',
  categories: ['friends'],
  avatar: '',
  status: 'online',
  phone: '+49 151 2345678',
  email: 'anna.bergmann@example.org',
  address: 'Musterweg 12, 12345 Musterstadt',
  birthday: '1990-04-17',
  note: 'Kennengelernt beim Sommerfest.',
  nickname: 'Anni',
};

const MENSCHEN_TABS = [
  { id: 'default-activity', label: '', hidden: false },
  { id: 'tab-friends', label: 'Freunde', hidden: false },
];

/** Der Menschen-Schirm mit dem Kopf-Bestand, den fast jeder Fall braucht. */
function menschenSchirm(): React.ReactElement {
  return React.createElement(MenschenScreen, { ...NAV, identity: IDENTITY } as never);
}

/** Die Einstellungs-Seite des Moduls, mit ihrem Pflicht-`t`. */
function menschenEinstellungen(): React.ReactElement {
  return React.createElement(MenschenSettingsTab, {
    onBack: NOOP,
    t: i18n.t.bind(i18n),
    onOpenProfile: NOOP,
    onOpenQRCode: NOOP,
    onOpenSettings: NOOP,
    onOpenHelp: NOOP,
    onOpenSearch: NOOP,
  } as never);
}

export const CASES: AuditCases = {
  // ── Ansichten ─────────────────────────────────────────────────────────────
  /**
   * Die Liste selbst — die meistbenutzte Ansicht des Moduls und bis 1172
   * vollstaendig ungemessen: der Bereich kannte nur seine neun Portal-Faelle.
   * Der Grund-Bestand bringt drei Kontakte mit.
   */
  'menschen/liste': {
    deck: '913',
    modus: 'ansicht',
    render: menschenSchirm,
  },
  /**
   * Dieselbe Liste mit offener Suche und Treffern. Eigene Oberflaeche: das
   * Suchfeld im Kopf, darunter Treffer-Gruppen mit eigenen Ueberschriften
   * statt der gewohnten Zeilen.
   */
  'menschen/suche': {
    deck: '913',
    modus: 'ansicht',
    // Die Kopf-Aktion sitzt im Konto-Menue (0.1.1), nicht als Knopf im Kopf.
    open: [
      '[aria-label="Menü"]',
      '[role="menuitem"]:has-text("Suchen")',
      { fill: 'input[type="search"]', text: 'Anna' },
    ],
    render: menschenSchirm,
  },
  /**
   * Der Leer-Zustand — was ein frisches Konto zuerst sieht. Ganz andere
   * Oberflaeche als die volle Liste (Hinweis-Feld statt Zeilen), darum eigener
   * Fall.
   */
  'menschen/leer': {
    deck: '913',
    modus: 'ansicht',
    render: menschenSchirm,
    seed: () => {
      localStorage.setItem('aregoland_contacts', '[]');
      localStorage.removeItem('aregoland_chats');
      localStorage.removeItem('aregoland_group_meta');
      localStorage.removeItem('aregoland_group_members');
    },
  },
  /**
   * Ein eigener Reiter mit Filter. Steht neben dem Vorgabe-Reiter und faerbt
   * die Reiter-Leiste anders ein — der gewaehlte Reiter traegt eine andere
   * Flaeche als die uebrigen, und ein Kontrast-Fehler steckt immer nur in
   * einem der beiden Zustaende.
   */
  'menschen/reiter': {
    deck: '913',
    modus: 'ansicht',
    open: ['button:has-text("Freunde")'],
    render: menschenSchirm,
    seed: () => {
      localStorage.setItem('aregoland_menschen_tabs', JSON.stringify(MENSCHEN_TABS));
    },
  },
  /**
   * Das Gruppen-Profil als ganzer Schirm — im Portal-Fall daneben wird nur
   * sein Blatt gemessen, der Schirm dahinter nie.
   */
  'menschen/gruppen-profil-schirm': {
    deck: '913',
    modus: 'ansicht',
    render: () =>
      React.createElement(GroupProfileScreen, {
        groupId: 'group-1',
        myDeviceId: IDENTITY.deviceId,
        onBack: NOOP,
        onStartChat: NOOP,
        onStartCall: NOOP,
        onOpenMember: NOOP,
        onGroupLeft: NOOP,
        onOpenProfile: NOOP,
        onOpenQRCode: NOOP,
        onOpenSettings: NOOP,
        onOpenHelp: NOOP,
      } as never),
  },
  /**
   * Die Einstellungs-Seite des Moduls, zugeklappt wie beim Aufschlagen — eine
   * Karten-Liste nach Struktur A (0.1.5).
   */
  'menschen/einstellungen': {
    deck: '913',
    modus: 'ansicht',
    render: menschenEinstellungen,
  },
  /**
   * Dieselbe Seite mit aufgeklappter Reiter-Karte: die Liste der eigenen
   * Reiter samt Ziehgriffen und Randknoepfen. Zugeklappt steht davon nichts da.
   */
  'menschen/einstellungen-reiter': {
    deck: '913',
    modus: 'ansicht',
    open: ['button:has-text("Reiter")'],
    render: menschenEinstellungen,
    seed: () => {
      localStorage.setItem('aregoland_menschen_tabs', JSON.stringify(MENSCHEN_TABS));
    },
  },

  /**
   * Die Kontakt-Anlege-Seite (`AddContactScreen`) — eine ganze Seite mit
   * aufklappbaren Karten, kein Blatt. Sie haengt am Plus-Knopf der Liste und
   * war bis zum Abschluss-Blick (1172m) in keinem Fall: sie ist keine
   * `*Screen*`-Datei im Wortsinn und faellt darum durch jede Datei-Suche.
   */
  'menschen/kontakt-anlegen': {
    deck: '913',
    modus: 'ansicht',
    render: () =>
      React.createElement(AddContactScreen, {
        open: true,
        onClose: NOOP,
        identity: IDENTITY,
        onContactAdded: NOOP,
        onOpenProfile: NOOP,
        onOpenQRCode: NOOP,
        onOpenSettings: NOOP,
        onOpenHelp: NOOP,
        onScanQRCode: NOOP,
      } as never),
  },
  /**
   * Dieselbe Seite mit aufgeklappter SUCH-Karte (`initialView: 'search'`) —
   * das Verzeichnis mit Suchfeld, Sortier-Wahl und Treffer-Zeilen. Zugeklappt
   * misst sie kein Fall.
   */
  'menschen/kontakt-suche': {
    deck: '913',
    modus: 'ansicht',
    render: () =>
      React.createElement(AddContactScreen, {
        open: true,
        initialView: 'search',
        onClose: NOOP,
        identity: IDENTITY,
        onContactAdded: NOOP,
        onOpenProfile: NOOP,
        onOpenQRCode: NOOP,
        onOpenSettings: NOOP,
        onOpenHelp: NOOP,
        onScanQRCode: NOOP,
      } as never),
  },

  // ── Portal-Ebenen ─────────────────────────────────────────────────────────
  'menschen/kontakt-karte': {
    deck: '913',
    render: () =>
      React.createElement(ContactDetailModal, {
        contact: CONTACT,
        tabs: MENSCHEN_TABS,
        onClose: NOOP,
        onUpdateContact: NOOP,
        onStartChat: NOOP,
        onStartCall: NOOP,
        onRemoveContact: NOOP,
        onBlockContact: NOOP,
      } as never),
  },
  'menschen/kontakt-anfrage': {
    deck: '913',
    render: () =>
      React.createElement(ContactRequestDialog, {
        request: {
          deviceId: 'AL-TEST-DORA-0005',
          alId: 'AL-TEST-DORA-0005',
          displayName: 'Dora Ehlers',
          publicKeyJwk: PUBLIC_KEY_JWK,
          receivedAt: 1_772_000_000_000,
        },
        onClose: NOOP,
        onAccept: NOOP,
        onReject: NOOP,
        onBlock: NOOP,
      } as never),
  },
  'menschen/kontakt-empfehlung': {
    deck: '913',
    render: () =>
      React.createElement(ContactShareDialog, {
        share: {
          recommendedDeviceId: 'AL-TEST-EMIL-0006',
          recommendedDisplayName: 'Emil Frank',
          fromDeviceId: 'AL-TEST-ANNA-0002',
          fromDisplayName: 'Anna Bergmann',
          receivedAt: 1_772_000_000_000,
        },
        onClose: NOOP,
        onRequest: NOOP,
        onDismiss: NOOP,
      } as never),
  },
  'menschen/kontakt-link': {
    deck: '913',
    render: () =>
      React.createElement(ContactLinkDialog, {
        payload: {
          deviceId: 'AL-TEST-GRETA-0007',
          displayName: 'Greta Hansen',
          publicKeyJwk: PUBLIC_KEY_JWK,
          alId: 'AL-TEST-GRETA-0007',
        },
        onClose: NOOP,
        onAdded: NOOP,
      } as never),
  },
  'menschen/reiter-editor': {
    deck: '913',
    render: () =>
      React.createElement(MenschenTabEditor, {
        open: true,
        editing: {
          id: 'tab-friends',
          label: 'Freunde',
          isDefault: false,
          // 'person', nicht 'contact': den Typ gibt es in `MenschenTabFilter`
          // gar nicht, damit stand der Fall mit einer Wahl da, die keine Pille
          // traf — gemessen wurde also eine Reihe ohne aktiven Eintrag.
          filter: { kinds: ['person'], categories: ['friends'], roomIds: ['space-1'] },
          sortMode: 'activity',
        },
        onClose: NOOP,
        onSave: NOOP,
        onDelete: NOOP,
      } as never),
  },
  'menschen/gruppe-anlegen': {
    deck: '913',
    render: () =>
      React.createElement(NewGroupModal, { open: true, identity: IDENTITY, onClose: NOOP, onCreated: NOOP } as never),
  },
  'menschen/reiter-einstellungen': {
    deck: '913',
    // Erst die Karte „Reiter" aufklappen, dann den Knopf darin.
    open: ['button:has-text("Reiter")', 'button:has-text("Neuer Reiter")'],
    render: () =>
      React.createElement(MenschenSettingsTab, {
        onBack: NOOP,
        t: i18n.t.bind(i18n),
        onOpenProfile: NOOP,
        onOpenQRCode: NOOP,
        onOpenSettings: NOOP,
        onOpenHelp: NOOP,
        onOpenSearch: NOOP,
      } as never),
  },
  'menschen/gruppen-profil': {
    deck: '913',
    open: ['button:has-text("Mitglied hinzufügen")'],
    render: () =>
      React.createElement(GroupProfileScreen, {
        groupId: 'group-1',
        myDeviceId: IDENTITY.deviceId,
        onBack: NOOP,
        onStartChat: NOOP,
        onStartCall: NOOP,
        onOpenMember: NOOP,
        onGroupLeft: NOOP,
        onOpenProfile: NOOP,
        onOpenQRCode: NOOP,
        onOpenSettings: NOOP,
        onOpenHelp: NOOP,
      } as never),
  },
  /**
   * Der P14-Hinweis aus [[11.41]] — die Lage, in der dieses Geraet nicht sagen
   * kann, wer ich in dieser Gruppe bin: alte Kennung, und mein eigener
   * Mitglieds-Eintrag nennt ein Geraet, das nicht mehr zum Konto gehoert.
   *
   * Er steht hier, weil ihn sonst NICHTS auf Kontrast und Ueberlauf misst: der
   * Fall 'menschen/gruppen-profil' daneben zeigt die Gruender-Ansicht, in der
   * die Box gar nicht existiert. Ein Hinweis, den nur der helle Modus lesbar
   * macht, waere ein R5-Fehler, den man erst beim Nutzer merkt.
   *
   * Der Umzug (11.36) laesst diese Gruppe in Ruhe — er fragt seit 1450 zwar
   * konto-weit, aber ihr Gruender-Eintrag nennt ein Geraet, das nicht zu meinem
   * Konto gehoert (die Geraete-Liste ist hier leer). Genau dieselbe Lage macht
   * den P14-Hinweis sichtbar; ein Umzug wuerde ihn wegnehmen.
   */
  'menschen/gruppen-profil-geraet-weg': {
    deck: '1450',
    modus: 'ansicht',
    seed: () => {
      const id = 'group-' + 'a'.repeat(24);
      localStorage.setItem('aregoland_group_meta', JSON.stringify({
        [id]: { id, name: 'Kegelclub', createdAt: '2026-01-02T03:04:05.000Z' },
      }));
      localStorage.setItem('aregoland_group_members', JSON.stringify({
        [id]: [
          { deviceId: 'AL-TEST-ALTES-GERAET-0001', displayName: 'Ich', role: 'owner' },
          { deviceId: CONTACT.id, displayName: CONTACT.name, role: 'member' },
        ],
      }));
      localStorage.setItem('aregoland_device_sync_known_devices', '[]');
    },
    render: () =>
      React.createElement(GroupProfileScreen, {
        groupId: 'group-' + 'a'.repeat(24),
        myDeviceId: IDENTITY.deviceId,
        onBack: NOOP,
        onStartChat: NOOP,
        onStartCall: NOOP,
        onOpenMember: NOOP,
        onGroupLeft: NOOP,
        onOpenProfile: NOOP,
        onOpenQRCode: NOOP,
        onOpenSettings: NOOP,
        onOpenHelp: NOOP,
      } as never),
  },
  'menschen/sperrliste': {
    deck: '913',
    open: ['[aria-label="Menü"]', '[role="menuitem"]:has-text("Aktive Sperren")'],
    render: () => React.createElement(MenschenScreen, NAV as never),
  },
};

export const { mountCase, caseTrigger, caseModus, caseIds, unmountCase } = makeCaseApi(CASES);
