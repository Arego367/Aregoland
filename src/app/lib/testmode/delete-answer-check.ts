/**
 * 6878 — the house's answer to a delete request (card 10 10.7, card 6 6.74),
 * run by `connection.delete-answer`.
 *
 * A made-up folder with two copies „from a house" lies in this device's own
 * cloud index, the house's files and the answers of its admin in the house
 * index. No house of that id exists and the records are laid down without a
 * message, so nobody is told anything; all of it is gone at the end. An answer
 * comes in by the door every allowed record of another device takes
 * (`storeAllowedRecord`); its proof and the gate before it are not part of this.
 *
 * Two real accounts, a member with an own profile in the house and the phone's
 * own notification stay by hand.
 */

import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import { hideAppToast, subscribeAppToast, type ActiveAppToast } from '@/app/lib/app-toast';
import { internalRemoveRecord, internalSaveRecord, readRecords, type CloudIndexFileRecord, type CloudIndexFolderRecord } from '@/app/lib/cloud-index-sync';
import { decideNotif } from '@/app/lib/notif-gate';
import { loadNotifSettings, saveNotifSettings } from '@/app/lib/notif-settings';
import { decodeNotificationTarget } from '@/app/lib/notification-tap';
import { NOTIFICATION_TARGET_EVENT, type NotificationTarget } from '@/app/lib/notification-target';
import { createSpaceCloudFileDeleteRequest } from '@/app/lib/space-cloud-api';
import {
  internalRemoveSpaceRecord, internalSaveSpaceRecord, ownHouseDevices, readSpaceRecord, readSpaceRecords, storeAllowedRecord,
  type SpaceIndexFileDeleteRequestRecord, type SpaceIndexFileRecord,
} from '@/app/lib/space-cloud-index-sync';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { mustReadOut } from '@/app/lib/testmode/row-read-out-check';

const HOUSE = 'testlauf-loeschantwort-haus';
const HOUSE_NAME = 'Testlauf Haus';
const TOP = 'testlauf-loeschantwort-oben';
const FOLDER = 'testlauf-loeschantwort-ordner';
const ADMIN = 'testlauf-loeschantwort-admin';
const FILES = ['eins', 'zwei'] as const;
type Which = (typeof FILES)[number];
const own = (w: Which) => `testlauf-loeschantwort-kopie-${w}`;
const inHouse = (w: Which) => `testlauf-loeschantwort-datei-${w}`;
const nameOf = (w: Which) => `Testlauf ${w}.txt`;
const SCREEN = 'position:fixed;left:-10000px;top:0;width:390px;height:844px;overflow:auto';
const REASON = 'Testlauf: Die Datei wird noch gebraucht,\nbis das Jahr zu Ende ist.';

const t = (k: string, o?: Record<string, unknown>) => i18n.t(k, o) as string;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function deleteAnswerTidy(): void {
  for (const kind of ['fileDeleteRequest', 'file'] as const) {
    for (const r of readSpaceRecords(kind, HOUSE)) internalRemoveSpaceRecord(kind, HOUSE, r.id);
  }
  for (const f of readRecords<CloudIndexFileRecord>('file')) if (f.sourceSpaceId === HOUSE) internalRemoveRecord('file', f.id);
  for (const f of readRecords<CloudIndexFolderRecord>('folder')) if (f.id.startsWith(`${FOLDER}-`) || f.id.startsWith(`${TOP}-`)) internalRemoveRecord('folder', f.id);
}

/** Ids of their own per run: what a run removes leaves a deletion note under its id. */
export interface DeleteAnswer { run: string; toasts: ActiveAppToast[]; done(): void }

const id = (o: DeleteAnswer, base: string) => `${base}-${o.run}`;

export function deleteAnswerOpen(me: string): DeleteAnswer {
  deleteAnswerTidy();
  const o: DeleteAnswer = { run: crypto.randomUUID(), toasts: [], done: () => {} };
  const at = new Date().toISOString();
  const folder = (fid: string, name: string, parentFolderId: string | null): CloudIndexFolderRecord => ({
    id: fid, updatedAt: at, parentFolderId, name, storageProvider: 'custom-s3', storageConfig: null, bookmarkMode: false, createdAt: Date.now(),
  } as CloudIndexFolderRecord);
  let laid = internalSaveRecord('folder', folder(id(o, TOP), 'Testlauf oben', null)) && internalSaveRecord('folder', folder(id(o, FOLDER), 'Testlauf Ordner', id(o, TOP)));
  for (const w of FILES) {
    const copy: CloudIndexFileRecord = {
      id: id(o, own(w)), updatedAt: at, folderId: id(o, FOLDER), name: nameOf(w), mimeType: 'text/plain', sizeBytes: 8, storageProvider: 'custom-s3',
      storageKey: `testlauf/${w}`, createdAt: Date.now(), sourceSpaceId: HOUSE, sourceSpaceFileId: id(o, inHouse(w)), sourceSpaceName: HOUSE_NAME, receivedAt: at,
    };
    const file: SpaceIndexFileRecord = {
      id: id(o, inHouse(w)), spaceId: HOUSE, updatedAt: at, folderId: 'testlauf', name: `Haus ${w}.txt`, mimeType: 'text/plain', sizeBytes: 8,
      storageProvider: 'custom-s3', storageKey: `testlauf/${w}`, createdByDeviceId: me, createdAt: at, mlsEpoch: null, folderKeyId: null,
      deletableAfter: null, recipientDeviceId: null, recipientUserFileId: null, recipientReceivedAt: null, deletedAt: null, retentionMode: null, retentionValue: null,
    };
    laid = internalSaveRecord('file', copy) && internalSaveSpaceRecord('file', file) && laid;
  }
  if (!laid) throw new Error('die Wolke nahm die Prüf-Einträge nicht an');
  const seen = new Set<number>();
  const settings = loadNotifSettings();
  if (!settings.push || !settings.spaces) saveNotifSettings({ ...settings, push: true, spaces: true });
  const stop = subscribeAppToast((all) => {
    for (const x of all) if (!seen.has(x.id) && x.text.includes(HOUSE_NAME)) { seen.add(x.id); o.toasts.push(x); }
  });
  o.done = () => {
    stop();
    saveNotifSettings(settings);
    for (const x of o.toasts) hideAppToast(x.id);
    deleteAnswerTidy();
  };
  return o;
}

const until = async <T>(signal: AbortSignal, what: string, look: () => T | null | undefined | false): Promise<T> => {
  for (const end = Date.now() + 5_000; ;) {
    const hit = look();
    if (hit) return hit;
    if (signal.aborted || Date.now() > end) throw new Error(what);
    await wait(50);
  }
};
const button = (at: ParentNode, words: string) => [...at.querySelectorAll('button')].find((b) => b.textContent?.trim() === words || b.getAttribute('aria-label') === words);

export interface CloudProbe {
  /** The answer under a file as the screen shows it, read through its button's description. */
  line(w: Which): HTMLElement | null;
  /** „Löschung beim Haus anfragen" → „Anfrage senden", as a person does. */
  ask(w: Which): Promise<void>;
  done(): void;
}

/** The real „Wolke" screen, opened the way a tapped notice opens it: at the folder. */
export async function deleteAnswerScreen(signal: AbortSignal, o: DeleteAnswer, folderId = id(o, FOLDER)): Promise<CloudProbe> {
  const { default: CloudScreen } = await import('@/app/components/CloudScreen');
  const { host, root, done } = probeRoot(signal, SCREEN);
  const nothing = () => {};
  flushSync(() => root.render(createElement(CloudScreen, {
    onBack: nothing, onOpenProfile: nothing, onOpenQRCode: nothing, onOpenSettings: nothing, onOpenCloudSettings: nothing,
    folderLink: { folderId, nonce: Date.now() },
  })));
  const row = (w: Which) => button(host, t('cloud.downloadFile', { name: nameOf(w) }));
  try {
    await until(signal, 'die Wolke öffnet den Ordner der Datei nicht', () => row('eins') && row('zwei'));
    if (!host.textContent?.includes('Testlauf oben')) throw new Error('der Weg zum Ordner fehlt über der Liste');
    // 7088: size, date and answer of a file reach a screen reader too.
    mustReadOut(host, 'Datei in der Wolke');
  } catch (e) { done(); throw e; }
  return {
    done,
    line: (w) => {
      const about = row(w)?.getAttribute('aria-describedby');
      return about ? document.getElementById(about)?.querySelector<HTMLElement>('[data-delete-answer]') ?? null : null;
    },
    ask: async (w) => {
      const dots = await until(signal, 'das Menü der Datei fehlt', () => button(host, t('cloud.entryMenu', { name: nameOf(w) })));
      dots.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', button: 0 }));
      dots.click();
      (await until(signal, '„Löschung beim Haus anfragen" fehlt im Menü', () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.trim() === t('cloud.deleteRequest')))).click();
      const sheet = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((d) => d.getAttribute('data-state') !== 'closed' && button(d, t('cloud.deleteRequestSubmit')));
      const d = await until(signal, 'das Fenster zur Lösch-Anfrage geht nicht auf', sheet);
      button(d, t('cloud.deleteRequestSubmit'))!.click();
      await until(signal, 'nach „Anfrage senden" bleibt das Fenster offen', () => !sheet());
    },
  };
}

/** Waits for the line of a file to say this state; answers its text. */
export async function mustSay(signal: AbortSignal, p: CloudProbe, w: Which, status: 'pending' | 'accepted' | 'rejected', after: string): Promise<string> {
  const says = await until(signal, `${after}: an der Datei steht „${p.line(w)?.textContent ?? 'nichts'}" statt der Antwort „${status}"`, () => {
    const el = p.line(w);
    return el?.dataset.deleteAnswer === status ? el : null;
  });
  const key = status === 'pending' ? 'cloud.deleteRequestOpen' : status === 'accepted' ? 'cloud.deleteRequestAccepted' : 'cloud.deleteRequestDeclined';
  const now = new Date();
  const date = `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')}.${now.getFullYear()}`;
  const text = says.textContent ?? '';
  if (!text.startsWith(t(key, { date }))) throw new Error(`${after}: an der Datei steht „${text}"`);
  return text;
}

/** This device's open request for the file. */
function openRequest(o: DeleteAnswer, w: Which): SpaceIndexFileDeleteRequestRecord {
  const found = readSpaceRecords<SpaceIndexFileDeleteRequestRecord>('fileDeleteRequest', HOUSE).find((r) => r.spaceFileId === id(o, inHouse(w)) && r.status === 'pending');
  if (!found) throw new Error('die Anfrage liegt nicht offen im Haus-Verzeichnis');
  if (!ownHouseDevices(HOUSE).includes(found.requestedByDeviceId)) throw new Error('die Anfrage trägt nicht die Kennung dieses Menschen im Haus');
  return found;
}

/** The admin's answer arrives; on accept the house's file goes too, as `decideSpaceCloudFileDeleteRequest` does it. */
export function answer(o: DeleteAnswer, w: Which, accept: boolean, reason: string): SpaceIndexFileDeleteRequestRecord {
  const at = new Date(Date.now() + 1).toISOString();
  const rec: SpaceIndexFileDeleteRequestRecord = {
    ...openRequest(o, w), updatedAt: at, status: accept ? 'accepted' : 'rejected', decidedByDeviceId: ADMIN, decidedAt: at, decidedReason: reason,
  };
  if (!storeAllowedRecord('fileDeleteRequest', rec)) throw new Error('die Antwort wurde nicht angenommen');
  if (accept) internalRemoveSpaceRecord('file', HOUSE, id(o, inHouse(w)));
  return rec;
}

/** Exactly `want` notices so far; the last one says `key` about the own copy. */
async function toldTimes(signal: AbortSignal, o: DeleteAnswer, want: number, after: string): Promise<void> {
  if (o.toasts.length < want) await until(signal, `${after}: es kam keine Meldung`, () => o.toasts.length >= want);
  await wait(400);
  if (o.toasts.length !== want) throw new Error(`${after}: ${o.toasts.length} Meldungen statt ${want}`);
}

/** Quiet mode on this device holds every house notice back: then none may come. */
const mayTell = () => decideNotif('spaces', { chatId: HOUSE }).show;

export async function declinedWithReason(signal: AbortSignal, o: DeleteAnswer, p: CloudProbe): Promise<void> {
  const told = mayTell() ? 1 : 0;
  const rec = answer(o, 'eins', false, REASON);
  const says = await mustSay(signal, p, 'eins', 'rejected', 'nach der Ablehnung');
  if (!says.includes(t('spaceCloud.deleteRequestReason', { reason: REASON }))) throw new Error(`der Grund steht nicht ganz an der Datei: „${says}"`);
  await toldTimes(signal, o, told, 'nach der Ablehnung');
  if (told && o.toasts[0].text !== t('cloud.deleteAnswerDeclined', { house: HOUSE_NAME, file: nameOf('eins') })) throw new Error(`die Meldung sagt „${o.toasts[0].text}"`);
  // The same answer again, and once more with a newer stamp (a snapshot after a reload).
  storeAllowedRecord('fileDeleteRequest', rec);
  storeAllowedRecord('fileDeleteRequest', { ...rec, updatedAt: new Date(Date.now() + 5).toISOString() });
  await toldTimes(signal, o, told, 'nach einem zweiten Abgleich');
}

/** The notice's tap names the file's folder, also after the way a phone notification takes; the Wolke opens there. */
export async function tapOpensFolder(signal: AbortSignal, o: DeleteAnswer): Promise<void> {
  if (!mayTell()) return;
  let target: NotificationTarget | null = null;
  // Caught where it is sent, so the device stays on its screen: on `window`
  // itself a capturing listener is no earlier than the app's own (Chromium
  // calls them in the order they came).
  const send = window.dispatchEvent;
  window.dispatchEvent = (ev: Event) => {
    if (ev.type !== NOTIFICATION_TARGET_EVENT) return send.call(window, ev);
    target = (ev as CustomEvent<NotificationTarget>).detail;
    return true;
  };
  try { o.toasts[0].onClick?.(); } finally { window.dispatchEvent = send; }
  const back = decodeNotificationTarget(JSON.stringify(target));
  if (back?.screen !== 'cloud' || back.folderId !== id(o, FOLDER)) throw new Error(`Antippen führt nach ${JSON.stringify(target)}`);
  (await deleteAnswerScreen(signal, o, back.folderId)).done();
}

export async function askedAgain(signal: AbortSignal, p: CloudProbe): Promise<void> {
  await p.ask('eins');
  const says = await mustSay(signal, p, 'eins', 'pending', 'nach der zweiten Anfrage');
  if (says.includes('Testlauf:')) throw new Error('an der neuen Anfrage steht noch der alte Grund');
}

export async function acceptedStays(signal: AbortSignal, o: DeleteAnswer, p: CloudProbe): Promise<void> {
  const before = o.toasts.length;
  answer(o, 'eins', true, REASON);
  if (readSpaceRecord('file', id(o, inHouse('eins')))) throw new Error('die Datei liegt noch im Haus-Verzeichnis');
  const says = await mustSay(signal, p, 'eins', 'accepted', 'nach dem Löschen im Haus');
  if (!says.includes(t('spaceCloud.deleteRequestReason', { reason: REASON }))) throw new Error('auch beim Annehmen gehört der Grund an die Datei');
  await toldTimes(signal, o, before + (mayTell() ? 1 : 0), 'nach dem Löschen im Haus');
}

export async function declinedBare(signal: AbortSignal, o: DeleteAnswer, p: CloudProbe): Promise<void> {
  createSpaceCloudFileDeleteRequest(HOUSE, id(o, inHouse('zwei')), '');
  await mustSay(signal, p, 'zwei', 'pending', 'nach der Anfrage');
  const before = o.toasts.length;
  answer(o, 'zwei', false, '');
  await mustSay(signal, p, 'zwei', 'rejected', 'nach der Ablehnung ohne Begründung');
  if ((p.line('zwei')?.children.length ?? 0) !== 1) throw new Error(`ohne Begründung steht „${p.line('zwei')?.textContent}" an der Datei`);
  await toldTimes(signal, o, before + (mayTell() ? 1 : 0), 'nach der Ablehnung ohne Begründung');
}

/** Another member's request for the same file lies here from before 7102, and its answer comes: not taken, nothing of it shown or told. */
export async function othersStaySilent(signal: AbortSignal, o: DeleteAnswer, p: CloudProbe): Promise<void> {
  const before = o.toasts.length;
  const at = new Date(Date.now() + 1_000).toISOString();
  const rec: SpaceIndexFileDeleteRequestRecord = {
    id: `testlauf-fremd-${o.run}`, spaceId: HOUSE, updatedAt: at, spaceFileId: id(o, inHouse('zwei')), requestedByDeviceId: 'testlauf-anderes-mitglied',
    reason: '', status: 'pending', decidedByDeviceId: '', decidedAt: '', decidedReason: '', createdAt: at,
  };
  const later = new Date(Date.now() + 2_000).toISOString();
  if (!internalSaveSpaceRecord('fileDeleteRequest', rec)) throw new Error('die fremde Anfrage wurde nicht abgelegt');
  if (storeAllowedRecord('fileDeleteRequest', { ...rec, updatedAt: later, status: 'accepted', decidedByDeviceId: ADMIN, decidedAt: later, decidedReason: 'fremd' })) throw new Error('die Antwort an ein anderes Mitglied wurde hier abgelegt');
  await toldTimes(signal, o, before, 'nach der Antwort an ein anderes Mitglied');
  await mustSay(signal, p, 'zwei', 'rejected', 'nach der Antwort an ein anderes Mitglied');
  internalRemoveSpaceRecord('fileDeleteRequest', HOUSE, rec.id);
}

export async function housesOff(signal: AbortSignal, o: DeleteAnswer, p: CloudProbe): Promise<void> {
  await p.ask('zwei');
  await mustSay(signal, p, 'zwei', 'pending', 'nach der Anfrage');
  const before = o.toasts.length;
  saveNotifSettings({ ...loadNotifSettings(), spaces: false });
  answer(o, 'zwei', false, 'still');
  await mustSay(signal, p, 'zwei', 'rejected', 'mit ausgeschalteten Haus-Meldungen');
  await toldTimes(signal, o, before, 'mit ausgeschalteten Haus-Meldungen');
}
