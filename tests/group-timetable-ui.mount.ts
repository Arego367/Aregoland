/**
 * Test-Helfer zu `group-timetable-ui.spec.ts` — der Stundenplan-Bereich einer
 * Gruppe (11.31).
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
  applyTimetableFromSpace,
  createTimetablePlan,
  loadTimetablePlans,
  planSlots,
  setTimetableImage,
  setTimetableLesson,
  setTimetableSettings,
  type TimetablePlan,
} from '@/app/lib/group-timetable';
import { getAttachment, putAttachment } from '@/app/lib/group-attachments';
import { seedStorage } from './ui-standard-audit.base';

const HOST_ID = 'timetable-host';
const GROUP = 'g-test';

declare global {
  interface Window {
    /** Wie oft der Bereich einen Plan zum Verteilen gemeldet hat. */
    __ttAnnounced: number;
    /**
     * Die Anhang-Fanouts, die der Bereich ausgelöst hat.
     *
     * Ohne diesen Mitschnitt bliebe ein fehlendes `announceAttachment` STILL:
     * der Plan käme beim anderen an, das Bild nie — und am eigenen Gerät sähe
     * alles richtig aus. Dasselbe für die Gruppen-Kennung am Blob: fehlt sie,
     * räumt der Austritt aus der Gruppe das Bild nicht mit weg (**R6**), und
     * auch das fällt nirgends auf.
     */
    __ttAttachments: { attachmentId: string; groupId: string; empfaenger: number }[];
    /**
     * Die Plan-Fanouts auf der ECHTEN Leitung (`aregoland-send-timetable`) —
     * das Ereignis, das in der App die Outbox fängt.
     *
     * `__ttAnnounced` zählt nur die `onAnnounce`-Prop, also den Weg, den dieser
     * Prüfstand selbst gelegt hat. Wer am Prop vorbei feuert, bliebe darin
     * unsichtbar und ginge trotzdem hinaus — genau so blieb die Mutation
     * „Abhaken verteilt den Plan" grün.
     */
    __ttSends: unknown[];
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
      memberDeviceIds: ['AL-TEST-ANDERE-0002'],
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
/**
 * Stundenplan-Einträge eines Hauses, wie `timetable.ts` sie ablegt.
 *
 * Wochentag 1 = Montag (Haus-Zählung!) — genau die Umrechnung, an der die
 * Übernahme scheitern könnte, ohne dass irgendwo etwas rot würde: die Fächer
 * stünden dann alle einen Tag zu spät.
 */
function hausEintraegeSetzen(spaceId: string, heuteNullBasiert: number): void {
  const wd = heuteNullBasiert + 1;
  localStorage.setItem('aregoland_timetable_entries', JSON.stringify([
    { id: 'he1', spaceId, subject: 'Mathe', teacherId: 'x', teacherName: 'Frau Adam', room: 'R 3',
      weekday: wd, startTime: '08:10', endTime: '08:55', status: 'normal',
      updatedAt: new Date().toISOString(), createdBy: 'lehrkraft' },
    { id: 'he2', spaceId, subject: 'Kunst', teacherId: 'x', teacherName: 'Herr Berg', room: 'R 4',
      weekday: wd, startTime: '09:00', endTime: '09:45', status: 'cancelled', statusNote: 'Frau krank',
      updatedAt: new Date().toISOString(), createdBy: 'lehrkraft' },
  ]));
}

function hausAnlegen(spaceId: string, name: string): void {
  localStorage.setItem('aregoland_spaces', JSON.stringify([{
    id: spaceId, name, description: '', template: 'school', color: '#123456',
    founderId: 'lehrkraft', members: [], posts: [], channels: [], rooms: [], customRoles: [],
    createdAt: new Date().toISOString(), visibility: 'private', fsk: 0,
  }]));
}

async function aufbauen(opts: { heute: number; morgen: number; canEdit?: boolean; leer?: boolean }): Promise<void> {
  localStorage.clear();
  seedStorage();
  await i18n.changeLanguage('de');
  window.__ttAnnounced = 0;
  window.__ttAttachments = [];
  window.__ttSends = [];
  window.addEventListener('aregoland-send-timetable', ((e: CustomEvent) => {
    window.__ttSends.push(e.detail);
  }) as EventListener);
  window.addEventListener('aregoland-send-attachment', ((e: CustomEvent) => {
    window.__ttAttachments.push({
      attachmentId: String(e.detail?.attachmentId ?? ''),
      groupId: String(e.detail?.groupId ?? ''),
      empfaenger: (e.detail?.recipientDeviceIds as string[] | undefined)?.length ?? 0,
    });
  }) as EventListener);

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

/** Ein Plan mit BILD-Quelle: das Foto ist der Plan, dazu Schluss-Zeit + Posten. */
export async function mountMitBild(heute: string): Promise<void> {
  await aufbauen({ heute: Number(heute), morgen: 0, leer: true });
  const plan = createTimetablePlan(GROUP, 'Jonas', { deviceId: 'AL-TEST-SELBST-0001' });
  // 1×1-Punkt reicht: geprüft wird, dass das Bild AN der richtigen Stelle steht
  // und seinen Namen trägt — nicht wie es aussieht.
  await putAttachment('att-test', {
    dataUrl: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
    mime: 'image/gif',
    groupId: GROUP,
  });
  setTimetableImage(plan.id, { attachmentId: 'att-test', mime: 'image/gif', name: 'Stundenplan 3a' });
  setTimetableSettings(plan.id, { source: 'image' });
  window.__ttRedraw();
}

/**
 * Derselbe Bild-Plan, aber sein Blob liegt auf diesem Gerät NICHT — der Fall des
 * zweiten eigenen Geräts und jedes Mitglieds, das beim Fächern nicht zuhörte
 * (0.1.69). Der Plan steht da, das Bild kam nie.
 */
export async function mountBildOhneBytes(heute: string): Promise<void> {
  await aufbauen({ heute: Number(heute), morgen: 0, leer: true });
  const plan = createTimetablePlan(GROUP, 'Jonas', { deviceId: 'AL-TEST-SELBST-0001' });
  setTimetableImage(plan.id, { attachmentId: 'att-fehlt', mime: 'image/gif', name: 'Stundenplan 3a' });
  setTimetableSettings(plan.id, { source: 'image' });
  window.__ttRedraw();
}

/** Ein Plan mit HAUS-Quelle — samt einer ausgefallenen Stunde. */
export async function mountAusHaus(heute: string): Promise<void> {
  await aufbauen({ heute: Number(heute), morgen: 0, leer: true });
  hausAnlegen('sp-schule', 'Grundschule Nord');
  hausEintraegeSetzen('sp-schule', Number(heute));
  const plan = createTimetablePlan(GROUP, 'Mila', { deviceId: 'AL-TEST-SELBST-0001' });
  applyTimetableFromSpace(
    plan.id,
    { spaceId: 'sp-schule', spaceName: 'Grundschule Nord', withDetails: false },
    JSON.parse(localStorage.getItem('aregoland_timetable_entries')!).map((e: Record<string, unknown>) => ({
      id: e.id, subject: e.subject, weekday: e.weekday, startTime: e.startTime, endTime: e.endTime,
      room: e.room, teacherName: e.teacherName, status: e.status, statusNote: e.statusNote,
    })),
  );
  window.__ttRedraw();
}

/**
 * Ein leerer Plan mit Quelle „aus Haus", und im Gerät liegt ein Haus mit
 * Stundenplan — der Ausgangspunkt für den Weg, den ein Mensch wirklich klickt.
 * Alle anderen Aufbauten setzen den Zustand selbst; hier soll ihn die
 * OBERFLÄCHE herstellen, sonst bliebe die Hälfte des Wegs ungeprüft.
 */
export async function mountHausWaehlbar(heute: string): Promise<void> {
  await aufbauen({ heute: Number(heute), morgen: 0, leer: true });
  hausAnlegen('sp-schule', 'Grundschule Nord');
  hausEintraegeSetzen('sp-schule', Number(heute));
  const plan = createTimetablePlan(GROUP, 'Mila', { deviceId: 'AL-TEST-SELBST-0001' });
  setTimetableSettings(plan.id, { source: 'space' });
  window.__ttRedraw();
}

/**
 * Die Gruppen-Kennung, mit der ein Blob WIRKLICH im Speicher liegt.
 *
 * Nicht aus dem Fanout-Ereignis lesen: das trägt seine Kennung getrennt, und
 * eine Mutation an `putAttachment` bliebe damit unsichtbar (genau so passiert).
 * Gefunden wird der Blob beim Austritt aber allein über das, was im Speicher
 * steht (`deleteAttachmentsForGroup`, **R6**) — also wird genau das gemessen.
 */
export async function blobGruppe(attachmentId: string): Promise<string | null> {
  const blob = await getAttachment(attachmentId);
  return blob ? blob.groupId : null;
}

/** Ein leerer Plan mit Quelle „Bild" — das Foto wählt der Prüflauf selbst. */
export async function mountBildWaehlbar(heute: string): Promise<void> {
  await aufbauen({ heute: Number(heute), morgen: 0, leer: true });
  const plan = createTimetablePlan(GROUP, 'Jonas', { deviceId: 'AL-TEST-SELBST-0001' });
  setTimetableSettings(plan.id, { source: 'image' });
  window.__ttRedraw();
}

/**
 * Der Jonas-Fall: Quelle „aus Haus" gewählt, von dort kommt aber nichts — sein
 * Bild steht weiter. Genau das hat Aras an den Entwürfen geprüft.
 */
export async function mountLeereQuelle(heute: string): Promise<void> {
  await mountMitBild(heute);
  const plan = loadTimetablePlans(GROUP)[0];
  setTimetableSettings(plan.id, { source: 'space' });
  window.__ttRedraw();
}
