/**
 * 6803 — the trash and the final delete of the cloud (card 10 10.16), run by
 * `connection.cloud-trash` through the app's own functions.
 *
 * Own cloud: one made-up folder with bookmarks. A bookmark has no bytes, so no
 * provider is needed and nothing is asked of one; the folder and what lies in
 * it are gone again at the end. The records take the usual way to the
 * account's own devices.
 *
 * House cloud: a made-up house whose storage no device holds. Its records are
 * laid straight into this device's index, without a proof and without a
 * message; no house of that id exists, so nobody is told anything either.
 * Only the dates of `deleteDateDialog` go the app's own way.
 */

import { createElement, type ReactElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import type { getSigningKey } from '@/app/auth/identity';
import { createFileBookmark, createFolder, deleteFile, deleteFolder, listFiles, listFolders, listTrashFiles, purgeFile, restoreFile, setUserFileDeletableAfter } from '@/app/lib/cloud-api';
import { decideSpaceCloudFileDeleteRequest, deleteSpaceFolder, listSpaceCloudFileDeleteRequests, purgeSpaceFile } from '@/app/lib/space-cloud-api';
import {
  internalRemoveSpaceRecord, internalSaveSpaceRecord, readSpaceRecord, readSpaceRecords, SPACE_INDEX_CHANGE_EVENTS,
  type SpaceIndexFileDeleteRequestRecord, type SpaceIndexFileRecord, type SpaceIndexFolderRecord,
} from '@/app/lib/space-cloud-index-sync';
import { dropMadeUpHouse, layMadeUpHouse } from '@/app/lib/testmode/made-up-house';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { mustReadOut } from '@/app/lib/testmode/row-read-out-check';

export const OWN_FOLDER = 'Testlauf Papierkorb';
const HOUSE = 'testlauf-papierkorb-haus';
/** A run lasts seconds; an older folder is left over from a page that ended in the middle. */
const LEFT_OVER_MS = 10 * 60_000;

export interface TrashWho { deviceId: string; key: ReturnType<typeof getSigningKey> }

const t = (k: string, o?: Record<string, unknown>) => i18n.t(k, o) as string;

// ── Own cloud ────────────────────────────────────────────────────────────────

export interface OwnTrash { folder: string; file: string }

export async function ownTrashOpen({ deviceId, key }: TrashWho): Promise<OwnTrash> {
  for (const f of await listFolders(deviceId, null)) {
    if (f.name === OWN_FOLDER && Date.now() - f.created_at > LEFT_OVER_MS) await deleteFolder(key, deviceId, f.id);
  }
  const folder = (await createFolder(key, deviceId, OWN_FOLDER, null)).id;
  const file = (await createFileBookmark(key, deviceId, { folder_id: folder, name: 'Testlauf 1', external_url: 'https://example.invalid/1' })).id;
  return { folder, file };
}

/** Where the file stands now: in its folder, in the trash. */
async function whereIs(who: TrashWho, folder: string, file: string): Promise<string> {
  const inFolder = (await listFiles(who.deviceId, folder)).some((f) => f.id === file);
  const inTrash = (await listTrashFiles(who.deviceId)).some((f) => f.id === file);
  return `${inFolder ? 'Ordner' : ''}${inFolder && inTrash ? '+' : ''}${inTrash ? 'Papierkorb' : ''}` || 'nirgends';
}

async function mustBe(who: TrashWho, folder: string, file: string, want: string, after: string): Promise<void> {
  const got = await whereIs(who, folder, file);
  if (got !== want) throw new Error(`${after}: die Datei liegt an der Stelle „${got}" statt „${want}"`);
}

export async function ownTrashDelete(who: TrashWho, o: OwnTrash): Promise<void> {
  await mustBe(who, o.folder, o.file, 'Ordner', 'nach dem Anlegen');
  await deleteFile(who.key, who.deviceId, o.file);
  await mustBe(who, o.folder, o.file, 'Papierkorb', 'nach dem Löschen');
}

export async function ownTrashRestore(who: TrashWho, o: OwnTrash): Promise<void> {
  await restoreFile(who.key, who.deviceId, o.file);
  await mustBe(who, o.folder, o.file, 'Ordner', 'nach dem Wiederherstellen');
}

/** The final delete of one file, and a folder that takes along what lies in it — also from the trash. */
export async function ownTrashPurge(who: TrashWho, o: OwnTrash): Promise<void> {
  await deleteFile(who.key, who.deviceId, o.file);
  await purgeFile(who.key, who.deviceId, o.file);
  await mustBe(who, o.folder, o.file, 'nirgends', 'nach dem endgültigen Löschen');
  const lay = async (n: number) => (await createFileBookmark(who.key, who.deviceId, { folder_id: o.folder, name: `Testlauf ${n}`, external_url: `https://example.invalid/${n}` })).id;
  const [open, trashed] = [await lay(2), await lay(3)];
  await deleteFile(who.key, who.deviceId, trashed);
  await deleteFolder(who.key, who.deviceId, o.folder);
  if ((await listFolders(who.deviceId, null)).some((f) => f.id === o.folder)) throw new Error('der gelöschte Ordner steht noch da');
  await mustBe(who, o.folder, open, 'nirgends', 'nach dem Löschen des Ordners');
  await mustBe(who, o.folder, trashed, 'nirgends', 'nach dem Löschen des Ordners (Datei im Papierkorb)');
}

export async function ownTrashTidy(who: TrashWho, o: OwnTrash): Promise<void> {
  await deleteFolder(who.key, who.deviceId, o.folder);
}

// ── House cloud ──────────────────────────────────────────────────────────────

export interface HouseTrash { folder: string; file: string; request: string }

export function houseTrashTidy(): void {
  dropMadeUpHouse(HOUSE);
  for (const kind of ['fileDeleteRequest', 'file', 'folder'] as const) {
    for (const r of readSpaceRecords(kind, HOUSE)) internalRemoveSpaceRecord(kind, HOUSE, r.id);
  }
}

/** A folder, a file at a storage this device has no access to, and an open request to delete it. */
export function houseTrashOpen(me: string): HouseTrash {
  houseTrashTidy();
  const at = new Date().toISOString();
  const id = crypto.randomUUID();
  const o: HouseTrash = { folder: `testlauf-ordner-${id}`, file: `testlauf-datei-${id}`, request: `testlauf-anfrage-${id}` };
  const folder: SpaceIndexFolderRecord = { id: o.folder, spaceId: HOUSE, updatedAt: at, parentFolderId: null, name: 'Testlauf Ordner', createdByDeviceId: me, createdAt: at };
  const file: SpaceIndexFileRecord = {
    id: o.file, spaceId: HOUSE, updatedAt: at, folderId: o.folder, name: 'testlauf.txt', mimeType: 'text/plain', sizeBytes: 8,
    storageProvider: 'custom-s3', storageKey: `testlauf/${id}`, createdByDeviceId: me, createdAt: at, mlsEpoch: null, folderKeyId: null,
    deletableAfter: null, recipientDeviceId: null, recipientUserFileId: null, recipientReceivedAt: null, deletedAt: null, retentionMode: null, retentionValue: null,
  };
  const request: SpaceIndexFileDeleteRequestRecord = {
    id: o.request, spaceId: HOUSE, updatedAt: at, spaceFileId: o.file, requestedByDeviceId: me, reason: '', status: 'pending',
    decidedByDeviceId: '', decidedAt: '', decidedReason: '', createdAt: at,
  };
  if (!internalSaveSpaceRecord('folder', folder) || !internalSaveSpaceRecord('file', file) || !internalSaveSpaceRecord('fileDeleteRequest', request)) throw new Error('die Haus-Wolke nahm die Prüf-Einträge nicht an');
  return o;
}

function allThere(o: HouseTrash, after: string): void {
  const gone = [
    !readSpaceRecord('folder', o.folder) && 'der Ordner', !readSpaceRecord('file', o.file) && 'die Datei',
    !listSpaceCloudFileDeleteRequests(HOUSE, 'pending').some((r) => r.id === o.request) && 'die offene Anfrage',
  ].filter(Boolean);
  if (gone.length) throw new Error(`${after}: ohne den Speicher des Hauses verschwand ${gone.join(', ')}`);
}

/** Without the house storage nothing is deleted: the bytes would stay behind with nothing pointing at them. */
export async function houseTrashNoStorage({ deviceId, key }: TrashWho, o: HouseTrash): Promise<void> {
  const ways: Array<[string, () => Promise<unknown>]> = [
    ['endgültig löschen', () => purgeSpaceFile(key, deviceId, HOUSE, o.file)],
    ['Ordner löschen', () => deleteSpaceFolder(key, deviceId, HOUSE, o.folder)],
    ['Anfrage annehmen', () => decideSpaceCloudFileDeleteRequest(deviceId, HOUSE, o.request, 'accept', '')],
  ];
  for (const [name, run] of ways) {
    const said = await run().then(() => 'kein Fehler', (e: unknown) => (e instanceof Error ? e.message : String(e)));
    if (said !== 'purge_secret_missing') throw new Error(`${name}: „${said}" statt der Meldung, dass der Speicher fehlt`);
    allThere(o, name);
  }
}

export const SCREEN = 'position:fixed;left:-10000px;top:0;width:390px;height:844px;overflow:auto';

/** Looks until something is there, at most 5 s; `what` is the red. */
export const lookFor = (signal: AbortSignal) => async <T>(what: string, look: () => T | null | undefined | false): Promise<T> => {
  for (const end = Date.now() + 5_000; ;) {
    const hit = look();
    if (hit) return hit;
    if (signal.aborted || Date.now() > end) throw new Error(what);
    await new Promise((r) => setTimeout(r, 50));
  }
};

export const button = (at: ParentNode, words: string) => [...at.querySelectorAll('button')].find((b) => b.textContent?.trim() === words || b.getAttribute('aria-label') === words);

/**
 * The real „Wolke" tab of a house: „Annehmen und löschen" without the storage
 * says why IN the open dialog, and a sync reload behind it leaves it there
 * (P5: until 6803 the words stood behind the overlay, or nowhere).
 */
export async function houseTrashDialog(signal: AbortSignal, { deviceId, key }: TrashWho, o: HouseTrash): Promise<void> {
  const { default: SpaceCloudTab } = await import('@/app/components/SpaceCloudTab');
  const { host, root, done } = probeRoot(signal, SCREEN);
  const until = lookFor(signal);
  const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"],[role="alertdialog"]')]
    .find((d) => d.getAttribute('data-state') !== 'closed' && d.textContent?.includes(t('spaceCloud.deleteRequestDecideTitle')));
  const reason = t('spaceCloud.purgeNeedsBridge');
  try {
    // 7102: only whose decision the whole house takes is offered it.
    layMadeUpHouse({ id: HOUSE, me: deviceId, role: 'admin', authorised: true });
    flushSync(() => root.render(createElement(SpaceCloudTab, {
      spaceId: HOUSE, spaceName: 'Testlauf', actorDeviceId: deviceId, signingKey: key, canWrite: true, canDelete: true,
    })));
    (await until('der Ordner steht nicht in der Haus-Wolke', () => button(host, t('spaceCloud.openFolder', { name: 'Testlauf Ordner' })))).click();
    (await until('die Datei trägt die Lösch-Anfrage nicht', () => button(host, t('spaceCloud.deleteRequestMarker')))).click();
    const d = await until('das Fenster zur Lösch-Anfrage geht nicht auf', dialog);
    (await until('„Annehmen und löschen" fehlt', () => button(d, t('spaceCloud.deleteRequestAccept')))).click();
    await until('das offene Fenster sagt nicht, dass der Speicher des Hauses fehlt', () => dialog()?.textContent?.includes(reason));
    for (const ev of SPACE_INDEX_CHANGE_EVENTS) window.dispatchEvent(new Event(ev));
    await new Promise((r) => setTimeout(r, 500));
    if (!dialog()?.textContent?.includes(reason)) throw new Error('nach einem Abgleich im Hintergrund ist die Meldung im Fenster weg');
    allThere(o, 'im Fenster angenommen');
  } finally {
    done();
    dropMadeUpHouse(HOUSE);
  }
}

// ── The delete date ──────────────────────────────────────────────────────────

const DATE = '2031-05-04';

/**
 * 6877: „Lösch-Datum setzen" on the real screens, own cloud and house cloud.
 * „Speichern" keeps the date the window shows, „Lösch-Datum entfernen" takes it
 * away — until 6877 that button saved the old date once more.
 */
export async function deleteDateDialog(signal: AbortSignal, { deviceId, key }: TrashWho, own: OwnTrash): Promise<void> {
  await setUserFileDeletableAfter(key, deviceId, own.file, DATE);
  const ownDate = async () => (await listFiles(deviceId, own.folder)).find((f) => f.id === own.file)?.deletable_after ?? null;
  const { default: CloudScreen } = await import('@/app/components/CloudScreen');
  const nothing = () => {};
  await dateOn(signal, 'eigene Wolke', 'cloud', OWN_FOLDER, 'Testlauf 1', ownDate, createElement(CloudScreen, {
    onBack: nothing, onOpenProfile: nothing, onOpenQRCode: nothing, onOpenSettings: nothing, onOpenCloudSettings: nothing,
  }));

  const house = houseTrashOpen(deviceId);
  try {
    // 7118: the date is offered only where the members of the house take the change (7106).
    layMadeUpHouse({ id: HOUSE, me: deviceId, role: 'admin', authorised: true });
    const file = readSpaceRecord<SpaceIndexFileRecord>('file', house.file);
    if (!file || !internalSaveSpaceRecord('file', { ...file, updatedAt: new Date().toISOString(), deletableAfter: DATE })) throw new Error('die Haus-Wolke nahm das Lösch-Datum nicht an');
    const houseDate = async () => readSpaceRecord<SpaceIndexFileRecord>('file', house.file)?.deletableAfter ?? null;
    const { default: SpaceCloudTab } = await import('@/app/components/SpaceCloudTab');
    await dateOn(signal, 'Haus-Wolke', 'spaceCloud', 'Testlauf Ordner', 'testlauf.txt', houseDate, createElement(SpaceCloudTab, {
      spaceId: HOUSE, spaceName: 'Testlauf', actorDeviceId: deviceId, signingKey: key, canWrite: true, canDelete: true,
    }));
  } finally {
    houseTrashTidy();
  }
}

async function dateOn(
  signal: AbortSignal, where: string, words: 'cloud' | 'spaceCloud', folder: string, name: string,
  stored: () => Promise<string | null>, screen: ReactElement,
): Promise<void> {
  const until = lookFor(signal);
  const title = t(`${words}.setDeletableAfter`);
  const { host, root, done } = probeRoot(signal, SCREEN);
  const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')]
    .find((d) => d.getAttribute('data-state') !== 'closed' && button(d, t(`${words}.setDeletableAfterClear`)));
  const press = async (label: string) => {
    const dots = await until(`${where}: das Menü der Datei fehlt`, () => button(host, t(`${words}.entryMenu`, { name })));
    dots.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', button: 0 }));
    dots.click();
    (await until(`${where}: „${title}" fehlt im Menü`, () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.trim() === title))).click();
    const d = await until(`${where}: das Fenster zum Lösch-Datum geht nicht auf`, dialog);
    (await until(`${where}: „${label}" fehlt im Fenster`, () => button(d, label))).click();
    await until(`${where}: nach „${label}" bleibt das Fenster offen`, () => !dialog());
  };
  try {
    flushSync(() => root.render(screen));
    (await until(`${where}: der Ordner steht nicht da`, () => button(host, t(`${words}.openFolder`, { name: folder })))).click();
    await press(t('common.save'));
    if (await stored() !== DATE) throw new Error(`${where}: nach dem Speichern steht „${await stored()}" statt „${DATE}"`);
    // 7088: the file's size and dates reach a screen reader too.
    mustReadOut(host, where);
    await press(t(`${words}.setDeletableAfterClear`));
    if (await stored() !== null) throw new Error(`${where}: „${t(`${words}.setDeletableAfterClear`)}" ließ das Datum „${await stored()}" stehen`);
  } finally {
    done();
  }
}
