/**
 * 7088 (card 0.3) — a row that is a button and carries a name of its own is
 * read out by that name alone: whatever else it shows has to stand in its
 * description (`aria-describedby`). `unread` finds what a person sees in such a
 * row and a screen reader does not get. The app's real rows are drawn off
 * screen with made-up content; nothing of the person's is read, nothing is
 * stored or sent. The two clouds ask `mustReadOut` in their own scenarios.
 */
import { createElement, type ReactElement } from 'react';
import { flushSync } from 'react-dom';
import { breathe, probeRoot } from '@/app/lib/testmode/probe-root';

const PHONE = 'position:fixed;left:-10000px;top:0;width:360px;visibility:hidden';
const nothing = () => {};

export type RowReadOutStep = 'parts' | 'diary' | 'people' | 'moments' | 'tasks';

const shut = (el: Element) => el.getAttribute('aria-hidden') === 'true' || el.hasAttribute('hidden');

/** The words of an element as a screen reader gets them; the element named by a description counts even when hidden. */
function spoken(el: Element): string {
  const name = el.getAttribute('aria-label');
  if (name) return name;
  return [...el.childNodes].map((n) => (n instanceof Element ? (shut(n) ? '' : spoken(n)) : n.nodeType === Node.TEXT_NODE ? n.textContent ?? '' : '')).join(' ');
}

/** Every text on show inside the button, one per text node. */
function shown(el: Element): string[] {
  return [...el.childNodes].flatMap((n) => (n instanceof Element ? (shut(n) ? [] : shown(n)) : n.nodeType === Node.TEXT_NODE ? [n.textContent ?? ''] : []));
}

const flat = (s: string) => s.replace(/\s+/g, ' ').trim();

/** What the named buttons under `at` show and neither name nor describe. */
export function unread(at: ParentNode): string[] {
  return [...at.querySelectorAll<HTMLElement>('button[aria-label], [role="button"][aria-label]')].flatMap((b) => {
    const about = (b.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean).map((id) => document.getElementById(id));
    const said = flat([b.getAttribute('aria-label') ?? '', ...about.map((el) => (el ? spoken(el) : ''))].join(' '));
    return shown(b).map(flat).filter((w) => /[\p{L}\p{N}]/u.test(w) && !said.includes(w)).map((w) => `„${w}“ (vorgelesen wird: „${said}“)`);
  });
}

/** Throws with what a screen reader does not get under `at`. */
export function mustReadOut(at: ParentNode, where: string): void {
  const gone = unread(at);
  if (gone.length) throw new Error(`${where}: nicht vorgelesen wird ${gone.slice(0, 3).join(' · ')}`);
}

/** Draws a row and holds it to `mustReadOut`; `also` = words that stand there only as a sign or a colour. */
async function row(signal: AbortSignal, where: string, el: ReactElement, also: string[] = []): Promise<void> {
  const { host, root, done } = probeRoot(signal, PHONE);
  try {
    flushSync(() => root.render(el));
    const button = host.querySelector('button[aria-label], [role="button"][aria-label]');
    if (!button) throw new Error(`${where}: kein benannter Knopf gezeichnet`);
    mustReadOut(host, where);
    const about = (button.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean).map((id) => document.getElementById(id));
    const said = about.map((e) => (e ? spoken(e) : '')).join(' ');
    const gone = also.filter((w) => !said.includes(w));
    if (gone.length) throw new Error(`${where}: „${gone.join('“, „')}“ fehlt beim Vorlesen (es kommt: „${flat(said)}“)`);
  } finally { done(); }
  await breathe(signal);
}

/** Made-up content in the shape a row takes; only what the row reads is filled in. */
const made = <T,>(v: unknown) => v as T;

async function parts(signal: AbortSignal): Promise<void> {
  const { default: ListRow } = await import('@/app/components/ListRow');
  const { default: EntityCard } = await import('@/app/components/EntityCard');
  const { default: CollapsibleSection } = await import('@/app/components/CollapsibleSection');
  const { WithdrawnEventRow } = await import('@/app/components/WithdrawnRows');
  await row(signal, 'Listen-Zeile', createElement(ListRow, { label: 'Testlauf', sublabel: 'Zweite Zeile', right: 'Wert rechts', ariaLabel: 'Testlauf öffnen' }));
  await row(signal, 'Karten-Zeile', createElement(EntityCard, { icon: null, title: 'Testlauf', subtitle: '3 Einträge', ariaLabel: 'Testlauf öffnen' }));
  await row(signal, 'Aufklapp-Karte', createElement(CollapsibleSection, { variant: 'inline', title: 'Testlauf', summary: 'Stand', ariaLabel: 'Auf- und zuklappen', isOpen: false, onToggle: nothing, children: null }));
  type Echo = Parameters<typeof WithdrawnEventRow>[0]['echo'];
  await row(signal, 'Abgesagter Termin', createElement(WithdrawnEventRow, { echo: made<Echo>({ id: 'tm-echo', title: 'Testlauf', state: 'in-delivery', duration: '60', startTime: '15:45', endedTargets: [] }), onOpen: nothing }), ['15:45']);
}

async function diary(signal: AbortSignal): Promise<void> {
  const { EntryRow, MemoryRow } = await import('@/app/components/DiaryScreen');
  const { default: i18n } = await import('@/i18n/i18n');
  type Entry = Parameters<typeof EntryRow>[0]['entry'];
  const entry = made<Entry>({ id: 'tm-tagebuch', date: '2031-10-14', text: 'Testlauf am See', mood: 5, photos: ['tm-foto'], voices: ['tm-stimme'], place: { name: 'Testlauf Ort' } });
  const signs = [i18n.t('diary.moodGreat'), i18n.t('kreis.composeCapturePhoto'), i18n.t('kreis.composeCaptureVoice'), 'Testlauf Ort'];
  await row(signal, 'Tagebuch-Eintrag', createElement(EntryRow, { entry, dateLabel: '14. Oktober 2031', onOpen: nothing }), ['Testlauf am See', ...signs]);
  await row(signal, 'Tagebuch-Eintrag mit Titel', createElement(EntryRow, { entry: { ...entry, title: 'Testlauf Titel' }, dateLabel: '14. Oktober 2031', onOpen: nothing }), ['Testlauf Titel']);
  await row(signal, 'Tagebuch-Erinnerung', createElement(MemoryRow, { yearsAgo: 2, entry, dateLabel: '14. Oktober 2029', onOpen: nothing }), ['14. Oktober 2029', 'Testlauf am See']);
}

async function people(signal: AbortSignal): Promise<void> {
  const { MessageHitRow, CallHitRow } = await import('@/app/components/MenschenScreen');
  const { default: i18n } = await import('@/i18n/i18n');
  const t = (k: string, p?: Record<string, unknown>) => String(i18n.t(k, p));
  type Hit = Parameters<typeof MessageHitRow>[0]['hit'];
  type Call = Parameters<typeof CallHitRow>[0]['hit'];
  await row(signal, 'Such-Treffer Nachricht', createElement(MessageHitRow, {
    hit: made<Hit>({ kind: 'group', entryId: 'tm-gruppe', chatName: 'Testlauf Gruppe', chatAvatar: '', messageId: 'tm-1', sender: 'Testlauf Ada', text: 'Kuchen am Sonntag', timestamp: Date.now() - 3_600_000 }), query: 'Kuchen', t,
  }), ['Testlauf Ada', 'Sonntag']);
  await row(signal, 'Such-Treffer Anruf', createElement(CallHitRow, {
    hit: made<Call>({ call: { id: 'tm-anruf', contactId: 'tm-ada', contactName: 'Testlauf Ada', contactAvatar: '', direction: 'missed', callType: 'video', timestamp: Date.now() - 3_600_000, durationSeconds: 0 } }), query: 'Ada', t,
  }), [t('menschen.callMissed'), t('menschen.callVideo')]);
}

async function moments(signal: AbortSignal): Promise<void> {
  const { MomentTile, MomentSquareTile } = await import('@/app/components/KreisScreen');
  const { default: i18n } = await import('@/i18n/i18n');
  type M = Parameters<typeof MomentTile>[0]['moment'];
  const moment = made<M>({
    id: 'tm-moment', groupId: 'tm-gruppe', authorDeviceId: 'tm-ada', authorName: 'Testlauf Ada', text: 'Testlauf am See', createdAt: Date.now(),
    hearts: [], comments: [{ id: 'tm-k', deviceId: 'tm-ben', name: 'Testlauf Ben', text: 'Schön', createdAt: Date.now() }],
  });
  await row(signal, 'Moment-Kachel', createElement(MomentTile, { moment, onOpen: nothing, likesBlocked: false }), ['Testlauf am See', i18n.t('kreis.commentsHeading', { count: 1 })]);
  await row(signal, 'Moment im Raster', createElement(MomentSquareTile, { moment, onOpen: nothing }), ['Testlauf am See']);
}

async function tasks(signal: AbortSignal): Promise<void> {
  const { TaskCard, ChildFromSpacesSection } = await import('@/app/components/DayView');
  const { HouseTaskCard } = await import('@/app/components/RoomTaskManagerSection');
  const { default: i18n } = await import('@/i18n/i18n');
  type Card = Parameters<typeof TaskCard>[0];
  type House = Parameters<typeof HouseTaskCard>[0];
  type Child = Parameters<typeof ChildFromSpacesSection>[0]['bundle'];
  const day = '2031-10-14';
  const me = 'tm-ich';
  const task = made<Card['item']>({ id: 'tm-aufgabe', title: 'Testlauf Müll', status: 'open', createdAt: Date.now(), dueDate: day, reminder: { minutes: 10 }, createdBy: me });
  await row(signal, 'Aufgaben-Karte', createElement(TaskCard, {
    item: task, allTasks: [task], subs: [], timeBlockById: new Map(), blockTypeCatalog: [], myDeviceId: me, day, todayIso: day, calendarEvents: [],
    onDone: nothing, onIncrement: nothing, onDecrement: nothing, onSnooze: nothing, onWithdrawReport: nothing, onOpenItem: nothing, onSubDone: nothing, waitingHint: 'Testlauf wartet',
  }), ['Testlauf wartet', i18n.t('day.taskHasReminder')]);
  const house = made<House['task']>({ id: 'tm-haus-aufgabe', title: 'Testlauf Treppe', status: 'in_progress', assignedTo: ['tm-ada'], createdBy: me, dueDate: day, rewardPoints: 5, createdAt: new Date().toISOString() });
  await row(signal, 'Haus-Aufgabe', createElement(HouseTaskCard, {
    task: house, comments: [], memberMap: new Map([['tm-ada', 'Testlauf Ada']]), myDeviceId: me, myIds: new Set([me]), myChildIdToName: new Map(), locale: 'de', rewardActive: true,
    onOpen: nothing, onStatusChange: nothing, onLater: nothing, onAddComment: nothing, onReport: nothing,
  }), ['Testlauf Ada', i18n.t('spaces.roomTasks.statusInProgress')]);
  const bundle = made<Child>({ child: { childId: 'tm-kind', displayName: 'Testlauf Kind' }, items: [{ task: house, space: { id: 'tm-haus', name: 'Testlauf Haus' } }] });
  await row(signal, 'Aufgabe eines Kindes aus dem Haus', createElement(ChildFromSpacesSection, { bundle, defaultOpen: true }), ['Testlauf Treppe']);
}

export function checkRowReadOut(step: RowReadOutStep, signal: AbortSignal): Promise<void> {
  return { parts, diary, people, moments, tasks }[step](signal);
}
