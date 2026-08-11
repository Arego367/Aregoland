/**
 * Test-Helfer zu `calendar-overviews.spec.ts` — mountet die drei Gesamt-Listen
 * (5.65, `CalendarOverviews.tsx`) einzeln am echten Render, mit frisch geseedeten
 * Daten im localStorage. Liegt bewusst unter tests/ (nicht src/): der Dev-Server
 * liefert und transformiert es, in den Produktions-Build geht es nicht ein.
 *
 * Daten werden relativ zu `new Date()` gesetzt, damit „gestern/morgen" unabhängig
 * vom Lauf-Zeitpunkt vor bzw. hinter dem „jetzt"-Trenner landen.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import {
  EventsOverviewSheet,
  TasksOverviewSheet,
  ListsOverviewSheet,
} from '@/app/components/CalendarOverviews';
import type { CalendarEvent, Task } from '@/app/types';
import i18n from '@/i18n/i18n';

const TASKS_KEY = 'aregoland_tasks';
const TASK_LISTS_KEY = 'aregoland_task_lists';

function iso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function shiftDays(days: number): Date {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d;
}
function stamp(days: number): string {
  return `${iso(shiftDays(days))}T10:00:00.000Z`;
}

function host(): HTMLElement {
  document.getElementById('overview-host')?.remove();
  const h = document.createElement('div');
  h.id = 'overview-host';
  h.style.cssText = 'position:fixed;inset:0;z-index:9999;overflow:auto;';
  document.body.appendChild(h);
  return h;
}

const noop = () => {};

/** Aufgaben: eine erledigt (gestern) → oben; eine morgen fällig + eine ohne
 *  Datum → unten (offen, unter „jetzt"). */
export async function mountTasks(): Promise<void> {
  await i18n.changeLanguage('de'); // Card 0.31: ohne Wahl gibt es keine Sprachdatei
  const tasks: Task[] = [
    { id: 't-done', title: 'Erledigte Aufgabe', status: 'done', createdAt: stamp(-3), completedAt: stamp(-1) },
    { id: 't-future', title: 'Aufgabe morgen', status: 'open', createdAt: stamp(-1), dueDate: iso(shiftDays(1)) },
    { id: 't-nodate', title: 'Aufgabe ohne Datum', status: 'open', createdAt: stamp(-2) },
  ];
  localStorage.setItem(TASKS_KEY, JSON.stringify(tasks));
  localStorage.setItem(TASK_LISTS_KEY, JSON.stringify([]));
  createRoot(host()).render(
    React.createElement(TasksOverviewSheet, { onOpenTask: noop, onCreateTask: noop, onClose: noop }),
  );
  await new Promise((r) => setTimeout(r, 250));
}

/** Termine: einer gestern → oben, einer morgen → unten. Dazu eine zweijährliche
 *  Serie ab gestern: ihr nächstes Vorkommen liegt ~2 Jahre (>400 Tage) voraus —
 *  mit dem alten 400-Tage-Deckel fiel sie fälschlich in die Vergangenheit. */
export async function mountEvents(): Promise<void> {
  await i18n.changeLanguage('de'); // Card 0.31: ohne Wahl gibt es keine Sprachdatei
  const events: CalendarEvent[] = [
    { id: 'e-past', title: 'Termin gestern', date: iso(shiftDays(-1)), startTime: '09:00', duration: '1h', color: 'blue' },
    { id: 'e-future', title: 'Termin morgen', date: iso(shiftDays(1)), startTime: '14:00', duration: '1h', color: 'green' },
    { id: 'e-biennial', title: 'Termin in zwei Jahren', date: iso(shiftDays(-1)), startTime: '10:00', duration: '1h', color: 'purple', rrule: 'FREQ=YEARLY;INTERVAL=2' },
  ];
  createRoot(host()).render(
    React.createElement(EventsOverviewSheet, {
      events,
      onOpenEvent: noop,
      onCreateEvent: noop,
      onClose: noop,
    }),
  );
  await new Promise((r) => setTimeout(r, 250));
}

/** Listen: zwei Listen nach Erstellungsdatum, mit Items (aus Tasks per listId). */
export async function mountLists(): Promise<void> {
  await i18n.changeLanguage('de'); // Card 0.31: ohne Wahl gibt es keine Sprachdatei
  const lists = [
    { id: 'l-1', title: 'Einkaufen', createdAt: stamp(-5), updatedAt: stamp(-5) },
    { id: 'l-2', title: 'Urlaub packen', createdAt: stamp(-1), updatedAt: stamp(-1) },
  ];
  const tasks: Task[] = [
    { id: 'li-1', title: 'Milch', status: 'open', createdAt: stamp(-5), listId: 'l-1' },
    { id: 'li-2', title: 'Brot', status: 'done', createdAt: stamp(-5), listId: 'l-1', completedAt: stamp(-2) },
  ];
  localStorage.setItem(TASKS_KEY, JSON.stringify(tasks));
  localStorage.setItem(TASK_LISTS_KEY, JSON.stringify(lists));
  createRoot(host()).render(
    React.createElement(ListsOverviewSheet, { onOpenList: noop, onCreateList: noop, onClose: noop }),
  );
  await new Promise((r) => setTimeout(r, 250));
}
