/**
 * Faelle fuer `task-color-none.spec.ts` — die Farb-Wahl im ECHTEN
 * Aufgaben-Editor (5.40, 2847).
 *
 * Der Grund-Bestand kommt aus `ui-standard-audit.base.ts`; hier steht nur, was
 * den Fall ausmacht: ob die Aufgabe neu ist oder schon eine Farbe traegt.
 */
import React from 'react';

import TaskEditorModal from '@/app/components/TaskEditorModal';

import { makeCaseApi, IDENTITY, NOOP, TASK, type AuditCase, type AuditCases } from './ui-standard-audit.base';
import { whenCards } from '@/app/lib/core/app-core';

// 3897a: Settings → Alltag runs in the core's cards module; the real screen waits for it too.
await whenCards();

function editor(initial: unknown, onSave: (patch: unknown) => void = NOOP, more: Record<string, unknown> = {}): AuditCase {
  return {
    deck: '2847',
    render: () =>
      React.createElement(TaskEditorModal, {
        initial,
        lists: [],
        myDeviceId: IDENTITY.deviceId,
        contacts: [],
        samePerson: (a: string, b: string) => a === b,
        allTasks: [],
        onSave,
        onClose: NOOP,
        ...more,
      } as never),
  };
}

/** What a case hands on, kept for the spec (`window.<name>`). */
const keep = (name: string) => (patch: unknown) => {
  const w = window as unknown as Record<string, unknown[] | undefined>;
  (w[name] ??= []).push(patch);
};

/** 4894: ten contacts — the opened list carries „Name suchen". */
const TEN = ['Karin', 'Emma', 'Mia', 'Kai', 'Lena', 'Tom', 'Ben', 'Ida', 'Ole', 'Pia'].map((name, i) => ({
  deviceId: `c${i}c${i}c${i}c${i}c${i}c${i}c${i}c${i}`.slice(0, 16),
  displayName: name,
}));

/** 4894: the blocker list — three tasks to wait for. */
const SOURCES = ['Milch kaufen', 'Müll rausbringen', 'Fenster putzen'].map((title, i) => ({
  ...TASK, id: `src-${i}`, title,
}));

const CASES: AuditCases = {
  /** Neue Aufgabe — noch keine Farbe. */
  neu: editor(undefined),
  /** Bestehende Aufgabe mit Farbe. */
  gruen: editor({ ...TASK, color: 'green' }),
  /** Neue Aufgabe, die festhält, was sie an `onSave` gibt (4390). */
  merkt: editor(undefined, (patch) => {
    const w = window as unknown as { taskSaved?: unknown[] };
    (w.taskSaved ??= []).push(patch);
  }),
  /** 4894: a new task in Alltag with ten contacts — only me chosen. */
  leute: editor(undefined, keep('taskSaved'), { contacts: TEN }),
  /** 4894: „Aufgabe bearbeiten" with Löschen · Duplizieren · Speichern, and tasks to wait for. */
  kopie: editor({ ...TASK, reminders: [{ atMinutes: 540 }, { atMinutes: 1080, leadDays: 1 }] }, keep('taskSaved'), {
    onSaveAsNew: keep('taskCopied'),
    onDelete: NOOP,
    allTasks: SOURCES,
  }),
};

export const { mountCase, caseTrigger, caseIds, unmountCase } = makeCaseApi(CASES);
