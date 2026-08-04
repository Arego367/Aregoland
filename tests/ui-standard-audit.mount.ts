/**
 * Test-Helfer zu `ui-standard-audit.spec.ts` (Aufgabe 919c).
 *
 * Liegt bewusst unter tests/ (nicht src/), wird aber vom Vite-Dev-Server
 * ausgeliefert und transformiert — so loesen sich die nackten Import-Namen
 * (react, @/…) wie im echten App-Code auf. Vorbild: `text-field.mount.ts`.
 *
 * Gemountet werden die ECHTEN Dialoge, Blaetter und Menues der Modul-Durchgaenge
 * 911 bis 918 — je mit einem vorbereiteten Zustand, der die Oberflaeche fuellt
 * (leere Listen messen nichts). Der Pruefer misst danach die Portal-Ebene, nicht
 * den Einhaeng-Punkt: genau die Stelle, an der die bisherigen Messungen blind
 * waren.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Trash2, Pencil, Share2 } from 'lucide-react';
import i18n from '@/i18n/i18n';
import { applyTheme, loadTheme, saveTheme } from '@/app/lib/theme';
import { generateIdentityKeyPair, exportKeyPairAsJWK } from '@/app/auth/crypto';

import AddParticipantSheet from '@/app/components/AddParticipantSheet';
import { EntityManagerSheet } from '@/app/components/EntityManagerSheet';
import TaskEditorModal from '@/app/components/TaskEditorModal';
import TaskListEditorModal from '@/app/components/TaskListEditorModal';
import IcsExportModal from '@/app/components/IcsExportModal';
import SlotRequestForm from '@/app/components/SlotRequestForm';
import SlotPickerModal from '@/app/components/SlotPickerModal';
import WeekPlanDialog from '@/app/components/WeekPlanDialog';
import { ProviderChainSheet } from '@/app/components/ProviderChainSheet';
import { ContactDetailModal } from '@/app/components/ContactDetailModal';
import { ContactRequestDialog } from '@/app/components/ContactRequestDialog';
import { ContactShareDialog } from '@/app/components/ContactShareDialog';
import { ContactLinkDialog } from '@/app/components/ContactLinkDialog';
import { MenschenTabEditor } from '@/app/components/MenschenTabEditor';
import NewGroupModal from '@/app/components/NewGroupModal';
import WorldFilterEditor from '@/app/components/WorldFilterEditor';
import WorldListEditor from '@/app/components/WorldListEditor';
import FileTagsSheet from '@/app/components/FileTagsSheet';
import FileVersionsSheet from '@/app/components/FileVersionsSheet';
import FolderOffloadSheet from '@/app/components/FolderOffloadSheet';
import AppMenu, { AppMenuDotsButton } from '@/app/components/AppMenu';
import WeatherScreen from '@/app/components/WeatherScreen';
import DiaryScreen from '@/app/components/DiaryScreen';
import { ThemeSettingsSections } from '@/app/components/settings/ThemeTab';
import { AppLockSettingsSections } from '@/app/components/settings/AppLockTab';
import ProfilesTab from '@/app/components/settings/ProfilesTab';
import MenschenSettingsTab from '@/app/components/settings/MenschenSettingsTab';
import ProfileScreen from '@/app/components/ProfileScreen';
import WorldScreen from '@/app/components/WorldScreen';
import MenschenScreen from '@/app/components/MenschenScreen';
import CalendarScreen from '@/app/components/CalendarScreen';
import { StartScreenSettingsSections } from '@/app/components/settings/StartScreenSettingsTab';
import { CloudProviderSettingsSheet } from '@/app/components/CloudProviderSettingsSheet';
import { TaskApprovalReportDialog, TaskApprovalDecideDialog } from '@/app/components/TaskApprovalDialogs';
import WorldContentView from '@/app/components/WorldContentView';
import RoomTaskTemplatesSection from '@/app/components/RoomTaskTemplatesSection';
import { CloudFolderGalleryView } from '@/app/components/CloudFolderGalleryView';
import KreisScreen from '@/app/components/KreisScreen';
import CloudScreen from '@/app/components/CloudScreen';
import DeviceConfirmBanner from '@/app/components/settings/DeviceConfirmBanner';
import FamilyGroupsManager from '@/app/components/settings/FamilyGroupsManager';
import FamilyTab from '@/app/components/settings/FamilyTab';
import GroupProfileScreen from '@/app/components/GroupProfileScreen';
import SpaceCloudTab from '@/app/components/SpaceCloudTab';

export const HOST_ID = 'ui-standard-audit-host';

const NOOP = (): void => undefined;

/** 1x1-Pixel-PNG — reicht der Galerie als echter Bild-Inhalt. */
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/**
 * Die Kopf-Rueckrufe, die praktisch jeder Schirm verlangt (Zurueck, Profil,
 * QR-Code, Einstellungen, Hilfe). Einmal hier statt in jedem Fall neu.
 */
const NAV = {
  onBack: NOOP,
  onOpenProfile: NOOP,
  onOpenQRCode: NOOP,
  onOpenSettings: NOOP,
  onOpenHelp: NOOP,
};

/** Ein Testkontakt mit gueltigem Schluessel-Platzhalter. */
const PUBLIC_KEY_JWK = {
  kty: 'EC',
  crv: 'P-256',
  x: 'f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU',
  y: 'x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0',
} as JsonWebKey;

/**
 * Die eigene Identitaet — mit ECHTEM Schluesselpaar.
 *
 * Ein blosser oeffentlicher Schluessel reicht nicht: mehrere Schirme (Haus,
 * Kreis, Haus-Wolke, Gruppen-Profil, Chat) holen sich beim Aufbau den
 * Signatur-Schluessel und brechen ohne privaten Teil mit
 * `software_identity_missing_private_key` ab — sie rendern dann GAR NICHTS.
 * Das sieht man dem Dokument nicht an: „Zurueck" und „Menue" stehen trotzdem
 * da, aber die kommen aus der ausgeblendeten App im `#root`, nicht aus dem
 * gemessenen Fall.
 *
 * Die Geraete-Kennung bleibt bewusst die feste Test-Kennung (statt aus dem
 * Schluessel abgeleitet): Kontakte, Haus-Mitglieder und Gruenderschaft zeigen
 * alle darauf, und ein bei jedem Lauf anderer Wert wuerde diese Bezuege
 * zerreissen.
 */
const IDENTITY: {
  deviceId: string;
  displayName: string;
  publicKeyJwk: JsonWebKey;
  privateKeyJwk?: JsonWebKey;
  createdAt: string;
  keyType: string;
} = {
  deviceId: 'AL-TEST-SELBST-0001',
  displayName: 'Ich selbst',
  publicKeyJwk: PUBLIC_KEY_JWK,
  createdAt: '2026-01-01T08:00:00.000Z',
  keyType: 'jwk',
};

/** Einmal je Seite erzeugt und dann wiederverwendet — Schluessel sind teuer. */
let keyPairReady: Promise<void> | null = null;
function ensureRealKeyPair(): Promise<void> {
  keyPairReady ??= (async () => {
    const pair = await generateIdentityKeyPair();
    const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
    IDENTITY.publicKeyJwk = publicKeyJwk;
    IDENTITY.privateKeyJwk = privateKeyJwk;
  })();
  return keyPairReady;
}

const CONTACTS = [
  { deviceId: 'AL-TEST-ANNA-0002', displayName: 'Anna Bergmann', publicKeyJwk: PUBLIC_KEY_JWK, addedAt: '2026-02-01T08:00:00.000Z', alId: 'AL-TEST-ANNA-0002' },
  { deviceId: 'AL-TEST-BENE-0003', displayName: 'Bene Christensen', publicKeyJwk: PUBLIC_KEY_JWK, addedAt: '2026-02-02T08:00:00.000Z', alId: 'AL-TEST-BENE-0003' },
  { deviceId: 'AL-TEST-CARO-0004', displayName: 'Caro Delfs', publicKeyJwk: PUBLIC_KEY_JWK, addedAt: '2026-02-03T08:00:00.000Z', alId: 'AL-TEST-CARO-0004' },
];

const SPACE = {
  id: 'space-1',
  name: 'Familie Wilkat',
  description: 'Unser Haus fuer alles Familiaere.',
  template: 'family',
  color: 'blue',
  founderId: 'AL-TEST-SELBST-0001',
  members: [
    { deviceId: 'AL-TEST-SELBST-0001', displayName: 'Ich selbst', role: 'founder', roles: ['founder'], joinedAt: '2026-01-02T08:00:00.000Z' },
    { deviceId: 'AL-TEST-ANNA-0002', displayName: 'Anna Bergmann', role: 'admin', roles: ['admin'], joinedAt: '2026-01-03T08:00:00.000Z' },
    { deviceId: 'AL-TEST-BENE-0003', displayName: 'Bene Christensen', role: 'member', roles: [], joinedAt: '2026-01-04T08:00:00.000Z' },
  ],
  posts: [],
  channels: [
    {
      id: 'chan-1', spaceId: 'space-1', name: 'Allgemein', isGlobal: true,
      readRoles: [], writeRoles: [], createdAt: '2026-01-02T08:00:00.000Z',
    },
  ],
  rooms: [
    {
      id: 'room-1', spaceId: 'space-1', name: 'Wohnzimmer', creatorId: 'AL-TEST-SELBST-0001',
      memberIds: ['AL-TEST-SELBST-0001', 'AL-TEST-ANNA-0002'], channels: [],
      createdAt: '2026-01-05T08:00:00.000Z',
    },
  ],
  customRoles: [],
  tags: [],
  createdAt: '2026-01-02T08:00:00.000Z',
  visibility: 'private',
  fsk: 6,
};

/** Zustand, den die Dialoge beim Rendern aus dem Speicher lesen. */
function seedStorage(): void {
  localStorage.setItem('aregoland_identity', JSON.stringify(IDENTITY));
  localStorage.setItem('aregoland_contacts', JSON.stringify(CONTACTS));
  localStorage.setItem('aregoland_al_id', 'AL-TEST-SELBST-0001');
  // Ohne EUDI-Anker zeigen mehrere Einstellungs-Seiten statt ihres Inhalts nur
  // ein Tor („Zur FSK-Sektion") — dahinter gaebe es keinen Dialog zu messen.
  localStorage.setItem('aregoland_eudi_hash', 'ui-standard-audit-anker');
  localStorage.setItem('aregoland_device_trusted', 'true');
  localStorage.setItem(
    'aregoland_fsk',
    JSON.stringify({ level: 18, verified: true, verifiedAt: '2026-01-01T08:00:00.000Z', method: 'eudi', eudiHash: 'ui-standard-audit' }),
  );
  localStorage.setItem(
    'aregoland_contact_categories',
    JSON.stringify({ 'AL-TEST-ANNA-0002': ['friends'], 'AL-TEST-BENE-0003': ['work'] }),
  );
  // Ein volles Haus, nicht nur Name und Kennung: der Haus-Schirm liest Mitglieder,
  // Kanaele und Raeume und zeigt ohne die nur Zurueck und Menue.
  localStorage.setItem('aregoland_spaces', JSON.stringify([SPACE]));
  // Eine freistehende Aufgabe, faellig heute. `loadTasks()` liefert sie
  // nachweislich (1 Stueck) — die Tages-Ansicht zeigt sie trotzdem nicht
  // („Aufgaben 0 offen · 0 insg"). Es gibt also noch einen dritten Filter, den
  // ich nicht gefunden habe; der Bestand steht schon richtig da.
  localStorage.setItem('aregoland_tasks', JSON.stringify([TASK]));
  // Eine Gruppe mit Mitgliedern — das Gruppen-Profil liest Meta und Mitglieder
  // aus zwei getrennten Toepfen und zeigt ohne beide nichts.
  localStorage.setItem(
    'aregoland_group_meta',
    JSON.stringify({ 'group-1': { id: 'group-1', name: 'Wandergruppe', createdAt: '2026-02-10T08:00:00.000Z' } }),
  );
  localStorage.setItem(
    'aregoland_group_members',
    JSON.stringify({
      'group-1': [
        { deviceId: 'AL-TEST-SELBST-0001', displayName: 'Ich selbst', role: 'owner' },
        { deviceId: 'AL-TEST-ANNA-0002', displayName: 'Anna Bergmann' },
        { deviceId: 'AL-TEST-BENE-0003', displayName: 'Bene Christensen' },
      ],
    }),
  );
  // Verknuepfte Kinder — ohne die zeigen Familien-Gruppen und der
  // Familien-Reiter gar nichts an.
  localStorage.setItem(
    'aregoland_linked_children',
    JSON.stringify([
      { childId: 'AL-TEST-KIND-0009', displayName: 'Mia Wilkat', firstName: 'Mia', lastName: 'Wilkat', alId: 'AL-TEST-KIND-0009', fsk: 6 },
      // ZWEITES Kind mit Absicht: „Kind hinzufuegen" in den Familien-Gruppen
      // ist GESPERRT, solange jedes bekannte Kind schon in der Gruppe sitzt —
      // der Knopf steht dann zwar da, laesst sich aber nicht druecken.
      { childId: 'AL-TEST-KIND-0010', displayName: 'Noah Wilkat', firstName: 'Noah', lastName: 'Wilkat', alId: 'AL-TEST-KIND-0010', fsk: 12 },
    ]),
  );
  // Ohne Vorlage bleibt der Vorlagen-Bereich im Haus leer — dann gibt es auch
  // kein Anwenden-Blatt zu oeffnen.
  localStorage.setItem(
    'aregoland_room_task_templates_space-1',
    JSON.stringify([
      {
        id: 'tpl-1',
        spaceId: 'space-1',
        name: 'Wochen-Putzplan',
        description: 'Jede Woche dasselbe — einmal anlegen, immer wieder anwenden.',
        items: [
          { title: 'Bad putzen', relativeDueDays: 0, defaultRole: 'Kassenwart' },
          { title: 'Muell rausbringen', relativeDueDays: 2 },
        ],
        createdAt: '2026-03-01T09:00:00.000Z',
        updatedAt: '2026-03-01T09:00:00.000Z',
        createdBy: 'AL-TEST-SELBST-0001',
      },
    ]),
  );
  // Ohne Eintrag hat das Tagebuch nichts zum Aufschlagen — die Lese-Ansicht
  // ginge gar nicht auf und die Messung liefe ins Leere.
  localStorage.setItem(
    'aregoland_diary_entries',
    JSON.stringify([
      {
        id: 'diary-1',
        date: '2026-03-14',
        title: 'Ein langer Tag',
        text: 'Heute war viel los. Erst der Einkauf, dann das Treffen mit Anna im Park.',
        mood: 'good',
        photos: [],
        voices: [],
        createdAt: '2026-03-14T19:00:00.000Z',
        updatedAt: '2026-03-14T19:00:00.000Z',
      },
    ]),
  );
}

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

const TASK_LIST = {
  id: 'list-1',
  title: 'Einkaufen',
  items: [],
  createdAt: '2026-03-01T09:00:00.000Z',
  updatedAt: '2026-03-01T09:00:00.000Z',
  invitedMembers: [{ deviceId: 'AL-TEST-ANNA-0002', displayName: 'Anna Bergmann', addedAt: '2026-03-01T09:00:00.000Z' }],
};

/**
 * Heute als `YYYY-MM-DD`. Die Tages-Ansicht zeigt nur, was auf den GERADE
 * gewaehlten Tag faellt — und der ist beim Aufschlagen heute. Mit einem festen
 * Datum im Bestand steht dort gar keine Zeile, an der ein Halte-Menue haengen
 * koennte; genau daran scheiterte der erste Anlauf.
 */
function heute(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const TASK = {
  id: 'task-1',
  title: 'Brot holen',
  done: false,
  createdAt: '2026-03-02T09:00:00.000Z',
  updatedAt: '2026-03-02T09:00:00.000Z',
  dueDate: heute(),
  notes: 'Vollkorn, beim Baecker in der Hauptstrasse.',
  priority: 'normal',
};

const WORLD_FILTER = {
  id: 'filter-1',
  kind: 'filter',
  name: 'Nachrichten',
  icon: 'Newspaper',
  tone: 'blue',
  source: 'ard-zdf',
  broadcasters: ['das-erste'],
  categories: ['news'],
  shows: [],
  hideKeywords: ['Werbung'],
  hideSeen: true,
  sort: 'newest',
  contentTypes: [],
  createdAt: '2026-03-01T09:00:00.000Z',
  updatedAt: '2026-03-01T09:00:00.000Z',
};

const WORLD_LIST = {
  id: 'list-w1',
  kind: 'list',
  name: 'Fuer spaeter',
  icon: 'Bookmark',
  tone: 'violet',
  sort: 'newest',
  contentTypes: [],
  hideSeen: false,
  itemIds: ['item-a', 'item-b'],
  createdAt: '2026-03-01T09:00:00.000Z',
  updatedAt: '2026-03-01T09:00:00.000Z',
};

const VERSIONS = [
  { id: 'v3', size_bytes: 2_400_000, created_at: '2026-03-04T10:00:00.000Z', archived_at: '', is_current: true },
  { id: 'v2', size_bytes: 2_100_000, created_at: '2026-02-28T10:00:00.000Z', archived_at: '2026-03-04T10:00:00.000Z', is_current: false },
  { id: 'v1', size_bytes: 1_800_000, created_at: '2026-02-20T10:00:00.000Z', archived_at: '2026-02-28T10:00:00.000Z', is_current: false },
];

/**
 * Alle Faelle, die gemessen werden. Der Schluessel ist die Kennung im Bericht,
 * `deck` das Modul-Deckblatt, aus dem der Fall stammt.
 */
export const CASES: Record<string, {
  deck: string;
  render: () => React.ReactElement;
  open?: string[];
  /**
   * Nachschlag auf den Grund-Bestand, nur fuer diesen Fall. Fuer Schirme, die
   * genau das Gegenteil des Normalfalls brauchen — der Geraete-Bestaetigungs-
   * Balken zum Beispiel zeigt sich NUR auf einem noch unbestaetigten Geraet und
   * verschwindet stumm, solange `aregoland_device_trusted` auf `true` steht.
   */
  seed?: () => void;
}> = {
  // ── 911 Haus ────────────────────────────────────────────────────────────
  'haus/teilnehmer-blatt': {
    deck: '911',
    render: () => React.createElement(AddParticipantSheet, { open: true, onClose: NOOP, onSelect: NOOP } as never),
  },
  'haus/verwalter-blatt': {
    deck: '911',
    render: () =>
      React.createElement(EntityManagerSheet, {
        title: 'Raeume verwalten',
        addLabel: 'Raum hinzufuegen',
        hint: 'Raeume ordnen die Gespraeche im Haus.',
        onAddClick: NOOP,
        onClose: NOOP,
        children: React.createElement('p', { className: 'text-sm text-fg-muted' }, 'Wohnzimmer, Kueche, Garten'),
      } as never),
  },

  'kreis/gruppe-erstellen': {
    deck: '918',
    open: ['[aria-label="Menü"]', '[role="menuitem"]:has-text("Gruppe erstellen")'],
    render: () => React.createElement(KreisScreen, { ...NAV, identity: IDENTITY } as never),
  },
  'wolke/neuer-ordner': {
    deck: '916',
    open: ['[aria-label="Menü"]', '[role="menuitem"]:has-text("Neuer Ordner")'],
    render: () => React.createElement(CloudScreen, NAV as never),
  },

  // ── 912 Alltag ──────────────────────────────────────────────────────────
  'alltag/aufgaben-editor': {
    deck: '912',
    render: () =>
      React.createElement(TaskEditorModal, {
        initial: TASK,
        lists: [TASK_LIST],
        myDeviceId: IDENTITY.deviceId,
        contacts: CONTACTS.map((c) => ({ deviceId: c.deviceId, displayName: c.displayName })),
        allTasks: [TASK],
        onSave: NOOP,
        onClose: NOOP,
        onDelete: NOOP,
      } as never),
  },
  'alltag/listen-editor': {
    deck: '912',
    render: () =>
      React.createElement(TaskListEditorModal, {
        initial: TASK_LIST,
        myDeviceId: IDENTITY.deviceId,
        contacts: CONTACTS.map((c) => ({ deviceId: c.deviceId, displayName: c.displayName })),
        onSave: NOOP,
        onDelete: NOOP,
        onClose: NOOP,
      } as never),
  },
  'alltag/kalender-ausfuhr': {
    deck: '912',
    render: () => React.createElement(IcsExportModal, { onClose: NOOP } as never),
  },
  'alltag/termin-anfrage': {
    deck: '912',
    render: () => React.createElement(SlotRequestForm, { onClose: NOOP, outboxTotal: 2, outboxPendingCount: 1, onOpenOutbox: NOOP } as never),
  },

  'alltag/termin-auswahl': {
    deck: '912',
    render: () =>
      React.createElement(SlotPickerModal, {
        requestId: 'req-1',
        peerDeviceId: 'AL-TEST-ANNA-0002',
        peerName: 'Anna Bergmann',
        candidates: [
          { date: '2026-03-16', start: '10:00', end: '11:00' },
          { date: '2026-03-17', start: '14:30', end: '15:30' },
        ],
        note: 'Passt dir einer der beiden Termine?',
        allowCounter: true,
        timeBlocks: [],
        allEvents: [],
        onClose: NOOP,
        onAnswer: NOOP,
      } as never),
  },
  'alltag/wochenplan': {
    deck: '912',
    render: () =>
      React.createElement(WeekPlanDialog, {
        open: true,
        onClose: NOOP,
        day: '2026-03-16',
        todayIso: '2026-03-16',
        allMeals: [],
        recipes: [],
        timeBlocks: [],
        blockTypeCatalog: [],
      } as never),
  },

  'alltag/erledigung-melden': {
    deck: '912',
    render: () =>
      React.createElement(TaskApprovalReportDialog, { task: TASK, onSubmit: NOOP, onClose: NOOP } as never),
  },
  'alltag/erledigung-entscheiden': {
    deck: '912',
    render: () =>
      React.createElement(TaskApprovalDecideDialog, {
        task: TASK,
        member: { deviceId: 'AL-TEST-ANNA-0002', displayName: 'Anna Bergmann', status: 'reported' },
        onApprove: NOOP,
        onReject: NOOP,
        onClose: NOOP,
      } as never),
  },

  // ── 913 Menschen ────────────────────────────────────────────────────────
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

  // ── 914 Mein Konto ──────────────────────────────────────────────────────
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
  'wolke/anbieter-verwalten': {
    deck: '916',
    render: () =>
      React.createElement(CloudProviderSettingsSheet, {
        open: true,
        owner: IDENTITY.deviceId,
        signingKey: null,
        onClose: NOOP,
      } as never),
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

  // ── 917 Wetter ──────────────────────────────────────────────────────────
  'wetter/ort-suchen': {
    deck: '917',
    // Ohne gespeicherten Ort zeigt der Schirm seinen Leer-Zustand — von dort
    // fuehrt der Knopf „Heimat auswaehlen" in das Such-Fenster.
    open: ['button:has-text("Heimat auswählen")'],
    render: () =>
      React.createElement(WeatherScreen, {
        onBack: NOOP,
        onOpenProfile: NOOP,
        onOpenQRCode: NOOP,
        onOpenSettings: NOOP,
        onOpenHelp: NOOP,
      } as never),
  },

  // ── 918 Tagebuch ────────────────────────────────────────────────────────
  'tagebuch/eintrag-lesen': {
    deck: '918',
    open: ['button:has-text("Ein langer Tag")'],
    render: () =>
      React.createElement(DiaryScreen, {
        onBack: NOOP,
        onOpenProfile: NOOP,
        onOpenQRCode: NOOP,
        onOpenSettings: NOOP,
        onOpenHelp: NOOP,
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
      } as never),
  },
  'haus/wolke-rechte': {
    deck: '911',
    // Nur `aria-label`, kein Text — `has-text` findet diese Knoepfe nie.
    open: ['[aria-label="Verwalter-Rechte"]'],
    render: () =>
      React.createElement(SpaceCloudTab, {
        spaceId: 'space-1',
        spaceName: 'Familie Wilkat',
        actorDeviceId: IDENTITY.deviceId,
        signingKey: null,
        canRead: true,
        canWrite: true,
        canDelete: true,
        isFounder: true,
        spaceMembers: SPACE.members,
      } as never),
  },

  // ── 915 Welt (Gegenprobe: dort schon gemessen und behoben) ──────────────
  'welt/filter-editor': {
    deck: '915',
    render: () => React.createElement(WorldFilterEditor, { filter: WORLD_FILTER, onClose: NOOP } as never),
  },
  'welt/listen-editor': {
    deck: '915',
    render: () => React.createElement(WorldListEditor, { list: WORLD_LIST, onClose: NOOP } as never),
  },

  'welt/inhalte': {
    deck: '915',
    open: ['[aria-label^="Zu Liste"]'],
    render: () =>
      React.createElement(WorldContentView, {
        ...NAV,
        entity: WORLD_FILTER,
        onEdit: NOOP,
      } as never),
  },
  'haus/aufgaben-vorlagen': {
    deck: '911',
    // Erst den Vorlagen-Bereich aufklappen, dann die Vorlage anwenden.
    open: ['button:has-text("Vorlagen")', 'button:has-text("Anwenden")'],
    render: () =>
      React.createElement(RoomTaskTemplatesSection, {
        spaceId: 'space-1',
        myDeviceId: IDENTITY.deviceId,
        members: [
          { deviceId: 'AL-TEST-SELBST-0001', displayName: 'Ich selbst', role: 'founder' },
          { deviceId: 'AL-TEST-ANNA-0002', displayName: 'Anna Bergmann', role: 'member' },
        ],
        customRoleNames: ['Kassenwart'],
        canManage: true,
      } as never),
  },

  // ── 916 Wolke ───────────────────────────────────────────────────────────
  'wolke/schildchen-blatt': {
    deck: '916',
    render: () =>
      React.createElement(FileTagsSheet, {
        open: true,
        fileName: 'Urlaubsbilder-2026.zip',
        initialTags: ['urlaub', 'familie'],
        busy: false,
        errorMessage: null,
        onClose: NOOP,
        onSave: NOOP,
      } as never),
  },
  'wolke/versionen-blatt': {
    deck: '916',
    render: () =>
      React.createElement(FileVersionsSheet, {
        open: true,
        fileName: 'Steuererklaerung.pdf',
        versions: VERSIONS,
        retention: { mode: 'count', value: 5, source: 'default' },
        fileRetentionMode: null,
        fileRetentionValue: null,
        busy: false,
        errorMessage: null,
        onClose: NOOP,
        onRestore: NOOP,
        onDelete: NOOP,
        onChangeRetention: NOOP,
        onUploadNewVersion: NOOP,
      } as never),
  },
  'wolke/auslagern-blatt': {
    deck: '916',
    render: () =>
      React.createElement(FolderOffloadSheet, {
        open: true,
        folderName: 'Fotos',
        initialFilter: { kinds: ['image'], extensions: ['raw', 'heic'] },
        hasProvider: true,
        busy: false,
        errorMessage: null,
        onClose: NOOP,
        onSave: NOOP,
      } as never),
  },

  'wolke/anbieter-kette': {
    deck: '916',
    render: () =>
      React.createElement(ProviderChainSheet, {
        open: true,
        folderName: 'Fotos',
        chain: [
          { position: 0, provider: 'nextcloud', config: { url: 'https://wolke.example.org' } },
          { position: 1, provider: 's3', config: { bucket: 'aregoland-test' } },
        ],
        acceptedProviders: ['nextcloud', 's3', 'onedrive', 'google-drive'],
        busy: false,
        errorMessage: null,
        onClose: NOOP,
        onSave: NOOP,
      } as never),
  },

  'konto/profil-plattform': {
    deck: '914',
    open: ['button:has-text("Social-Link hinzufügen")'],
    render: () => React.createElement(ProfileScreen, NAV as never),
  },
  'welt/neu-anlegen': {
    deck: '915',
    open: ['[aria-label="Menü"]', '[role="menuitem"]:has-text("Filter oder Liste anlegen")'],
    render: () => React.createElement(WorldScreen, NAV as never),
  },
  'menschen/sperrliste': {
    deck: '913',
    open: ['[aria-label="Menü"]', '[role="menuitem"]:has-text("Aktive Sperren")'],
    render: () => React.createElement(MenschenScreen, NAV as never),
  },
  'alltag/neuer-termin': {
    deck: '912',
    open: ['button:has-text("Neuer Termin")'],
    render: () => React.createElement(CalendarScreen, NAV as never),
  },

  'wolke/galerie': {
    deck: '916',
    // Antippen einer Kachel oeffnet das Vollbild (CenteredDialog).
    open: ['[aria-label="Bild Strandfoto.jpg ansehen"]'],
    render: () =>
      React.createElement(CloudFolderGalleryView, {
        files: [
          { id: 'f1', name: 'Strandfoto.jpg', mime: 'image/png', createdAt: '2026-07-14T12:00:00.000Z', tags: ['urlaub'] },
          { id: 'f2', name: 'Sonnenuntergang.jpg', mime: 'image/png', createdAt: '2026-07-14T19:30:00.000Z' },
        ],
        mode: 'gallery',
        // Ein winziges echtes Bild — die Galerie baut daraus ihre Object-URL.
        loadBlob: async () => {
          const png = Uint8Array.from(atob(TINY_PNG_BASE64), (c) => c.charCodeAt(0));
          return new Blob([png], { type: 'image/png' });
        },
      } as never),
  },

  // ── Baustein-Menue (0.1.33) — steckt in Haus, Wolke, Welt und Chat ──────
  'baustein/punkt-menue': {
    deck: '0.1.33',
    // Ein Menue haengt erst am Dokument-Rumpf, wenn es aufgeklappt ist — der
    // Ausloeser muss also gedrueckt werden, sonst gibt es keine Portal-Ebene.
    open: ['[aria-label="Menue zu Urlaubsbilder-2026.zip"]'],
    render: () =>
      React.createElement(
        'div',
        { style: { padding: 24 } },
        React.createElement(AppMenu, {
          label: 'Datei',
          trigger: React.createElement(AppMenuDotsButton, { 'aria-label': 'Menue zu Urlaubsbilder-2026.zip' }),
          actions: [
            { id: 'rename', label: 'Umbenennen', icon: Pencil, onClick: NOOP },
            { id: 'share', label: 'Teilen', icon: Share2, onClick: NOOP },
            { id: 'delete', label: 'Loeschen', icon: Trash2, onClick: NOOP, danger: true, separatorBefore: true },
          ],
        } as never),
      ),
  },
};

let root: Root | null = null;

/**
 * Einen Fall aufbauen und anzeigen.
 *
 * Die echte App wird ausgeblendet statt entfernt — sonst liegt sie unter dem
 * Dialog und faengt Klicks ab (Vorbild `restore-choice-dialog.mount.ts`).
 */
export async function mountCase(caseId: string, dark: boolean): Promise<void> {
  const entry = CASES[caseId];
  if (!entry) throw new Error(`Unbekannter Fall: ${caseId}`);

  await ensureRealKeyPair();
  seedStorage();
  entry.seed?.();
  await i18n.changeLanguage('de');
  // Erst SPEICHERN, dann anwenden. Die App laeuft im ausgeblendeten `#root`
  // weiter und wendet ihr gespeichertes Theme beim Hochfahren selbst an —
  // wuerde hier nur angewendet, ueberschriebe sie den ersten Fall wieder mit
  // ihrem Standard (dunkel) und der „Hell"-Durchgang maesse in Wahrheit Dunkel.
  const cfg = { ...loadTheme(), dark };
  saveTheme(cfg);
  applyTheme(cfg);

  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }

  await unmountCase();
  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);
  root = createRoot(host);
  root.render(entry.render());
  await new Promise((resolve) => setTimeout(resolve, 250));
}

/**
 * Weg zum Dialog: die Ausloeser, die der Reihe nach gedrueckt werden muessen.
 *
 * Meist einer (der Knopf, der den Dialog aufmacht), manchmal zwei — steckt der
 * Knopf in einer zugeklappten Karte, muss erst die Karte auf. Gedrueckt wird von
 * der Spec aus mit ECHTEN Klicks: `element.click()` reicht nicht, das
 * Menue-Primitiv horcht auf `pointerdown`.
 */
export function caseTrigger(caseId: string): string[] {
  return CASES[caseId]?.open ?? [];
}

/** Aufraeumen zwischen zwei Faellen — sonst stapeln sich die Portal-Ebenen. */
export async function unmountCase(): Promise<void> {
  if (root) {
    root.unmount();
    root = null;
  }
  document.getElementById(HOST_ID)?.remove();

  // Den Nachlass des Dialog-Primitivs wegräumen. Solange ein Dialog offen ist,
  // legt es `pointer-events: none` auf den Dokument-Rumpf (damit nichts
  // dahinter anklickbar ist) und versteckt die Geschwister vor der
  // Sprachausgabe. Beides raeumt es beim SCHLIESSEN wieder weg — wird der Baum
  // aber mitten im offenen Zustand abgebaut, laeuft dieses Aufraeumen nie.
  //
  // Folge, und die war teuer zu finden: der Rumpf bleibt fuer immer
  // klick-taub. Jeder spaetere Fall scheiterte dann still am ersten echten
  // Klick und fiel auf das blosse Klick-Ereignis zurueck — das oeffnet ein
  // Menue nicht, weil das auf `pointerdown` horcht. Einzeln lief jeder Fall,
  // im Durchgang gingen genau die Menue-Faelle nicht auf.
  document.body.style.pointerEvents = '';
  document.body.removeAttribute('data-scroll-locked');
  for (const el of Array.from(document.querySelectorAll('[aria-hidden="true"]'))) {
    if (el.parentElement === document.body) el.removeAttribute('aria-hidden');
  }
  // Verwaiste Portal-Ebenen (Menue/Dialog), die ohne ihren Baum stehen blieben.
  for (const el of Array.from(document.body.children)) {
    if (el.matches('[data-radix-popper-content-wrapper]') || el.querySelector('[role="menu"], [role="dialog"], [role="alertdialog"]')) {
      if (el.id !== 'root' && el.id !== 'boot-splash' && el.tagName !== 'SCRIPT') el.remove();
    }
  }

  await new Promise((resolve) => setTimeout(resolve, 60));
}

/** Alle Fall-Kennungen — die Spec baut daraus ihre Durchlaeufe. */
export function caseIds(): string[] {
  return Object.keys(CASES);
}
