/**
 * 7106 (cards 6 6.74, 10 10.7) — the folder of a room offers what its ticks
 * allow, and the others take it, run by `house.folder-ticks`.
 *
 * The real „Wolke" tab of the made-up house of `house.delete-offers`; this
 * device is a plain member with one tick at a time (laid straight into this
 * device's own list of ticks, taken out at the end). What it
 * signs goes through the check of every receiving device
 * (`incomingWrite`, `decideWrite`); the house is gone before a send, so
 * nothing leaves the device. Two accounts: `house.folder-ticks-pair`.
 */
import i18n from '@/i18n/i18n';
import {
  decideWrite, incomingWrite, internalRemoveSpaceRecord, internalSaveSpaceRecord, readSpaceRecord, saveAndBroadcastSpaceRecord, SPACE_INDEX_CHANGE_EVENTS,
  SPACE_INDEX_UNSIGNED_EVENT, type SpaceIndexFileRecord,
} from '@/app/lib/space-cloud-index-sync';
import { deleteSpaceFile, restoreSpaceFile } from '@/app/lib/space-cloud-api';
import { ROOM_RIGHTS_CHANGED_EVENT, ROOM_RIGHTS_KEY, roomRightId, type RoomCloudRightRecord } from '@/app/lib/space-room-rights-sync';
import { readLocal, writeLocal } from '@/app/lib/local-store';
import { back, button, HOUSE, into, menuOf, offersOpen, ROOM, fileIn, until, type OffersProbe, type OffersWho } from '@/app/lib/testmode/house-delete-offers-check';
import { dropMadeUpHouse, NOBODY, type MadeUpHouse } from '@/app/lib/testmode/made-up-house';

const t = (k: string, o?: Record<string, unknown>) => i18n.t(k, o) as string;
const ROOM_ID = 'testlauf-haekchen-raum';
const TICKER = 'testlauf-loescher';
const SUB = 'Testlauf Unterordner';
const TAG = 'testlauf-alt';
type Ticks = 'upload' | 'delete' | 'none';

export interface TicksProbe { p: OffersProbe; file: string; as(how?: Partial<MadeUpHouse>): void; done(): void }

const rights = (k: Ticks) => ({ canSee: true, canUpload: k === 'upload', canDelete: k === 'delete' });

const otherTicks = () => (JSON.parse(readLocal(ROOM_RIGHTS_KEY) ?? '[]') as RoomCloudRightRecord[]).filter((r) => r.spaceId !== HOUSE);

/** Gives these members their ticks in the made-up room, everyone else there none. */
function tick(x: TicksProbe, who: Record<string, Ticks>): void {
  const updatedAt = new Date().toISOString();
  const mine = Object.entries(who).map(([memberDeviceId, k]) => ({
    id: roomRightId(ROOM_ID, memberDeviceId), spaceId: HOUSE, roomId: ROOM_ID, memberDeviceId, ...rights(k), updatedAt,
  }));
  writeLocal(ROOM_RIGHTS_KEY, JSON.stringify([...otherTicks(), ...mine]));
  x.as();
  window.dispatchEvent(new Event(ROOM_RIGHTS_CHANGED_EVENT));
}

export async function ticksOpen(signal: AbortSignal, who: OffersWho): Promise<TicksProbe> {
  const p = await offersOpen(signal, who, false);
  const x: TicksProbe = {
    p, file: `${p.room}-datei`,
    as: (how = {}) => p.as({ role: 'member', others: [TICKER], room: { id: ROOM_ID, folder: p.room }, ...how }),
    done: () => {
      if (readLocal(ROOM_RIGHTS_KEY) !== null) writeLocal(ROOM_RIGHTS_KEY, JSON.stringify(otherTicks()));
      p.done();
    },
  };
  try {
    const at = new Date().toISOString();
    const body = { storageProvider: 'custom-s3', mimeType: 'text/plain', sizeBytes: 8, mlsEpoch: null, folderKeyId: null, createdByDeviceId: NOBODY, createdAt: at };
    const laid = [
      internalSaveSpaceRecord('folder', { id: `${p.room}-unter`, spaceId: HOUSE, updatedAt: at, parentFolderId: p.room, name: SUB, createdByDeviceId: NOBODY, createdAt: at }),
      internalSaveSpaceRecord('fileTag', { id: `${x.file}:${TAG}`, spaceId: HOUSE, updatedAt: at, fileId: x.file, tag: TAG }),
      internalSaveSpaceRecord('fileVersion', { ...body, id: `${x.file}-v1`, spaceId: HOUSE, updatedAt: at, fileId: x.file, storageKey: 'testlauf/v1', archivedAt: at }),
    ];
    if (laid.includes(false)) throw new Error('die Haus-Wolke nahm die Prüf-Einträge nicht an');
    x.as();
    return x;
  } catch (e) { x.done(); throw e; }
}

const EDITS = ['spaceCloud.setDeletableAfter', 'cloud.versions.menu', 'cloud.tags.menu'];
const dotsOf = (x: TicksProbe, name: string) => button(x.p.host, t('spaceCloud.entryMenu', { name }));
const plus = (x: TicksProbe) => button(x.p.host, t('spaceCloud.newEntry'));

/** The menu shows exactly these of the changes and „Löschen". */
async function offered(x: TicksProbe, what: string, edits: boolean, remove: boolean): Promise<void> {
  const menu = await menuOf(x.p, fileIn(ROOM));
  for (const k of EDITS) if (menu.includes(t(k)) !== edits) throw new Error(`${what}: „${t(k)}" ${edits ? 'fehlt' : 'steht'} im Menü der Datei`);
  if (menu.includes(t('spaceCloud.delete')) !== remove) throw new Error(`${what}: „${t('spaceCloud.delete')}" ${remove ? 'fehlt' : 'steht'} im Menü der Datei`);
  if (!!plus(x) !== edits) throw new Error(`${what}: der Knopf für neue Ordner und Dateien ${edits ? 'fehlt' : 'steht da'}`);
  if (!!dotsOf(x, SUB) !== edits) throw new Error(`${what}: das Menü am Unterordner ${edits ? 'fehlt' : 'steht da'}`);
}

/** Without a tick there: nothing but the download. */
export async function noTick(x: TicksProbe): Promise<void> {
  tick(x, { [x.p.who.deviceId]: 'none' });
  await into(x.p, ROOM);
  await until(x.p, 'ohne Häkchen steht noch ein Menü oder „+" im Ordner des Raums', () => !dotsOf(x, fileIn(ROOM)) && !dotsOf(x, SUB) && !plus(x));
  await back(x.p);
}

/** Only „löschen": the file can go to the trash and the one lying there back, nothing else is offered. */
export async function deleteTick(x: TicksProbe): Promise<void> {
  tick(x, { [x.p.who.deviceId]: 'delete' });
  await into(x.p, ROOM);
  await until(x.p, 'mit dem Häkchen „löschen" fehlt das Menü der Datei', () => dotsOf(x, fileIn(ROOM)));
  await offered(x, 'nur „löschen"', false, true);
  await back(x.p);
  const open = () => [...x.p.host.querySelectorAll('button')].find((b) => b.textContent?.trim() === t('spaceCloud.trash.title'));
  (await until(x.p, 'mit dem Häkchen „löschen" fehlt der Papierkorb', open)).click();
  const at = (key: string, name: string) => button(x.p.host, t(`spaceCloud.trash.${key}`, { name }));
  await until(x.p, 'im Papierkorb fehlt „Wiederherstellen" an der Datei des Raums', () => at('restoreAria', 'Testlauf weg Raum.txt'));
  if (x.p.host.textContent?.includes('Testlauf weg frei.txt')) throw new Error('der Papierkorb zeigt einem Mitglied eine Datei, die es nicht zurückholen darf');
  if (at('purgeAria', 'Testlauf weg Raum.txt')) throw new Error('im Papierkorb steht „Endgültig löschen" für ein einfaches Mitglied');
  (await until(x.p, 'der Weg zurück aus dem Papierkorb fehlt', () => x.p.host.querySelector<HTMLElement>('[data-device-back]'))).click();
}

/** Only „hochladen": every change is offered, „Löschen" is not; an old tag and an old version stay. */
export async function uploadTick(x: TicksProbe): Promise<void> {
  tick(x, { [x.p.who.deviceId]: 'upload' });
  await into(x.p, ROOM);
  await until(x.p, 'mit dem Häkchen „hochladen" fehlt „+" im Ordner des Raums', () => plus(x));
  await offered(x, 'nur „hochladen"', true, false);
  const sub = await menuOf(x.p, SUB);
  for (const k of ['spaceCloud.rename', 'spaceCloud.move']) if (!sub.includes(t(k))) throw new Error(`nur „hochladen": „${t(k)}" fehlt am Unterordner`);
  const sheet = async (item: string, title: string, there: (d: HTMLElement) => unknown): Promise<HTMLElement> => {
    const dots = await until(x.p, 'das Menü der Datei fehlt', () => dotsOf(x, fileIn(ROOM)));
    dots.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', button: 0 }));
    dots.click();
    (await until(x.p, `„${t(item)}" steht nicht im Menü`, () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.trim() === t(item)))).click();
    return until(x.p, `„${t(item)}" geht nicht auf`, () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((d) => d.textContent?.includes(t(title, { name: fileIn(ROOM) })) && there(d)));
  };
  const close = async (d: HTMLElement, words: string) => {
    button(d, t(words))?.click();
    await until(x.p, 'das Blatt geht nicht zu', () => !d.isConnected || d.getAttribute('data-state') === 'closed');
  };
  const tags = await sheet('cloud.tags.menu', 'cloud.tags.title', (d) => d.textContent?.includes(TAG));
  const cross = button(tags, t('cloud.tags.removeAria', { tag: TAG }));
  await close(tags, 'cloud.tags.close');
  if (cross) throw new Error('ohne „löschen" lässt sich ein altes Schlagwort entfernen, die anderen behielten es');
  const versions = await sheet('cloud.versions.menu', 'cloud.versions.title', (d) => d.textContent?.includes(t('cloud.versions.archivedBadge')));
  const named = (key: string) => {
    const [head, tail] = t(key, { date: '|' }).split('|');
    return [...versions.querySelectorAll('button')].filter((b) => { const n = b.getAttribute('aria-label') ?? ''; return n.startsWith(head) && n.endsWith(tail); });
  };
  const [bins, returns] = [named('cloud.versions.deleteAria'), named('cloud.versions.restoreAria')];
  await close(versions, 'cloud.versions.close');
  if (!returns.length) throw new Error('nur „hochladen": die alte Version lässt sich nicht zurückholen');
  if (bins.length) throw new Error('ohne „löschen" lässt sich eine alte Version löschen, die anderen behielten sie');
  await back(x.p);
}

const held = (x: TicksProbe) => readSpaceRecord<SpaceIndexFileRecord>('file', x.file)!;

/** `act` writes the file; the signed record, with the house gone before the send. */
async function signed(x: TicksProbe, act: () => unknown): Promise<SpaceIndexFileRecord> {
  const before = held(x).updatedAt;
  let unsigned = false;
  const gone = () => { if (held(x)?.updatedAt !== before) dropMadeUpHouse(HOUSE); };
  const noSeal = () => { unsigned = true; };
  for (const e of SPACE_INDEX_CHANGE_EVENTS) window.addEventListener(e, gone);
  window.addEventListener(SPACE_INDEX_UNSIGNED_EVENT, noSeal);
  try {
    await act();
    await until(x.p, 'die Änderung wurde nicht gespeichert und unterschrieben', () => unsigned || (held(x).updatedAt !== before && held(x).writeProof));
  } finally {
    for (const e of SPACE_INDEX_CHANGE_EVENTS) window.removeEventListener(e, gone);
    window.removeEventListener(SPACE_INDEX_UNSIGNED_EVENT, noSeal);
  }
  if (unsigned) throw new Error('dieses Gerät konnte die Änderung nicht unterschreiben');
  return held(x);
}

/** Would another member's device take this record, signed by `signer` (else as it is signed)? */
async function taken(record: SpaceIndexFileRecord, signer?: string): Promise<boolean> {
  const now = Date.now();
  const entry = await incomingWrite('file', record, HOUSE, now);
  if (!entry) throw new Error('der Nachweis des Eintrags hält nicht');
  return (await decideWrite(signer ? { ...entry, signerId: signer } : entry, now)) === 'allow';
}

/**
 * The mark alone is taken with „löschen", there and back; any other change is
 * not. A device without the file takes it only because its writer's proof
 * comes along; with an altered content that proof does not hold.
 */
export async function markTaken(x: TicksProbe): Promise<void> {
  const { deviceId: me, key } = x.p.who;
  tick(x, { [me]: 'upload' });
  const written = await signed(x, () => saveAndBroadcastSpaceRecord('file', { ...held(x), name: fileIn(ROOM), updatedAt: new Date(Date.now() + 1).toISOString(), createdByDeviceId: me }));
  tick(x, { [me]: 'delete' });
  const trashed = await signed(x, () => deleteSpaceFile(key, me, HOUSE, x.file));
  x.as();
  if (!trashed.deletedAt || !(await taken(trashed))) throw new Error('die anderen nehmen „in den Papierkorb" mit dem Häkchen „löschen" nicht an');
  const restored = await signed(x, () => restoreSpaceFile(key, me, HOUSE, x.file));
  x.as();
  if (restored.deletedAt || !(await taken(restored))) throw new Error('die anderen nehmen das Zurückholen mit dem Häkchen „löschen" nicht an');
  if (restored.markedOn?.updatedAt !== written.updatedAt) throw new Error('mit dem Zurückholen reist nicht mit, wer den Inhalt geschrieben hat');
  const renamed = await signed(x, () => saveAndBroadcastSpaceRecord('file', { ...restored, writeProof: undefined, name: 'Testlauf umbenannt.txt', updatedAt: new Date(Date.parse(restored.updatedAt) + 1).toISOString() }));
  x.as();
  if (!internalRemoveSpaceRecord('file', HOUSE, x.file)) throw new Error('die Prüf-Datei ließ sich nicht wegnehmen');
  // The writer has „hochladen" again, the one who marked has „löschen": as two people.
  tick(x, { [me]: 'delete', [TICKER]: 'delete' });
  if (await taken(restored)) throw new Error('ein Gerät ohne die Datei nimmt einen Inhalt an, dessen Schreiber dort nicht hochladen darf');
  tick(x, { [me]: 'upload', [TICKER]: 'delete' });
  if (!(await taken(restored, TICKER))) throw new Error('ein Gerät, das die Datei noch nicht hat, nimmt die zurückgeholte Datei nicht an');
  if (await taken(renamed, TICKER)) throw new Error('mit dem Häkchen „löschen" allein kommt ein neuer Name durch');
  tick(x, { [TICKER]: 'upload' });
  if (!(await taken(renamed, TICKER))) throw new Error('mit dem Häkchen „hochladen" kommt ein neuer Name nicht durch');
}
