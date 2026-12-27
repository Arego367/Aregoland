/**
 * 7102 (cards 6 6.74, 10 10.7) — the house cloud offers only what the other
 * members' devices accept, run by `house.delete-offers`.
 *
 * The real „Wolke" tab of a made-up house (made-up-house.ts) with a file
 * outside every room, a file in a room's folder, one of that folder in the
 * trash, and an open request to delete the first. Until 7102 every admin was
 * offered the decision, and the others dropped it.
 */
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import type { getSigningKey } from '@/app/auth/identity';
import {
  internalRemoveSpaceRecord, internalSaveSpaceRecord, readSpaceRecords,
  type SpaceIndexFileDeleteRequestRecord, type SpaceIndexFileRecord, type SpaceIndexFolderRecord,
} from '@/app/lib/space-cloud-index-sync';
import { mayDecideDeleteRequests } from '@/app/lib/space-room-cloud';
import { dropMadeUpHouse, layMadeUpHouse, NOBODY, type MadeUpHouse } from '@/app/lib/testmode/made-up-house';
import { probeRoot } from '@/app/lib/testmode/probe-root';

const HOUSE = 'testlauf-loeschknoepfe-haus';
const REASON = 'Testlauf: bitte löschen';
const SCREEN = 'position:fixed;left:-10000px;top:0;width:390px;height:844px;overflow:auto';
const t = (k: string, o?: Record<string, unknown>) => i18n.t(k, o) as string;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface OffersWho { deviceId: string; key: ReturnType<typeof getSigningKey> }
export interface OffersProbe { as(how: Partial<MadeUpHouse>): void; free: string; room: string; host: HTMLElement; signal: AbortSignal; who: OffersWho; house: MadeUpHouse; done(): void }

function tidy(): void {
  for (const kind of ['fileDeleteRequest', 'file', 'folder'] as const) {
    for (const r of readSpaceRecords(kind, HOUSE)) internalRemoveSpaceRecord(kind, HOUSE, r.id);
  }
  dropMadeUpHouse(HOUSE);
}

async function until<T>(p: { signal: AbortSignal }, what: string, look: () => T | null | undefined | false): Promise<T> {
  for (const end = Date.now() + 5_000; ;) {
    const hit = look();
    if (hit) return hit;
    if (p.signal.aborted || Date.now() > end) throw new Error(what);
    await wait(50);
  }
}
const button = (at: ParentNode, words: string) => [...at.querySelectorAll('button')].find((b) => b.textContent?.trim() === words || b.getAttribute('aria-label') === words);

const FREE = 'Testlauf frei';
const ROOM = 'Testlauf Raum';
const fileIn = (folder: string) => `${folder}.txt`;

export async function offersOpen(signal: AbortSignal, who: OffersWho): Promise<OffersProbe> {
  tidy();
  const run = crypto.randomUUID();
  const at = new Date().toISOString();
  const [free, room] = [`testlauf-frei-${run}`, `testlauf-raum-${run}`];
  const folder = (id: string, name: string): SpaceIndexFolderRecord => ({ id, spaceId: HOUSE, updatedAt: at, parentFolderId: null, name, createdByDeviceId: NOBODY, createdAt: at });
  const file = (id: string, folderId: string, name: string, deletedAt: string | null): SpaceIndexFileRecord => ({
    id, spaceId: HOUSE, updatedAt: at, folderId, name, mimeType: 'text/plain', sizeBytes: 8, storageProvider: 'custom-s3', storageKey: `testlauf/${id}`,
    createdByDeviceId: NOBODY, createdAt: at, mlsEpoch: null, folderKeyId: null, deletableAfter: null, recipientDeviceId: null, recipientUserFileId: null,
    recipientReceivedAt: null, deletedAt, retentionMode: null, retentionValue: null,
  });
  const request: SpaceIndexFileDeleteRequestRecord = {
    id: `testlauf-anfrage-${run}`, spaceId: HOUSE, updatedAt: at, spaceFileId: `${free}-datei`, requestedByDeviceId: NOBODY, reason: REASON, status: 'pending',
    decidedByDeviceId: '', decidedAt: '', decidedReason: '', createdAt: at,
  };
  const laid = [
    internalSaveSpaceRecord('folder', folder(free, FREE)), internalSaveSpaceRecord('folder', folder(room, ROOM)),
    internalSaveSpaceRecord('file', file(`${free}-datei`, free, fileIn(FREE), null)), internalSaveSpaceRecord('file', file(`${room}-datei`, room, fileIn(ROOM), null)),
    internalSaveSpaceRecord('file', file(`${free}-weg`, free, 'Testlauf weg frei.txt', at)), internalSaveSpaceRecord('file', file(`${room}-weg`, room, 'Testlauf weg Raum.txt', at)),
    internalSaveSpaceRecord('fileDeleteRequest', request),
  ];
  const house: MadeUpHouse = { id: HOUSE, me: who.deviceId, role: 'admin', room: { id: `${room}-id`, folder: room } };
  try {
    if (laid.includes(false)) throw new Error('die Haus-Wolke nahm die Prüf-Einträge nicht an');
    layMadeUpHouse(house);
    const { default: SpaceCloudTab } = await import('@/app/components/SpaceCloudTab');
    const { host, root, done } = probeRoot(signal, SCREEN);
    flushSync(() => root.render(createElement(SpaceCloudTab, {
      spaceId: HOUSE, spaceName: 'Testlauf', actorDeviceId: who.deviceId, signingKey: who.key, canWrite: true, canDelete: true,
    })));
    return {
      free, room, host, signal, who, house,
      as: (how) => layMadeUpHouse({ ...house, ...how }),
      done: () => { done(); tidy(); },
    };
  } catch (e) { tidy(); throw e; }
}

async function into(p: OffersProbe, folder: string): Promise<void> {
  (await until(p, `der Ordner „${folder}" steht nicht da`, () => button(p.host, t('spaceCloud.openFolder', { name: folder })))).click();
  await until(p, `die Datei in „${folder}" steht nicht da`, () => button(p.host, t('spaceCloud.downloadFile', { name: fileIn(folder) })));
}
async function back(p: OffersProbe): Promise<void> {
  (await until(p, 'der Weg zurück fehlt', () => button(p.host, 'Testlauf'))).click();
  await until(p, 'die Ordner stehen nicht wieder da', () => button(p.host, t('spaceCloud.openFolder', { name: FREE })));
}

/** The words of an entry's menu, opened by a touch and closed again. */
async function menuOf(p: OffersProbe, name: string): Promise<string[]> {
  const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  const dots = await until(p, `das Menü von „${name}" fehlt`, () => button(p.host, t('spaceCloud.entryMenu', { name })));
  dots.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', button: 0 }));
  dots.click();
  await until(p, `das Menü von „${name}" geht nicht auf`, () => items().length > 0);
  const words = items().map((m) => m.textContent?.trim() ?? '');
  items()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await until(p, `das Menü von „${name}" geht nicht zu`, () => items().length === 0);
  return words;
}

const marker = (p: OffersProbe) => button(p.host, t('spaceCloud.deleteRequestMarker'));

/** An admin without the founder's authorisation: no decision, neither at the file nor in its menu; a delete outside rooms counts, so it stays. */
export async function adminMayNotDecide(p: OffersProbe): Promise<void> {
  await into(p, FREE);
  await wait(400);
  if (marker(p)) throw new Error('ein Admin ohne Vollmacht bekommt die Lösch-Anfrage zum Entscheiden');
  const menu = await menuOf(p, fileIn(FREE));
  if (menu.includes(t('spaceCloud.deleteRequestDecideTitle'))) throw new Error('im Menü steht „Lösch-Anfrage entscheiden" für einen Admin ohne Vollmacht');
  if (!menu.includes(t('spaceCloud.delete'))) throw new Error('einem Admin fehlt das Löschen außerhalb der Räume');
  await back(p);
}

/** The authorisation arrives while the view is open: the decision appears and opens; it goes when the authorisation has run out. */
export async function authorisedDecides(p: OffersProbe): Promise<void> {
  await into(p, FREE);
  p.as({ authorised: true });
  const at = await until(p, 'mit der Vollmacht des Gründers erscheint die Lösch-Anfrage nicht', () => marker(p));
  const menu = await menuOf(p, fileIn(FREE));
  if (!menu.includes(t('spaceCloud.deleteRequestDecideTitle'))) throw new Error('mit Vollmacht fehlt „Lösch-Anfrage entscheiden" im Menü');
  at.click();
  const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((d) => d.getAttribute('data-state') !== 'closed' && d.textContent?.includes(REASON));
  await until(p, 'das Fenster zum Entscheiden geht nicht auf', dialog);
  p.as({ authorised: 'ended' });
  await until(p, 'nach dem Ende der Vollmacht bleibt das Fenster zum Entscheiden offen', () => !dialog());
  await until(p, 'nach dem Ende der Vollmacht steht die Lösch-Anfrage noch da', () => !marker(p));
  await back(p);
}

/** The founder can always decide. In one stretch: a house of this device's own never stands in the list between two turns. */
export function founderDecides(p: OffersProbe): void {
  try {
    p.as({ founder: p.who.deviceId, role: 'founder' });
    if (!mayDecideDeleteRequests(HOUSE)) throw new Error('der Gründer darf nicht über die Lösch-Anfrage entscheiden');
    p.as({ role: 'member' });
    if (mayDecideDeleteRequests(HOUSE)) throw new Error('ein einfaches Mitglied darf über die Lösch-Anfrage entscheiden');
  } finally { p.as({}); }
}

/** In a room's folder the tick there counts, also for an admin; with the authorisation everything stands there. */
export async function roomNeedsTick(p: OffersProbe): Promise<void> {
  p.as({});
  await into(p, ROOM);
  if ((await menuOf(p, fileIn(ROOM))).includes(t('spaceCloud.delete'))) throw new Error('im Ordner eines Raums steht „Löschen" für einen Admin ohne Häkchen dort');
  p.as({ authorised: true });
  await wait(400);
  if (!(await menuOf(p, fileIn(ROOM))).includes(t('spaceCloud.delete'))) throw new Error('mit Vollmacht fehlt „Löschen" im Ordner des Raums');
  p.as({});
  await back(p);
}

export async function trashNeedsTick(p: OffersProbe): Promise<void> {
  p.as({});
  (await until(p, 'der Papierkorb fehlt', () => [...p.host.querySelectorAll('button')].find((b) => b.textContent?.trim() === t('spaceCloud.trash.title')))).click();
  const at = (key: string, name: string) => button(p.host, t(`spaceCloud.trash.${key}`, { name }));
  await until(p, 'im Papierkorb fehlen die Knöpfe an einer Datei außerhalb der Räume', () => at('purgeAria', 'Testlauf weg frei.txt') && at('restoreAria', 'Testlauf weg frei.txt'));
  if (at('purgeAria', 'Testlauf weg Raum.txt') || at('restoreAria', 'Testlauf weg Raum.txt')) throw new Error('im Papierkorb stehen Knöpfe an der Datei eines Raums, die die anderen ablehnen');
  p.as({ authorised: true });
  await until(p, 'mit Vollmacht fehlen die Knöpfe im Papierkorb', () => at('purgeAria', 'Testlauf weg Raum.txt') && at('restoreAria', 'Testlauf weg Raum.txt'));
}
