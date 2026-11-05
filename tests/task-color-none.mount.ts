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

function editor(initial: unknown, onSave: (patch: unknown) => void = NOOP): AuditCase {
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
      } as never),
  };
}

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
};

export const { mountCase, caseTrigger, caseIds, unmountCase } = makeCaseApi(CASES);
