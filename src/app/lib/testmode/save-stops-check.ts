/**
 * 7143 (cards 5.4, 5.5, 5.39, 0.1.64) — a save that stops at a field shows that
 * field. The real appointment form and task page, in a low window, scrolled to
 * their end, and the fixed main button pressed: `missing`: date and time are
 * missing — the date, the first of the two, is seen with its sentence, again on
 * a second press. `series`: the wrong „bis" of the repetition stood red before
 * the press — it is seen. `task`: the same in the closed card „Weitere
 * Angaben" — the card opens and the field is seen. `leave`: the person scrolls
 * right after the press — the page stays where they are. Made-up entries;
 * nothing stored or sent.
 */
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { whenCards } from '@/app/lib/core/app-core';
import { probeRoot } from '@/app/lib/testmode/probe-root';

export type SaveStopsStep = 'missing' | 'series' | 'task' | 'leave';

const pause = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));
const nothing = () => {};

export async function checkSaveStops(step: SaveStopsStep, signal: AbortSignal): Promise<void> {
  await whenCards();
  const { EventFormModal } = await import('@/app/components/CalendarScreen');
  const { default: TaskEditorModal } = await import('@/app/components/TaskEditorModal');
  type EventInitial = Parameters<typeof EventFormModal>[0]['initial'];
  type TaskInitial = Parameters<typeof TaskEditorModal>[0]['initial'];
  let saved = 0;
  const onSave = () => { saved += 1; };
  const event = {
    id: 'tm-save-stops-7143', title: 'Testlauf', duration: '1h', reminder: 'none', color: 'blue',
    ...(step === 'missing'
      ? { date: '', startTime: '' }
      : { date: '2026-12-07', startTime: '15:30', rrule: 'FREQ=DAILY;UNTIL=20261201' }),
  } as unknown as EventInitial;
  const task = {
    id: 'tm-save-stops-7143', title: 'Testlauf', dueDate: '2026-12-07', recurrence: 'FREQ=DAILY;UNTIL=20261201', completedDates: [],
  } as unknown as TaskInitial;

  const { root, done } = probeRoot(signal);
  try {
    flushSync(() => root.render(step === 'task'
      ? createElement(TaskEditorModal, { initial: task, lists: [], onSave, onClose: nothing } as unknown as Parameters<typeof TaskEditorModal>[0])
      : createElement(EventFormModal, { initial: event, defaultDate: '2026-12-07', onSave, onClose: nothing } as unknown as Parameters<typeof EventFormModal>[0])));
    // A page of its own on the body: hidden before anybody sees it, and low.
    const page = document.querySelector<HTMLElement>(step === 'task' ? '[data-task-page]' : '[data-event-form-page]');
    if (!page) throw new Error('die Seite ist nicht aufgegangen');
    page.style.visibility = 'hidden';
    page.style.bottom = 'auto';
    page.style.height = '420px';
    const list = page.querySelector<HTMLElement>('.overflow-y-auto');
    const save = [...page.querySelectorAll<HTMLButtonElement>('button')].pop();
    if (!list || !save || list.contains(save)) throw new Error('der Aufbau stimmt nicht: der Knopf steht nicht fest unter der Liste');
    await pause(100);
    signal.throwIfAborted();
    const refusing = () => page.querySelector<HTMLElement>('input[aria-invalid="true"]');
    const seen = (el: Element) => {
      const box = el.getBoundingClientRect(); const room = list.getBoundingClientRect();
      return box.height > 0 && box.top >= room.top - 1 && box.bottom <= room.bottom + 1;
    };
    const toEnd = () => { list.scrollTop = list.scrollHeight; };
    const press = async (what: string) => {
      toEnd();
      const before = refusing();
      if (before && seen(before)) throw new Error(`${what}: der Aufbau stimmt nicht, das Feld ist schon vorher zu sehen`);
      save.click();
      await pause(900); // A closed card opens first.
      signal.throwIfAborted();
      const field = refusing();
      if (!field) throw new Error(`${what}: kein Feld steht rot da`);
      const line = (field.getAttribute('aria-describedby') ?? '').split(' ').map((id) => id && document.getElementById(id)).find(Boolean);
      if (!line) throw new Error(`${what}: der Grund steht nicht am Feld`);
      if (!seen(field)) throw new Error(`${what}: das Feld ist nicht zu sehen`);
      if (!seen(line)) throw new Error(`${what}: der Grund ist nicht zu sehen`);
    };

    if (step === 'leave') {
      toEnd();
      const before = list.scrollTop;
      save.click();
      list.dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
      await pause(300);
      if (Math.abs(list.scrollTop - before) > 1) throw new Error('nach dem eigenen Rollen springt die Seite');
    } else {
      if (step === 'task' && refusing()) throw new Error('der Aufbau stimmt nicht: „Weitere Angaben" ist schon offen');
      await press('nach dem Drücken');
      await press('nach dem zweiten Drücken');
      if (step === 'missing' && page.querySelectorAll('input[aria-invalid="true"]').length < 2) throw new Error('Datum und Uhrzeit stehen nicht beide rot da');
    }
    if (saved > 0) throw new Error('trotz des falschen Felds wurde gespeichert');
  } finally { done(); }
}
