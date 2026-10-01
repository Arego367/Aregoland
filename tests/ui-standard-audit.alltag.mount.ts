/**
 * Faelle des UI-Standard-Pruefers — Bereich ALLTAG (Modul-Deckblatt 912).
 *
 * Zwei Sorten in EINER Datei (Doku 0.1.8):
 *   - `modus: 'ansicht'` — der Schirm selbst, ueber den Einhaeng-Punkt gemessen.
 *   - `modus: 'portal'` (Standard) — die ECHTEN Dialoge, Blaetter und Menues,
 *     ueber `open` aufgeklappt.
 *
 * Beides je mit einem vorbereiteten Zustand, der die Oberflaeche fuellt (leere
 * Listen messen nichts). Der Grund-Bestand kommt aus `ui-standard-audit.base.ts`
 * — hier steht nur, was DIESEN Bereich betrifft. Ablauf und Regeln:
 * `ui-standard-audit.suite.ts`.
 */
import React from 'react';

import TaskEditorModal from '@/app/components/TaskEditorModal';
import TaskListEditorModal from '@/app/components/TaskListEditorModal';
import IcsExportModal from '@/app/components/IcsExportModal';
import IcsImportModal from '@/app/components/IcsImportModal';
import CookbookManager from '@/app/components/CookbookManager';
import ShoppingListManager from '@/app/components/ShoppingListManager';
import SlotRequestForm from '@/app/components/SlotRequestForm';
import SlotPickerModal from '@/app/components/SlotPickerModal';
import WeekPlanDialog from '@/app/components/WeekPlanDialog';
import CalendarScreen from '@/app/components/CalendarScreen';
import { TaskApprovalReportDialog, TaskApprovalDecideDialog } from '@/app/components/TaskApprovalDialogs';

import { makeCaseApi, CONTACTS, IDENTITY, NAV, NOOP, TASK, heute, type AuditCases } from './ui-standard-audit.base';

const TASK_LIST = {
  id: 'list-1',
  title: 'Einkaufen',
  items: [],
  createdAt: '2026-03-01T09:00:00.000Z',
  updatedAt: '2026-03-01T09:00:00.000Z',
  invitedMembers: [{ deviceId: 'AL-TEST-ANNA-0002', displayName: 'Anna Bergmann', addedAt: '2026-03-01T09:00:00.000Z' }],
};

/**
 * Ein Termin heute, damit die drei Kalender-Ansichten nicht leer stehen.
 *
 * Der Grund-Bestand bringt eine faellige Aufgabe mit, aber keinen Termin — die
 * Monats- und die Tage-Ansicht zeigen aber genau Termine. Ohne diesen Eintrag
 * maesse ein Fall dort ein leeres Raster.
 */
function seedTermin(): void {
  const tag = heute();
  localStorage.setItem(
    'aregoland_events',
    JSON.stringify([
      {
        id: 'event-1',
        title: 'Zahnarzt',
        date: tag,
        startTime: '10:00',
        endTime: '10:45',
        location: 'Hauptstrasse 5',
        description: 'Kontrolle, bitte Karte mitnehmen.',
        color: 'blue',
        createdAt: '2026-03-01T09:00:00.000Z',
        updatedAt: '2026-03-01T09:00:00.000Z',
      },
      {
        id: 'event-2',
        title: 'Chor',
        date: tag,
        startTime: '19:30',
        endTime: '21:00',
        color: 'violet',
        createdAt: '2026-03-01T09:00:00.000Z',
        updatedAt: '2026-03-01T09:00:00.000Z',
      },
    ]),
  );
}

/**
 * „Are these two device ids the same person?" — required by both editors since
 * 1967b. Every test contact here is ONE device, so the answer is plain equality.
 * The cases pass their props `as never`, so a missing required prop is no
 * compile error: without this the list editor died on its first call and both
 * list cases measured nothing (2176c, found again at 2729q).
 */
const SAME_PERSON = (a: string, b: string): boolean => a === b;

export const CASES: AuditCases = {
  // ── Ansichten ─────────────────────────────────────────────────────────────
  /**
   * Die Alltag-Ansicht — der Schirm, wie er aufschlaegt. Werkzeug-Leiste,
   * Aufgaben-Karte, Termin-Karte, die Zeilen darin. Bis 1172 stand davon nichts
   * in einer Messung: die vierzehn Portal-Faelle messen alle nur, was UEBER dem
   * Schirm liegt.
   */
  'alltag/tages-ansicht': {
    deck: '912',
    modus: 'ansicht',
    render: () => React.createElement(CalendarScreen, NAV as never),
    seed: seedTermin,
  },
  /**
   * Die Monats-Ansicht: das Raster mit den Tages-Zellen und den Punkten darin.
   * Ganz andere Oberflaeche als die Alltag-Liste — enge Zellen, kleine Schrift,
   * genau die Stelle, an der Kontrast und Tap-Ziel knapp werden.
   */
  'alltag/monats-ansicht': {
    deck: '912',
    modus: 'ansicht',
    open: ['[role="tab"]:has-text("Monat")'],
    render: () => React.createElement(CalendarScreen, NAV as never),
    seed: seedTermin,
  },
  /**
   * Die Tage-Ansicht: die Spalten-Ansicht mit der Stunden-Achse.
   */
  'alltag/tage-ansicht': {
    deck: '912',
    modus: 'ansicht',
    open: ['[role="tab"]:has-text("Tage")'],
    render: () => React.createElement(CalendarScreen, NAV as never),
    seed: seedTermin,
  },
  /**
   * Der Leer-Zustand: ein Tag ohne Termin und ohne Aufgabe. Eigener Fall, weil
   * dort Hinweis-Texte und Anlege-Knoepfe stehen, die der volle Schirm verdeckt.
   */
  'alltag/leer': {
    deck: '912',
    modus: 'ansicht',
    render: () => React.createElement(CalendarScreen, NAV as never),
    seed: () => {
      localStorage.setItem('aregoland_tasks', '[]');
      localStorage.removeItem('aregoland_events');
    },
  },

  // ── Portal-Ebenen ─────────────────────────────────────────────────────────
  'alltag/aufgaben-editor': {
    deck: '912',
    render: () =>
      React.createElement(TaskEditorModal, {
        initial: TASK,
        lists: [TASK_LIST],
        myDeviceId: IDENTITY.deviceId,
        contacts: CONTACTS.map((c) => ({ deviceId: c.deviceId, displayName: c.displayName })),
        samePerson: SAME_PERSON,
        allTasks: [TASK],
        // Die beiden Anlege-Knoepfe neben Zeitblock- und Listen-Feld
        // (Support #103) — ohne die Callbacks blendet der Editor sie aus, und
        // der Pruefstand haette sie nie gemessen.
        onCreateTaskList: () => undefined,
        onCreateTimeBlock: NOOP,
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
        samePerson: SAME_PERSON,
        onSave: NOOP,
        onDelete: NOOP,
        onClose: NOOP,
      } as never),
  },
  // Der Mitglieder-Waehler klappt erst auf Druck auf. Ohne diesen Fall wurde er
  // NIE gemessen — der Fall darueber steht mit zugeklapptem Waehler da. Genau
  // dort sass die zu kleine Zeile (`p-2`, unter 44 px) samt Waehl-Zustand in
  // Warn-Amber, bis die Mehrfachauswahl (0.1.38) den Eigenbau abloeste.
  'alltag/listen-mitglieder': {
    deck: '912',
    open: ['button:has-text("Einladen")'],
    render: () =>
      React.createElement(TaskListEditorModal, {
        initial: TASK_LIST,
        myDeviceId: IDENTITY.deviceId,
        contacts: CONTACTS.map((c) => ({ deviceId: c.deviceId, displayName: c.displayName })),
        samePerson: SAME_PERSON,
        onSave: NOOP,
        onDelete: NOOP,
        onClose: NOOP,
      } as never),
  },
  'alltag/kalender-ausfuhr': {
    deck: '912',
    render: () => React.createElement(IcsExportModal, { onClose: NOOP } as never),
  },
  // Die Ablege-Flaeche der ICS-Einfuhr — die einzige Stelle mit
  // `form="drop"` am Anlege-Knopf (0.1.49). Sie traegt zwei Textzeilen auf
  // einer getoenten Flaeche; ob die zweite Zeile den Kontrast noch haelt, sieht
  // man nur am gerenderten Blatt.
  'alltag/kalender-einfuhr': {
    deck: '912',
    render: () => React.createElement(IcsImportModal, { onImport: NOOP, onClose: NOOP } as never),
  },
  // Kochbuch und Einkaufsliste tragen den Anlege-Knopf in seiner kleinen Form
  // (Zutat anhaengen) und als Chip zwischen Namens-Chips (Teilen).
  'alltag/kochbuch': {
    deck: '912',
    open: ['button:has-text("Rezept")'],
    render: () => React.createElement(CookbookManager, { onClose: NOOP } as never),
  },
  'alltag/einkaufsliste': {
    deck: '912',
    render: () => React.createElement(ShoppingListManager, { onClose: NOOP } as never),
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
  'alltag/neuer-termin': {
    deck: '912',
    open: ['button:has-text("Neuer Termin")'],
    render: () => React.createElement(CalendarScreen, NAV as never),
  },
  /**
   * Das Halte-Menue an einer Aufgaben-Zeile der Tages-Ansicht (Schlummern:
   * morgen / Wochenende / naechste Woche).
   *
   * Der ganze Kalender-Schirm, nicht nur die Zeile: das Menue haengt an einer
   * Zeile, die die Tages-Ansicht erst aus dem Bestand baut — einzeln
   * hingestellt gaebe es sie gar nicht. Der Schirm schlaegt von sich aus im
   * Alltag auf, ein Reiter-Wechsel ist nicht noetig, und die Aufgaben-Karte
   * steht offen (`loadDayCollapseDefault()` liefert ohne Einstellung „open").
   *
   * GEHALTEN, nicht geklickt: das Halte-Menue (0.1.33) horcht auf einen Finger,
   * der liegen bleibt — ein Klick oeffnet es nie (siehe `halten()` in der Suite).
   * Gehalten wird der Titel-Knopf der Zeile; er liegt IM Ausloeser, das
   * Druck-Ereignis steigt von dort zu ihm auf.
   */
  'alltag/aufgabe-halte-menue': {
    deck: '912',
    open: [{ hold: 'button[aria-label="Aufgabe öffnen"]' }],
    render: () => React.createElement(CalendarScreen, NAV as never),
  },
};

export const { mountCase, caseTrigger, caseModus, caseIds, unmountCase } = makeCaseApi(CASES);
