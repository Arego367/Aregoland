/**
 * 7106 (cards 6 6.74, 10 10.7) — the folder of a room offers what its ticks
 * allow, and the others take it, run by `house.folder-ticks`.
 *
 * The real „Wolke" tab of the made-up house of `house.delete-offers`, drawn
 * with the rights of this device's role (house-cloud-tab.ts); this device is a
 * member with an ordinary role and one tick at a time, or a guest (7106e; laid straight into this
 * device's own list of ticks, taken out at the end). What it
 * signs goes through the check of every receiving device
 * (`incomingWrite`, `decideWrite`); the house is gone before a send, so
 * nothing leaves the device. Two accounts: `house.folder-ticks-pair`.
 */
import { createElement } from 'react';
import i18n from '@/i18n/i18n';
import {
  decideWrite, incomingWrite, internalRemoveSpaceRecord, internalSaveSpaceRecord, readSpaceRecord, saveAndBroadcastSpaceRecord, SPACE_INDEX_CHANGE_EVENTS,
  SPACE_INDEX_UNSIGNED_EVENT, type SpaceIndexFileRecord,
} from '@/app/lib/space-cloud-index-sync';
import { deleteSpaceFile, restoreSpaceFile } from '@/app/lib/space-cloud-api';
import { ROOM_RIGHTS_CHANGED_EVENT, ROOM_RIGHTS_KEY, roomRightId, type RoomCloudRightRecord } from '@/app/lib/space-room-rights-sync';
import { readLocal, writeLocal } from '@/app/lib/local-store';
import { back, button, HOUSE, into, menuOf, offersOpen, ROOM, fileIn, until, type OffersProbe, type OffersWho } from '@/app/lib/testmode/house-delete-offers-check';
import { openCloudTab, houseRole } from '@/app/lib/testmode/house-cloud-tab';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { houseCloudRights } from '@/app/lib/house-cloud-rights';
import { dropMadeUpHouse, NOBODY, type MadeUpHouse } from '@/app/lib/testmode/made-up-house';

const t = (k: string, o?: Record<string, unknown>) => i18n.t(k, o) as string;
const ROOM_ID = 'testlauf-haekchen-raum';
const TICKER = 'testlauf-loescher';
const SUB = 'Testlauf Unterordner';
const TAG = 'testlauf-alt';
type Ticks = 'upload' | 'delete' | 'none' | 'all';

export interface TicksProbe { p: OffersProbe; file: string; as(how?: Partial<MadeUpHouse>): void; done(): void }

const rights = (k: Ticks) => ({ canSee: true, canUpload: k === 'upload' || k === 'all', canDelete: k === 'delete' || k === 'all' });

const otherTicks = () => (JSON.parse(readLocal(ROOM_RIGHTS_KEY) ?? '[]') as RoomCloudRightRecord[]).filter((r) => r.spaceId !== HOUSE);

/** Gives these members their ticks in the made-up room, everyone else there none. */
function tick(x: TicksProbe, who: Record<string, Ticks>, how: Partial<MadeUpHouse> = {}): void {
  const updatedAt = new Date().toISOString();
  const mine = Object.entries(who).map(([memberDeviceId, k]) => ({
    id: roomRightId(ROOM_ID, memberDeviceId), spaceId: HOUSE, roomId: ROOM_ID, memberDeviceId, ...rights(k), updatedAt,
  }));
  writeLocal(ROOM_RIGHTS_KEY, JSON.stringify([...otherTicks(), ...mine]));
  x.as(how);
  window.dispatchEvent(new Event(ROOM_RIGHTS_CHANGED_EVENT));
}

export async function ticksOpen(signal: AbortSignal, who: OffersWho): Promise<TicksProbe> {
  const offers = await offersOpen(signal, who, false);
  // That tab is drawn with fixed rights: here the role decides.
  offers.host.remove();
  offers.as({ role: 'member' });
  const tab = await openCloudTab(signal, { spaceId: HOUSE, deviceId: who.deviceId, key: who.key });
  const p: OffersProbe = { ...offers, host: tab.host, done: () => { tab.done(); offers.done(); } };
  const x: TicksProbe = {
    p, file: `${p.room}-datei`,
    as: (how = {}) => {
      p.as({ role: 'member', others: [TICKER], room: { id: ROOM_ID, folder: p.room }, ...how });
      tab.draw();
    },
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
  const written = await signed(x, () => saveAndBroadcastSpaceRecord('file', { ...held(x), writeProof: undefined, name: fileIn(ROOM), updatedAt: new Date(Date.now() + 1).toISOString(), createdByDeviceId: me }));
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

/**
 * A guest with every tick (7106e): the tab offers nothing but the download,
 * no trash either, and the others take neither a change nor a deletion mark of
 * theirs; the founder's delegation changes nothing. With a role again, the
 * same ticks count.
 */
export async function guestReads(x: TicksProbe): Promise<void> {
  const { deviceId: me, key } = x.p.who;
  tick(x, { [me]: 'all' });
  await into(x.p, ROOM);
  await offered(x, 'mit einer Rolle und allen Häkchen', true, true);
  for (const authorised of [false, true]) {
    const how = { role: 'guest', authorised };
    const who = authorised ? 'ein Gast mit Vollmacht' : 'ein Gast mit allen Häkchen';
    tick(x, { [me]: 'all' }, how);
    if (houseCloudRights(houseRole(HOUSE, me)).canWrite) throw new Error('das Prüf-Haus führt dieses Gerät nicht als Gast');
    await until(x.p, `${who} bekommt im Ordner des Raums noch ein Menü oder „+"`, () => !dotsOf(x, fileIn(ROOM)) && !dotsOf(x, SUB) && !plus(x));
    if (!button(x.p.host, t('spaceCloud.downloadFile', { name: fileIn(ROOM) }))) throw new Error(`${who} kann die Datei nicht mehr herunterladen`);
  }
  await back(x.p);
  if ([...x.p.host.querySelectorAll('button')].some((b) => b.textContent?.trim() === t('spaceCloud.trash.title'))) throw new Error('ein Gast sieht den Papierkorb');

  tick(x, { [me]: 'all' });
  const written = await signed(x, () => saveAndBroadcastSpaceRecord('file', { ...held(x), writeProof: undefined, name: fileIn(ROOM), updatedAt: new Date(Date.now() + 1).toISOString(), createdByDeviceId: me }));
  tick(x, { [me]: 'all' });
  const trashed = await signed(x, () => deleteSpaceFile(key, me, HOUSE, x.file));
  for (const [record, what] of [[written, 'eine Änderung'], [trashed, '„in den Papierkorb"']] as const) {
    for (const authorised of [false, true]) {
      tick(x, { [me]: 'all' }, { role: 'guest', authorised });
      if (await taken(record)) throw new Error(`die anderen nehmen ${what} von einem Gast an`);
    }
    tick(x, { [me]: 'all' });
    if (!(await taken(record))) throw new Error(`die anderen nehmen ${what} mit einer Rolle und allen Häkchen nicht an`);
  }
  await signed(x, () => restoreSpaceFile(key, me, HOUSE, x.file));
}

/** „Raum-Wolke-Rechte": a guest's „Hochladen" and „Löschen" are off and cannot be switched on, and a line says why; with a role it is gone (7106e). */
export async function guestInSheet(x: TicksProbe): Promise<void> {
  const { default: RoomCloudRightsSheet } = await import('@/app/components/RoomCloudRightsSheet');
  const { root, done } = probeRoot(x.p.signal);
  const sheet = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((d) => d.getAttribute('data-state') !== 'closed' && d.textContent?.includes(t('spaceCloud.roomRights.title')));
  const why = t('spaceCloud.roomRights.guestReads');
  const on = (d: HTMLElement, key: string) => d.querySelector(`[role="switch"][aria-label="${t(`spaceCloud.roomRights.${key}`)}"]`) as HTMLButtonElement | null;
  try {
    tick(x, { [x.p.who.deviceId]: 'all' }, { role: 'guest', others: [] });
    root.render(createElement(RoomCloudRightsSheet, { open: true, onClose: () => {}, spaceId: HOUSE, actorDeviceId: NOBODY }));
    const d = await until(x.p, '„Raum-Wolke-Rechte" geht nicht auf', sheet);
    (await until(x.p, 'der Raum fehlt in „Raum-Wolke-Rechte"', () => [...d.querySelectorAll('button')].find((b) => b.textContent?.includes(ROOM)))).click();
    await until(x.p, 'bei einem Gast steht nicht, dass er nur lesen kann', () => d.textContent?.includes(why));
    for (const k of ['canUpload', 'canDelete']) {
      const s = on(d, k);
      if (!s) throw new Error(`der Schalter „${t(`spaceCloud.roomRights.${k}`)}" fehlt`);
      if (!s.disabled || s.getAttribute('aria-checked') !== 'false') throw new Error(`„${t(`spaceCloud.roomRights.${k}`)}" lässt sich bei einem Gast einschalten oder steht auf „an"`);
    }
    if (on(d, 'canSee')?.getAttribute('aria-checked') !== 'true') throw new Error('„Sehen" steht bei einem Gast nicht auf „an"');
    tick(x, { [x.p.who.deviceId]: 'all' }, { others: [] });
    await until(x.p, 'mit einer Rolle steht der Satz über Gäste noch da oder die Häkchen sind aus', () => !d.textContent?.includes(why) && ['canUpload', 'canDelete'].every((k) => on(d, k)?.getAttribute('aria-checked') === 'true'));
  } finally { done(); }
}
