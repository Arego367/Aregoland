/**
 * 4123 (card 11 11.31): the timetable area of a group, mounted alone on the
 * app's cards module — Fassung 2: three views per device, subjects as their
 * own thing, the time grid as a compact list, the week switching by itself.
 * The plan lies in a test group; the spec fixes the clock. Since 4234 the
 * harness also stands in for the KreisScreen's part: „Plan bearbeiten" and
 * „Stundenplan anlegen" open the page in place of the area, with a back
 * button where the screen's head has its arrow.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';
import GroupTimetableSection from '@/app/components/GroupTimetableSection';
import GroupTimetablePage, { type TimetablePageOpen } from '@/app/components/GroupTimetablePage';
import {
  TIMETABLE_EVENT,
  anchoredWeek,
  createTimetablePlan,
  heutigerTag,
  loadTimetablePlans,
  mondayOf,
  schoolDayOf,
  setTimetableFreeDay,
  showTimetablePlan,
  setTimetableLesson,
  setTimetableSubject,
  timetableCopyDraft,
  timetableView,
  type TimetablePlan,
} from '@/app/lib/group-timetable';

await whenCards();
// The stylesheet before the first render (layout is measured, see 2789).
await import('@/styles/index.css');
await document.fonts.ready;

export const GROUP = 'testlauf-4123';
/** 4938: the second group „Duplizieren" can go to. */
export const OTHER_GROUP = 'testlauf-4123-b';
const HOST = 'timetable-4123-host';
let root: Root | null = null;

function Harness({ canEdit }: { canEdit: boolean }) {
  const [plans, setPlans] = React.useState<TimetablePlan[]>(() => loadTimetablePlans(GROUP));
  React.useEffect(() => {
    const reload = () => setPlans(loadTimetablePlans(GROUP));
    window.addEventListener(TIMETABLE_EVENT, reload);
    return () => window.removeEventListener(TIMETABLE_EVENT, reload);
  }, []);
  const [page, setPage] = React.useState<TimetablePageOpen | null>(null);
  if (page) {
    const close = (created?: { id: string; groupId: string }) => {
      setPlans(loadTimetablePlans(GROUP));
      // 4938: after „Anlegen" the new plan's „Plan bearbeiten" (the harness
      // stays on its group; a copy elsewhere just closes the page).
      if (created) showTimetablePlan(created.groupId, created.id);
      setPage(created && created.groupId === GROUP ? { groupId: GROUP, planId: created.id, card: null } : null);
    };
    const source = page.copyFrom ? plans.find((p) => p.id === page.copyFrom!.planId) ?? null : null;
    const target = page.copyFrom?.targetGroupId ?? GROUP;
    const draft = source ? timetableCopyDraft(source, target, target === GROUP ? `${source.name} (Kopie)` : source.name, 'testlauf-a') : undefined;
    return React.createElement('div', { className: 'flex flex-col h-full' },
      React.createElement('button', { type: 'button', onClick: () => close(), className: 'p-2 text-sm' }, 'Zurück'),
      React.createElement(GroupTimetablePage, {
        key: `${page.planId ?? 'new'}-${page.copyFrom?.targetGroupId ?? ''}`,
        open: page,
        plan: page.planId ? plans.find((p) => p.id === page.planId) ?? null : null,
        draft,
        plans,
        memberDeviceIds: [],
        myDeviceId: 'testlauf-a',
        canEdit,
        canRemove: canEdit,
        // 5017: „Wer darf ändern" — the group's people, and who may change for the notice.
        editPeople: [{ id: 'testlauf-b', name: 'Emma' }],
        myName: 'Aras',
        mayChangeNames: canEdit ? [] : ['Aras'],
        groupName: 'Testfamilie',
        today: schoolDayOf(heutigerTag()),
        copyTargets: [{ groupId: OTHER_GROUP, name: 'Oma und Opa' }, { groupId: GROUP, name: 'Testfamilie' }],
        onAnnounce: () => {},
        onClose: close,
        onOpenPlan: (planId: string | null) => setPage({ groupId: GROUP, planId, card: null }),
        onCopy: (targetGroupId: string) => {
          if (page.planId) setPage({ groupId: GROUP, planId: null, card: null, copyFrom: { planId: page.planId, targetGroupId } });
        },
      }));
  }
  return React.createElement(GroupTimetableSection, {
    groupId: GROUP,
    groupName: 'Testfamilie',
    plans,
    canEdit,
    mayChange: () => canEdit,
    onHide: () => {},
    onOpenPage: setPage,
  });
}

/**
 * A plan for today's weekday: Mathe as a double lesson (08:00–09:30), a
 * break, Sport with the subject's Turnbeutel, Englisch; `legacy` adds a lesson
 * from before 4123 (its bring on the lesson, no subject record).
 */
export async function seed(opts: { legacy?: boolean; alternating?: boolean } = {}): Promise<string> {
  await i18n.changeLanguage('de');
  const day = heutigerTag();
  const [y, m, d] = day.split('-').map(Number);
  const weekday = (new Date(y, m - 1, d).getDay() + 6) % 7;
  const at = (from: string, to: string, isBreak?: boolean) => ({ id: `s-${from}`, label: '', from, to, isBreak, updatedAt: new Date().toISOString() });
  const slots = [
    at('08:00', '09:30'),
    at('09:30', '09:50', true),
    at('09:50', '10:35'),
    at('10:35', '11:20'),
    at('11:20', '11:40', true),
    at('11:40', '12:25'),
  ];
  let plan = createTimetablePlan(GROUP, 'Emma', { deviceId: 'testlauf-a' }, {
    slots,
    alternating: opts.alternating,
    weekAnchor: opts.alternating ? { monday: mondayOf(day), week: 'B' } : undefined,
  });
  if (!plan) throw new Error('plan not stored');
  plan = setTimetableSubject(plan.id, { id: 'tf-sport', name: 'Sport', symbol: '⚽', color: 'green', bring: ['Turnbeutel'] });
  const lesson = (slotId: string, subject: string, extra: Record<string, unknown> = {}) =>
    setTimetableLesson(plan!.id, { weekday, slotId, subject, ...extra, ...(opts.alternating ? { week: 'B' as const } : {}) });
  lesson('s-08:00', 'Mathe', { room: 'Raum 112' });
  lesson('s-09:50', 'Sport', { bring: ['Turnbeutel'] });
  lesson('s-10:35', 'Englisch');
  if (opts.legacy) lesson('s-11:40', 'Kunst', { bring: ['Malkittel'] });
  return plan.id;
}

export function mount(canEdit = true): void {
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  root?.unmount();
  document.getElementById(HOST)?.remove();
  const h = document.createElement('div');
  h.id = HOST;
  h.style.cssText = 'position:fixed;inset:0;z-index:9999;overflow:auto;max-width:420px;';
  h.className = 'bg-surface';
  document.body.appendChild(h);
  root = createRoot(h);
  root.render(React.createElement(Harness, { canEdit }));
}

/** An own free day today („Herbstferien", 4234). */
export function freeToday(id: string): void {
  const day = heutigerTag();
  setTimetableFreeDay(id, { id: 'fd-test', kind: 'holidays', name: 'Herbstferien', from: day, to: day });
}

/** 5184: Ferien und Termine in November 2026 — a school-free Termin from before
 *  (`holiday`), a Termin with school (`event`) and holidays reaching into December. */
export function monthEntries(id: string): void {
  setTimetableFreeDay(id, { id: 'fd-paed', kind: 'holiday', name: 'Pädagogischer Tag', from: '2026-11-04', to: '2026-11-04' });
  setTimetableFreeDay(id, { id: 'fd-basar', kind: 'event', name: 'Weihnachtsbasar', from: '2026-11-11', to: '2026-11-11' });
  setTimetableFreeDay(id, { id: 'fd-ferien', kind: 'holidays', name: 'Winterpause', from: '2026-11-30', to: '2026-12-02' });
}

/** 5113: an empty plan switched to „Foto vom Plan" (no photo yet). */
export async function photoPlan(): Promise<string> {
  await whenCards();
  const { createTimetablePlan, setTimetableSettings } = await import('@/app/lib/group-timetable');
  const p = createTimetablePlan(GROUP, 'Mia', { deviceId: 'testlauf-a' });
  if (!p) throw new Error('plan not stored');
  setTimetableSettings(p.id, { source: 'image' });
  return p.id;
}

export function plan(): TimetablePlan | null {
  return loadTimetablePlans(GROUP)[0] ?? null;
}

export function viewOf(id: string): string {
  return timetableView(id);
}

export function weekOn(id: string, day: string): string | null {
  const p = loadTimetablePlans(GROUP).find((x) => x.id === id);
  return p ? anchoredWeek(p, day) : null;
}

/** 4938: the plans of a group by name and what came along — for the copy. */
export function plansIn(groupId: string): { name: string; lessons: string[]; subjects: string[]; slots: number; links: string[]; holidayState: string }[] {
  return loadTimetablePlans(groupId).map((p) => ({
    name: p.name,
    lessons: p.lessons.filter((l) => !l.removed).map((l) => `${l.slotId}:${l.subject}`).sort(),
    subjects: (p.subjects ?? []).filter((s) => !s.removed).map((s) => s.name).sort(),
    slots: p.slots.filter((s) => !s.removed).length,
    links: (p.links ?? []).filter((l) => !l.removed).map((l) => l.url),
    holidayState: p.holidayState ?? '',
  }));
}
