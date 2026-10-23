/**
 * Faelle des UI-Standard-Pruefers — Bereich HAUS (Modul-Deckblatt 911).
 *
 * Zwei Sorten in EINER Datei (Doku 0.1.8):
 *   - `modus: 'ansicht'` — der Schirm bzw. der Reiter selbst, ueber den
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

import AddParticipantSheet from '@/app/components/AddParticipantSheet';
import BoundDownloadViewer from '@/app/components/BoundDownloadViewer';
import { EntityManagerSheet } from '@/app/components/EntityManagerSheet';
import RoomTaskTemplatesSection from '@/app/components/RoomTaskTemplatesSection';
import SpaceCloudTab from '@/app/components/SpaceCloudTab';
import SpaceDownloadsTab from '@/app/components/SpaceDownloadsTab';
import SpacesScreen from '@/app/components/SpacesScreen';
import { SPACE_TILE_STATES, SpaceTileStateIcon, SpaceTileStateLabel, type SpaceTileStateKind } from '@/app/components/SpaceTileState';
import { PALETTE_SOLID_CLASS, PALETTE_TONES } from '@/app/lib/palette-color';

import { makeCaseApi, heute, IDENTITY, NAV, NOOP, SPACE, type AuditCases } from './ui-standard-audit.base';

/**
 * Die vier tief liegenden Dialoge des Haus-Schirms haengen NICHT an einer
 * eigenen Komponente — sie stehen als Zustands-Zweige mitten im
 * `SpacesScreen` (14 000 Zeilen). Gemessen werden sie darum am ganzen Schirm.
 *
 * Der Weg dorthin waere von Hand vier bis sechs Klicks lang (Haus-Liste →
 * Haus → Reiter → Sektion → Knopf). Die ersten beiden nimmt der `deepLink` ab:
 * dieselbe Eingangstuer, die die App aus einer Benachrichtigung heraus nutzt,
 * springt direkt in Haus + Reiter. Der Rest bleibt echtes Klicken, damit die
 * Bedingungen (Rechte, gesperrte Knoepfe) wirklich durchlaufen werden.
 */
function spacesScreen(deepLink?: { spaceId: string; tab?: string }) {
  return React.createElement(SpacesScreen, { ...NAV, deepLink: deepLink ?? null, onShowToast: NOOP } as never);
}

/**
 * Ein Haus mit UNTER-Raum. Nur so hat die Raum-Loeschung ueberhaupt ihre
 * zweite Stufe: ohne Nachfahren loescht Stufe 1 direkt durch, mit Nachfahren
 * fuehrt „Weiter" auf die Doppel-Bestaetigung.
 *
 * Steht hier und nicht in `SPACE` (Grund-Bestand): ein zusaetzlicher Raum
 * wuerde sonst in jeden anderen Bereich durchschlagen, der dasselbe Haus
 * benutzt.
 */
const SPACE_WITH_SUBROOM = {
  ...SPACE,
  rooms: [
    ...SPACE.rooms,
    {
      id: 'room-2',
      spaceId: 'space-1',
      parentRoomId: 'room-1',
      name: 'Spielecke',
      creatorId: 'AL-TEST-SELBST-0001',
      memberIds: ['AL-TEST-SELBST-0001'],
      channels: [],
      createdAt: '2026-01-06T08:00:00.000Z',
    },
  ],
};

/**
 * Ein Haus mit einer offenen MELDUNG im Posteingang — Grundlage der vier
 * Moderations-Faelle (Soft-Block und Haus-Sperre, je Bagatell-Hinweis und
 * Blatt dahinter).
 *
 * `targetRoleId` muss die EIGENE Rolle sein: der Melde-Posteingang zeigt nur,
 * was an die eigene Rolle gerichtet ist (`r.targetRoleId === myRole`). Steht da
 * etwas anderes, ist der Reiter leer und kein Knopf da.
 */
const SPACE_WITH_REPORT = {
  ...SPACE,
  reports: [
    {
      id: 'report-1',
      spaceId: 'space-1',
      type: 'member',
      targetId: 'AL-TEST-ANNA-0002',
      reporterId: 'AL-TEST-BENE-0003',
      reporterAnonymous: false,
      targetRoleId: 'founder',
      note: 'Hat im Raum-Chat mehrfach beleidigt.',
      createdAt: '2026-03-03T09:00:00.000Z',
    },
  ],
};

/** Ein oeffentliches Haus — nur dort gibt es den Antrag auf eine eigene Adresse. */
const SPACE_PUBLIC = { ...SPACE, visibility: 'public' };

/**
 * Eine Buchungs-Vorlage MIT Anfrage — Grundlage der drei Buchungs-Faelle
 * (Posteingang, Vorlage bearbeiten, Vorlage loeschen).
 *
 * Drei Bedingungen muessen zugleich stimmen, sonst steht die Karte gar nicht
 * da: `createdBy` ist die eigene Kennung (nur der Ersteller sieht Stift,
 * Muelleimer und Posteingang), `date` liegt hoechstens 30 Tage zurueck (aelteres
 * raeumt `purgeExpiredTemplates` beim Aufschlagen des Hauses selbst weg) und es
 * gibt mindestens eine Anfrage (ohne die fehlt der Posteingangs-Knopf).
 */
function seedBooking(): void {
  const tmpl = {
    id: 'booking-tpl-1',
    spaceId: 'space-1',
    title: 'Elternsprechtag',
    createdBy: IDENTITY.deviceId,
    date: heute(),
    startTime: '14:00',
    endTime: '15:00',
    slotDuration: 15,
    slotFlex: 'flexible',
    breakBetween: 0,
    maxBookingsPerMember: 2,
    slots: [
      { id: 'slot-1', templateId: 'booking-tpl-1', startTime: '14:00', endTime: '14:15', status: 'free' },
      { id: 'slot-2', templateId: 'booking-tpl-1', startTime: '14:15', endTime: '14:30', status: 'free' },
    ],
    createdAt: '2026-03-01T09:00:00.000Z',
  };
  localStorage.setItem('aregoland_booking_templates', JSON.stringify([tmpl]));
  localStorage.setItem(
    'aregoland_booking_requests',
    JSON.stringify([
      {
        id: 'booking-req-1',
        templateId: 'booking-tpl-1',
        requestedBy: 'AL-TEST-ANNA-0002',
        preferredTimes: ['14:00', '14:15'],
        message: 'Am liebsten gleich zu Beginn — danach muss ich weiter.',
        status: 'pending',
        createdAt: '2026-03-02T09:00:00.000Z',
      },
    ]),
  );
}

/**
 * Der Download-Bereich eines Raums (6.94). Eigene Komponente, darum direkt
 * gemountet statt ueber den Haus-Schirm — der Weg dorthin waere sonst
 * Haus → Raum → Reiter, und gemessen werden soll der Dialog, nicht der Weg.
 */
function downloadsTab() {
  return React.createElement(SpaceDownloadsTab, {
    spaceId: 'space-1',
    roomId: 'room-1',
    actorDeviceId: IDENTITY.deviceId,
    spaceMembers: SPACE.members,
  } as never);
}

/**
 * Zustand fuer die beiden Download-Faelle: ein Haus MIT eigenem Speicher (ohne
 * ihn ist der Anlege-Knopf gesperrt — wir legen nichts bei uns ab) und ein
 * Eintrag im Raum, an dem das Punkte-Menue haengt. Der Eintrag traegt bewusst
 * KEIN Siegel: das ist der Zustand, in dem der Oeffentlich-Dialog seine dritte
 * Hinweisbox zeigt.
 */
function seedDownloads(): void {
  localStorage.setItem('aregoland_spaces', JSON.stringify([{
    ...SPACE,
    attachmentCloudFolder: { folderId: 'folder-1', providers: [{ position: 0, provider: 'custom-s3' }] },
  }]));
  localStorage.setItem('aregoland_space_index_downloads', JSON.stringify([{
    spaceId: 'space-1',
    id: 'scdl-audit-1',
    updatedAt: '2026-03-01T09:00:00.000Z',
    roomId: 'room-1',
    title: 'Aregoland für Windows',
    description: 'Das Programm zum Installieren.',
    version: '1.4.2',
    fileName: 'aregoland-setup.exe',
    mimeType: 'application/octet-stream',
    sizeBytes: 48_312_704,
    contentHash: 'a'.repeat(64),
    storageProvider: 'custom-s3',
    storageKey: 'space-downloads/space-1/scdl-audit-1',
    access: 'open',
    entryKeyId: null,
    publicListed: false,
    createdByDeviceId: 'AL-TEST-SELBST-0001',
    createdAt: '2026-03-01T09:00:00.000Z',
  }]));
}

/**
 * Every tile state on every one of the eight house tones (0.1.27).
 *
 * `haus/liste` only ever shows what its seed produces — one state. The
 * subscription states cannot be produced there at all while
 * `PAY_ENFORCEMENT_ENABLED` is off, and a run that never produces a state does
 * not guard it (**S12**). So the tile's state part is mounted directly: the
 * same component the list uses, on the same solid surface, in the same ink the
 * list falls back to without a chosen colour. The state kinds come from the
 * table itself, so a new state is measured without anyone adding it here.
 */
function tileStates() {
  const kinds = Object.keys(SPACE_TILE_STATES) as SpaceTileStateKind[];
  return React.createElement(
    'div',
    { className: 'grid gap-2 p-3' },
    PALETTE_TONES.flatMap(tone => kinds.map(kind =>
      React.createElement(
        'div',
        { key: `${tone}-${kind}`, className: `rounded-2xl border border-line ${PALETTE_SOLID_CLASS[tone]}` },
        // A button like the list's tile — the tile IS a control, and a case
        // without one counts as empty.
        React.createElement(
          'button',
          { type: 'button', className: 'w-full text-start min-w-0 flex flex-col p-3' },
          React.createElement(
            'h3',
            { className: 'text-base font-bold truncate flex items-center gap-1.5 text-white' },
            `Haus ${tone}`,
            React.createElement(SpaceTileStateIcon, { kind, inkMutedClass: 'text-white' }),
          ),
          React.createElement(SpaceTileStateLabel, { kind, inkMutedClass: 'text-white' }),
        ),
      ),
    )),
  );
}

export const CASES: AuditCases = {
  // ── Ansichten ─────────────────────────────────────────────────────────────
  /**
   * Die Haus-LISTE — der Schirm vor jedem Haus. Bis 1172 stand davon nichts in
   * einer Messung, obwohl es der Einstieg des ganzen Moduls ist.
   */
  'haus/liste': {
    deck: '916',
    modus: 'ansicht',
    render: () => spacesScreen(),
  },
  /**
   * Der Leer-Zustand: ein Konto ohne Haus. Ganz andere Oberflaeche als die
   * volle Liste — Hinweis und die beiden Einstiegs-Knoepfe.
   */
  'haus/liste-leer': {
    deck: '916',
    modus: 'ansicht',
    render: () => spacesScreen(),
    seed: () => {
      localStorage.setItem('aregoland_spaces', '[]');
    },
  },
  /** Every state of a house tile, on all eight tones — see `tileStates`. */
  'haus/kachel-zustaende': {
    deck: '1795',
    modus: 'ansicht',
    render: () => tileStates(),
  },
  /**
   * Die dreizehn Reiter EINES Hauses. Jeder ist ein eigener Schirm mit eigener
   * Liste; zusammen sind sie der groesste Teil der Oberflaeche des Moduls, und
   * keiner davon war je vermessen — die vierunddreissig Portal-Faelle messen
   * alle nur, was UEBER einem Reiter liegt.
   */
  /** Die Uebersicht — der Reiter, auf dem der Schirm aufschlaegt. */
  'haus/reiter-overview': {
    deck: '916',
    modus: 'ansicht',
    render: () => spacesScreen({ spaceId: 'space-1', tab: 'overview' }),
  },
  /** Die Neuigkeiten des Hauses. */
  'haus/reiter-news': {
    deck: '916',
    modus: 'ansicht',
    render: () => spacesScreen({ spaceId: 'space-1', tab: 'news' }),
  },
  /** Die Kanal-Liste mit dem Kanal-Kopf. */
  'haus/reiter-chats': {
    deck: '916',
    modus: 'ansicht',
    render: () => spacesScreen({ spaceId: 'space-1', tab: 'chats' }),
  },
  /** Aufgaben des Hauses samt Vorlagen-Bereich. */
  'haus/reiter-tasks': {
    deck: '916',
    modus: 'ansicht',
    render: () => spacesScreen({ spaceId: 'space-1', tab: 'tasks' }),
  },
  /** Termine des Hauses. */
  'haus/reiter-events': {
    deck: '916',
    modus: 'ansicht',
    render: () => spacesScreen({ spaceId: 'space-1', tab: 'events' }),
  },
  /** Die Mitglieder-Liste — der Grund-Bestand bringt drei mit, in drei Rollen. */
  'haus/reiter-members': {
    deck: '916',
    modus: 'ansicht',
    render: () => spacesScreen({ spaceId: 'space-1', tab: 'members' }),
  },
  /** Die Einstellungs-Seite des Hauses (Struktur A, 0.1.5). */
  'haus/reiter-settings': {
    deck: '916',
    modus: 'ansicht',
    render: () => spacesScreen({ spaceId: 'space-1', tab: 'settings' }),
  },
  /** Der Welt-Bereich des Hauses. */
  'haus/reiter-world': {
    deck: '916',
    modus: 'ansicht',
    render: () => spacesScreen({ spaceId: 'space-1', tab: 'world' }),
  },
  /** Die eigenen Raeume. */
  'haus/reiter-myrooms': {
    deck: '916',
    modus: 'ansicht',
    render: () => spacesScreen({ spaceId: 'space-1', tab: 'myRooms' }),
  },
  /** Die Status-Ansicht mit ihren Filtern. */
  'haus/reiter-status': {
    deck: '916',
    modus: 'ansicht',
    render: () => spacesScreen({ spaceId: 'space-1', tab: 'status' }),
  },
  /** Der Stundenplan mit seinem Raster. */
  'haus/reiter-timetable': {
    deck: '916',
    modus: 'ansicht',
    render: () => spacesScreen({ spaceId: 'space-1', tab: 'timetable' }),
  },
  /** Die Meldungen — nur fuer die Leitung sichtbar. */
  'haus/reiter-reports': {
    deck: '916',
    modus: 'ansicht',
    render: () => spacesScreen({ spaceId: 'space-1', tab: 'reports' }),
  },
  /** Das Organigramm mit Rollen und Mitgliedern. */
  'haus/reiter-organigram': {
    deck: '916',
    modus: 'ansicht',
    render: () => spacesScreen({ spaceId: 'space-1', tab: 'organigram' }),
  },

  // ── Portal-Ebenen ─────────────────────────────────────────────────────────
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
        canWrite: true,
        canDelete: true,
        isFounder: true,
        spaceMembers: SPACE.members,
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

  // ── Die vier Dialoge im SpacesScreen selbst ──

  'haus/rollen-verwaltung': {
    deck: '911',
    // Einstellungen → Sektion „Rollen & Rechte" aufklappen → Mitglieder der
    // Rolle. Die Sektion ist gegatet (`canSeeSection`/`canManageRoles`); die
    // Test-Identitaet ist Gruenderin des Hauses und kommt darum durch.
    open: ['button:has-text("Rollen & Rechte")', 'button:has-text("Mitglieder verwalten")'],
    render: () => spacesScreen({ spaceId: 'space-1', tab: 'settings' }),
  },
  'haus/raum-loeschen': {
    deck: '911',
    // Chats → Raum aufschlagen → „Raum löschen". Stufe 1 der Sicherheitsabfrage.
    open: ['button:has-text("Wohnzimmer")', 'button:has-text("Raum löschen")'],
    render: () => spacesScreen({ spaceId: 'space-1', tab: 'chats' }),
    seed: () => localStorage.setItem('aregoland_spaces', JSON.stringify([SPACE_WITH_SUBROOM])),
  },
  'haus/raum-loeschen-doppelt': {
    deck: '911',
    // Wie oben, plus „Löschen" im Dialog — Stufe 2 „Bist du sicher?" mit dem
    // gruenen „Abbrechen" (Rolle `safe`, 0.1.8/3276) und der Unter-Raum-Zahl.
    open: ['button:has-text("Wohnzimmer")', 'button:has-text("Raum löschen")', '[role="alertdialog"] button:has-text("Löschen")'],
    render: () => spacesScreen({ spaceId: 'space-1', tab: 'chats' }),
    seed: () => localStorage.setItem('aregoland_spaces', JSON.stringify([SPACE_WITH_SUBROOM])),
  },
  'haus/buchungs-posteingang': {
    deck: '911',
    // Uebersicht → Vorlagen-Karte → „Anfragen". EXAKT auf den Text, nicht per
    // `has-text`: „Termin anfragen" auf derselben Karte enthaelt das Wort auch
    // und steht davor.
    open: ['button:has(span:text-is("Anfragen"))'],
    render: () => spacesScreen({ spaceId: 'space-1' }),
    seed: seedBooking,
  },
  'haus/buchungs-slot-zuweisen': {
    deck: '911',
    // Der Zuweisungs-Zweig im Posteingang: erst die Anfrage annehmen, dann
    // steht die Slot-Liste mit ihren eigenen Knoepfen im selben Blatt.
    open: ['button:has(span:text-is("Anfragen"))', 'button:has-text("Annehmen")'],
    render: () => spacesScreen({ spaceId: 'space-1' }),
    seed: seedBooking,
  },
  'haus/vorlage-bearbeiten': {
    deck: '911',
    // Symbol-Knopf ohne Text — nur ueber `aria-label` zu treffen.
    open: ['[aria-label="Vorlage bearbeiten"]'],
    render: () => spacesScreen({ spaceId: 'space-1' }),
    seed: seedBooking,
  },
  'haus/vorlage-loeschen': {
    deck: '911',
    open: ['[aria-label="Vorlage löschen"]'],
    render: () => spacesScreen({ spaceId: 'space-1' }),
    seed: seedBooking,
  },
  'haus/organigramm-mitglied': {
    deck: '911',
    // Organigramm → „Bearbeiten" → am Raum-Knoten „Mitglied zuweisen". Die
    // beiden Organigramm-Blaetter sind die Tastatur-Alternative zum Ziehen mit
    // der Maus; ohne den Bearbeiten-Modus stehen ihre Ausloeser gar nicht da.
    open: ['button:has-text("Bearbeiten")', 'button:has-text("Mitglied zuweisen")'],
    render: () => spacesScreen({ spaceId: 'space-1', tab: 'organigram' }),
  },
  'haus/organigramm-rolle': {
    deck: '911',
    open: ['button:has-text("Bearbeiten")', '[aria-label^="Rolle von"]'],
    render: () => spacesScreen({ spaceId: 'space-1', tab: 'organigram' }),
  },
  'haus/schulferien': {
    deck: '911',
    // Stundenplan → „Ferien & Schließtage" → Plus. Symbol-Knopf ohne Text.
    open: ['[aria-label="Eintrag hinzufügen"]'],
    render: () => spacesScreen({ spaceId: 'space-1', tab: 'timetable' }),
  },
  'haus/status-filter': {
    deck: '911',
    // Der Status-Filter ueber der Abwesenheits-Liste. Der Auswahl-Pfad oeffnet
    // das Feld (0.1.32), damit auch die aufgeklappte Liste gemessen wird — sie
    // haengt per Portal am Dokument-Rumpf, nicht am Reiter.
    open: ['#absence-filter'],
    render: () => spacesScreen({ spaceId: 'space-1', tab: 'status' }),
  },

  // ── Die frueheren Eigenbau-Ueberlagerungen ──
  // Sie lagen als `motion.div` mit `fixed inset-0` da, ohne Dialog-Rolle, und
  // waren fuer den Pruefer darum GAR NICHT vorhanden — eine Luecke, die sich
  // nicht meldet. Jetzt liegen sie auf `AdaptiveSheet` und werden gemessen.

  'haus/abwesenheit': {
    deck: '911',
    open: ['button:has-text("Abwesenheit melden")'],
    render: () => spacesScreen({ spaceId: 'space-1' }),
  },
  'haus/termine-anlegen': {
    deck: '911',
    open: ['button:has-text("Termine anlegen")'],
    render: () => spacesScreen({ spaceId: 'space-1' }),
  },
  'haus/termine-anlegen-schritt2': {
    deck: '911',
    // Der Assistent hat vier Schritte; gemessen wurde bisher nur der erste.
    // „Weiter" bleibt gesperrt, solange kein Name dasteht — darum der
    // `fill`-Schritt.
    open: [
      'button:has-text("Termine anlegen")',
      // Ueber die Ebene, nicht ueber den Namen: das Feld traegt seine
      // Beschriftung als `<label htmlFor>`, ein CSS-Pfad auf `aria-label`
      // findet es darum nie. Der erste `input` des Dialogs IST der Name.
      { fill: '[role="dialog"] input', text: 'Elternabend' },
      'button:has-text("Weiter")',
      'button:has-text("Weiter")',
    ],
    render: () => spacesScreen({ spaceId: 'space-1' }),
  },
  'haus/slot-buchen': {
    deck: '911',
    open: ['button:has-text("Slot buchen")'],
    render: () => spacesScreen({ spaceId: 'space-1' }),
    seed: seedBooking,
  },
  'haus/termin-anfragen': {
    deck: '911',
    // Nur bei einer Vorlage mit flexiblen Zeiten — der Knopf steht sonst nicht da.
    open: ['button:has-text("Termin anfragen")'],
    render: () => spacesScreen({ spaceId: 'space-1' }),
    seed: seedBooking,
  },
  'haus/stundenplan-eintrag': {
    deck: '911',
    open: ['[aria-label="Stunde hinzufügen"]'],
    render: () => spacesScreen({ spaceId: 'space-1', tab: 'timetable' }),
  },
  'haus/raum-erstellen': {
    deck: '911',
    open: ['button:has-text("Raum im Haus erstellen")'],
    render: () => spacesScreen({ spaceId: 'space-1', tab: 'chats' }),
  },
  'haus/melden': {
    deck: '911',
    // Mitglieder → Mitglied aufklappen → „Mitglied melden".
    open: ['button:has-text("Anna Bergmann")', 'button:has-text("Mitglied melden")'],
    render: () => spacesScreen({ spaceId: 'space-1', tab: 'members' }),
  },
  'haus/soft-block-hinweis': {
    deck: '911',
    // Meldungen → „Soft-Block setzen". Der Bagatell-Hinweis steht VOR dem Blatt
    // und fragt, ob ueberhaupt ein Verstoss vorliegt.
    open: ['button:has-text("Soft-Block setzen")'],
    render: () => spacesScreen({ spaceId: 'space-1', tab: 'reports' }),
    seed: () => localStorage.setItem('aregoland_spaces', JSON.stringify([SPACE_WITH_REPORT])),
  },
  'haus/soft-block-blatt': {
    deck: '911',
    open: ['button:has-text("Soft-Block setzen")', 'button:has-text("Weiter")'],
    render: () => spacesScreen({ spaceId: 'space-1', tab: 'reports' }),
    seed: () => localStorage.setItem('aregoland_spaces', JSON.stringify([SPACE_WITH_REPORT])),
  },
  'haus/bann-hinweis': {
    deck: '911',
    open: ['button:has-text("Haus-Sperre")'],
    render: () => spacesScreen({ spaceId: 'space-1', tab: 'reports' }),
    seed: () => localStorage.setItem('aregoland_spaces', JSON.stringify([SPACE_WITH_REPORT])),
  },
  'haus/bann-blatt': {
    deck: '911',
    open: ['button:has-text("Haus-Sperre")', 'button:has-text("Ja, weiter")'],
    render: () => spacesScreen({ spaceId: 'space-1', tab: 'reports' }),
    seed: () => localStorage.setItem('aregoland_spaces', JSON.stringify([SPACE_WITH_REPORT])),
  },
  'haus/webseite': {
    deck: '911',
    // Einstellungen → „Webseite" (3400cx: an der Stelle der früheren
    // „Öffentliche URL"; die Seite liegt auf einem Knoten des Hauses). Die
    // Sektion klappt in der Seite auf, kein Dialog — darum gemessen wie eine
    // Ansicht (3400dr: als Portal-Fall fand die Messung keine Wurzel).
    modus: 'ansicht',
    open: ['button:has-text("Webseite")'],
    render: () => spacesScreen({ spaceId: 'space-1', tab: 'settings' }),
    seed: () => localStorage.setItem('aregoland_spaces', JSON.stringify([SPACE_PUBLIC])),
  },
  'haus/knoten-hinzufuegen': {
    deck: '911',
    open: ['button:has-text("Knoten")', '[aria-label="Neuen Knoten hinzufügen"]'],
    render: () => spacesScreen({ spaceId: 'space-1', tab: 'settings' }),
  },
  'haus/kanal-ohne-zugang': {
    deck: '911',
    // Einstellungen → „Chats verwalten" → Formular → Namen TIPPEN → anlegen.
    //
    // Zwei Dinge machen diesen Fall besonders: der Anlege-Knopf ist gesperrt,
    // solange kein Name dasteht (darum der `fill`-Schritt), und der Dialog kommt
    // nur, weil das Formular von sich aus auf „nur Gast" steht — die
    // Gruenderin sperrt sich damit selbst aus, und genau davor warnt er.
    open: [
      'button:has-text("Chats verwalten")',
      'button:has-text("Chat erstellen")',
      { fill: '[aria-label="Chat-Name eingeben"]', text: 'Nur für Gäste' },
      'button:has-text("Chat erstellen")',
    ],
    render: () => spacesScreen({ spaceId: 'space-1', tab: 'settings' }),
  },
  'haus/download-einstellen': {
    deck: '1143',
    // Der Einstell-Dialog des Download-Bereichs (6.94). Der Anlege-Knopf ist
    // gesperrt, solange das Haus KEINEN eigenen Speicher hat — darum der Seed
    // mit `attachmentCloudFolder`; ohne ihn gaebe es keinen Dialog zu messen.
    open: ['button:has-text("Datei einstellen")'],
    render: () => downloadsTab(),
    seed: seedDownloads,
  },
  'haus/download-gebunden': {
    deck: '1081',
    // Derselbe Einstell-Dialog, aber mit der Sorte GEBUNDEN gewaehlt — dann
    // stehen darunter die beiden Kaesten, die sagen, was der Schutz haelt und wo
    // er aufhoert (1081d). Sie erscheinen nur in diesem Zustand, waeren im Fall
    // darueber also ungemessen.
    // CSS-Selektor, kein `text=` — der Schritt-Selektor wird in eine CSS-Abfrage
    // gesteckt. Die Vorgabe ist „offen", also ist die NICHT gewaehlte Sorte
    // genau die gesuchte.
    open: ['button:has-text("Datei einstellen")', '[role="radio"][aria-checked="false"]'],
    render: () => downloadsTab(),
    seed: seedDownloads,
  },
  'haus/download-oeffentlich': {
    deck: '1143',
    // Der Schalter fuer die oeffentliche Seite — der Dialog, an dem steht, was
    // er bedeutet, BEVOR er umgelegt wird. Weg: Punkte-Menue am Eintrag, dann
    // der Menuepunkt. Der Bestaetigen-Knopf ist hier gesperrt (der geseedete
    // Eintrag traegt kein Siegel), und genau der dritte Hinweis dazu ist Teil
    // dessen, was gemessen wird.
    open: ['button:has(> .sr-only:text-is("Mehr zu Aregoland für Windows"))', 'button:has-text("Auf die öffentliche Seite")'],
    render: () => downloadsTab(),
    seed: seedDownloads,
  },
  'haus/download-ansehen': {
    deck: '1081',
    // Der Betrachter fuer einen GEBUNDENEN Inhalt (6.95) — die einzige Stelle,
    // an der sein Klartext sichtbar wird. Direkt gemountet: der Weg dorthin
    // fuehrt sonst ueber Berechtigung, Haus-Speicher und die gebundene Ablage,
    // und gemessen werden soll die Flaeche, nicht die Kette davor.
    //
    // Gezeigt wird der Fall, den die App NICHT selbst anzeigen kann (ein
    // Installer). Genau der traegt den ehrlichen Satz statt eines leeren
    // Fensters — und er ist deterministisch: kein Bild, kein Film, nichts, was
    // je nach Messrechner anders geladen wird.
    render: () =>
      React.createElement(BoundDownloadViewer, {
        content: {
          url: 'blob:aregoland-audit/1',
          mimeType: 'application/octet-stream',
          fileName: 'spiel.bin',
          sizeBytes: 48_312_704,
          fromDevice: true,
          release: NOOP,
        },
        title: 'Aregoland-Spiel',
        onClose: NOOP,
      } as never),
  },
};

export const { mountCase, caseTrigger, caseModus, caseIds, unmountCase } = makeCaseApi(CASES);
