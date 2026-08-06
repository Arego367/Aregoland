/**
 * Faelle des UI-Standard-Pruefers — Bereich MENSCHEN (Modul-Deckblatt 913).
 *
 * Gemessen werden die ECHTEN Dialoge, Blaetter und Menues des Moduls, je mit
 * einem vorbereiteten Zustand, der die Oberflaeche fuellt (leere Listen messen
 * nichts). Der Grund-Bestand kommt aus `ui-standard-audit.base.ts` — hier steht
 * nur, was DIESEN Bereich betrifft. Ablauf und Regeln: `ui-standard-audit.suite.ts`.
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

export const CASES: AuditCases = {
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
          filter: { kinds: ['person'], categories: ['friends'], groupIds: [], roomIds: ['space-1'] },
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
  'menschen/sperrliste': {
    deck: '913',
    open: ['[aria-label="Menü"]', '[role="menuitem"]:has-text("Aktive Sperren")'],
    render: () => React.createElement(MenschenScreen, NAV as never),
  },
};

export const { mountCase, caseTrigger, caseIds, unmountCase } = makeCaseApi(CASES);
