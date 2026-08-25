/**
 * Test-Helfer zu `group-timetable-ui.spec.ts` — der Stundenplan-Bereich einer
 * Gruppe (11.28).
 *
 * Gemessen wird an der ECHTEN Komponente, nicht an einem Nachbau: der Bereich
 * bekommt einen Plan aus der echten Lib (`createTimetablePlan`) und rendert
 * damit genau das, was auch in der Gruppen-Karte steht.
 *
 * Liegt bewusst unter tests/ (nicht src/): der Dev-Server liefert und
 * transformiert es, in den Produktions-Build geht es nicht ein.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import GroupTimetableSection from '@/app/components/GroupTimetableSection';
import i18n from '@/i18n/i18n';
import {
  createTimetablePlan,
  loadTimetablePlans,
  planSlots,
  setTimetableLesson,
  type TimetablePlan,
} from '@/app/lib/group-timetable';
import { seedStorage } from './ui-standard-audit.base';

const HOST_ID = 'timetable-host';
const GROUP = 'g-test';

declare global {
  interface Window {
    /** Wie oft der Bereich einen Plan zum Verteilen gemeldet hat. */
    __ttAnnounced: number;
    /** Den Bereich mit dem aktuellen Stand neu zeichnen. */
    __ttRedraw: () => void;
  }
}

let root: Root | null = null;

/**
 * Der Wirt ist ein eigenes Scroll-Fenster über der Seite.
 *
 * Nicht Schmuck, sondern Voraussetzung: die App nagelt das Dokument an den
 * sichtbaren Bereich (`styles/app-lock.css`, 501c) — `body` scrollt NICHT. Ein
 * einfach angehängtes `div` liegt darum mit allem, was nicht auf den ersten
 * Schirm passt, ausserhalb des Fensters, und Playwright kann nicht hinscrollen
 * („element is outside of the viewport"). Der Bereich ist länger als ein
 * Handy-Schirm, sobald ein Plan mit Stunden darin steht.
 */
function host(): HTMLElement {
  let el = document.getElementById(HOST_ID);
  if (!el) {
    el = document.createElement('div');
    el.id = HOST_ID;
    el.style.cssText = 'position:fixed;inset:0;overflow-y:auto;z-index:50;background:var(--background,#fff)';
    document.body.appendChild(el);
  }
  return el;
}

function zeichne(canEdit: boolean): void {
  const plans = loadTimetablePlans(GROUP);
  root!.render(
    React.createElement(GroupTimetableSection, {
      groupId: GROUP,
      groupName: 'Familie',
      myDeviceId: 'AL-TEST-SELBST-0001',
      plans,
      canEdit,
      onAnnounce: (p: TimetablePlan | null) => {
        if (p) window.__ttAnnounced += 1;
        zeichne(canEdit);
      },
      onHide: () => undefined,
    }),
  );
}

/**
 * Ein Plan mit ein paar Stunden — darunter eine mit Pack-Posten, damit „was
 * muss mit" etwas zu zeigen hat. Der Wochentag kommt von aussen, damit der
 * Lauf nicht davon abhängt, welcher Tag gerade ist.
 */
async function aufbauen(opts: { heute: number; morgen: number; canEdit?: boolean; leer?: boolean }): Promise<void> {
  localStorage.clear();
  seedStorage();
  await i18n.changeLanguage('de');
  window.__ttAnnounced = 0;

  if (!opts.leer) {
    const plan = createTimetablePlan(GROUP, 'Mila', { deviceId: 'AL-TEST-SELBST-0001' });
    const stunden = planSlots(plan).filter((s) => !s.isBreak);
    setTimetableLesson(plan.id, { weekday: opts.heute, slotId: stunden[0].id, subject: 'Deutsch', room: 'R 12' });
    setTimetableLesson(plan.id, {
      weekday: opts.heute, slotId: stunden[1].id, subject: 'Schwimmen', bring: ['Schwimmzeug', 'Handtuch'],
    });
    setTimetableLesson(plan.id, {
      weekday: opts.morgen, slotId: stunden[0].id, subject: 'Sport', bring: ['Sportsachen'],
    });
  }

  root?.unmount();
  root = createRoot(host());
  window.__ttRedraw = () => zeichne(opts.canEdit !== false);
  zeichne(opts.canEdit !== false);
}

export async function mountMitPlan(heute: string, morgen: string): Promise<void> {
  await aufbauen({ heute: Number(heute), morgen: Number(morgen) });
}

export async function mountOhnePlan(): Promise<void> {
  await aufbauen({ heute: 0, morgen: 1, leer: true });
}

export async function mountNurLesend(heute: string, morgen: string): Promise<void> {
  await aufbauen({ heute: Number(heute), morgen: Number(morgen), canEdit: false });
}
