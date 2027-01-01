/**
 * 7102 (cards 6 6.74, 10 10.7) — the house cloud offers only what the other
 * members' devices accept, run by `house.delete-offers`.
 *
 * The real „Wolke" tab of a made-up house (made-up-house.ts) with a file
 * outside every room, a file in a room's folder, one of that folder in the
 * trash, and an open request to delete the first. Until 7102 every admin was
 * offered the decision, and the others dropped it. Every device of a person
 * whose decision counts may decide (7102e): this device stands as the second
 * one of a made-up member.
 */
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import type { getSigningKey } from '@/app/auth/identity';
import {
  indexRecipients, internalRemoveSpaceRecord, internalSaveSpaceRecord, readSpaceRecord, readSpaceRecords, SPACE_INDEX_CHANGE_EVENTS, SPACE_INDEX_UNSIGNED_EVENT,
  type SpaceIndexFileDeleteRequestRecord, type SpaceIndexFileRecord, type SpaceIndexFolderRecord,
} from '@/app/lib/space-cloud-index-sync';
import { mayDecideDeleteRequests, mayDeviceWriteIndexRecord } from '@/app/lib/space-room-cloud';
import { upkeepRoleDelegations } from '@/app/lib/role-delegation-upkeep';
import { clearDelegationPolicy, onDelegationPolicyChange, saveDelegationPolicy } from '@/app/lib/space-cloud-delegation-policy';
import { dropMadeUpHouse, layMadeUpHouse, NOBODY, type MadeUpHouse } from '@/app/lib/testmode/made-up-house';
import { probeRoot } from '@/app/lib/testmode/probe-root';

export const HOUSE = 'testlauf-loeschknoepfe-haus';
const REASON = 'Testlauf: bitte löschen';
const SCREEN = 'position:fixed;left:-10000px;top:0;width:390px;height:844px;overflow:auto';
const t = (k: string, o?: Record<string, unknown>) => i18n.t(k, o) as string;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface OffersWho { deviceId: string; key: ReturnType<typeof getSigningKey> }
export interface OffersProbe { as(how: Partial<MadeUpHouse>): void; free: string; room: string; request: SpaceIndexFileDeleteRequestRecord; host: HTMLElement; signal: AbortSignal; who: OffersWho; house: MadeUpHouse; done(): void }

function tidy(): void {
  for (const kind of ['fileDeleteRequest', 'file', 'folder'] as const) {
    for (const r of readSpaceRecords(kind, HOUSE)) internalRemoveSpaceRecord(kind, HOUSE, r.id);
  }
  dropMadeUpHouse(HOUSE);
}

export async function until<T>(p: { signal: AbortSignal }, what: string, look: () => T | null | undefined | false): Promise<T> {
  for (const end = Date.now() + 5_000; ;) {
    const hit = look();
    if (hit) return hit;
    if (p.signal.aborted || Date.now() > end) throw new Error(what);
    await wait(50);
  }
}
export const button = (at: ParentNode, words: string) => [...at.querySelectorAll('button')].find((b) => b.textContent?.trim() === words || b.getAttribute('aria-label') === words);

export const FREE = 'Testlauf frei';
export const ROOM = 'Testlauf Raum';
export const fileIn = (folder: string) => `${folder}.txt`;

/** `canDelete`: the tab as an admin's role gives it, else a plain member's. */
export async function offersOpen(signal: AbortSignal, who: OffersWho, canDelete = true): Promise<OffersProbe> {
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
      spaceId: HOUSE, spaceName: 'Testlauf', actorDeviceId: who.deviceId, signingKey: who.key, canWrite: true, canDelete,
    })));
    return {
      free, room, request, host, signal, who, house,
      // A device that may not decide drops the request when the view asks (7102b): it comes anew with each house.
      as: (how) => {
        layMadeUpHouse({ ...house, ...how });
        if (!readSpaceRecord('fileDeleteRequest', request.id)) internalSaveSpaceRecord('fileDeleteRequest', request);
      },
      done: () => { done(); tidy(); },
    };
  } catch (e) { tidy(); throw e; }
}

export async function into(p: OffersProbe, folder: string): Promise<void> {
  (await until(p, `der Ordner „${folder}" steht nicht da`, () => button(p.host, t('spaceCloud.openFolder', { name: folder })))).click();
  await until(p, `die Datei in „${folder}" steht nicht da`, () => button(p.host, t('spaceCloud.downloadFile', { name: fileIn(folder) })));
}
export async function back(p: OffersProbe): Promise<void> {
  (await until(p, 'der Weg zurück fehlt', () => button(p.host, 'Testlauf'))).click();
  await until(p, 'die Ordner stehen nicht wieder da', () => button(p.host, t('spaceCloud.openFolder', { name: FREE })));
}

/** The words of an entry's menu, opened by a touch and closed again. */
export async function menuOf(p: OffersProbe, name: string): Promise<string[]> {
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

/** An admin without the founder's authorisation: the request is gone from the device, no decision, neither at the file nor in its menu; a delete outside rooms counts, so it stays. */
export async function adminMayNotDecide(p: OffersProbe): Promise<void> {
  await into(p, FREE);
  await wait(400);
  if (readSpaceRecord('fileDeleteRequest', p.request.id)) throw new Error('nach dem Öffnen liegt die Lösch-Anfrage noch auf einem Gerät, das nicht entscheiden darf');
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
  // 7106: with nothing to offer there is no menu at all.
  await wait(400);
  const dots = () => button(p.host, t('spaceCloud.entryMenu', { name: fileIn(ROOM) }));
  if (dots() && (await menuOf(p, fileIn(ROOM))).includes(t('spaceCloud.delete'))) throw new Error('im Ordner eines Raums steht „Löschen" für einen Admin ohne Häkchen dort');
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

const OWNER = 'testlauf-hauptgeraet';
/** Do the other members' devices take this decision from that device? */
const taken = (record: SpaceIndexFileDeleteRequestRecord, signerDeviceId: string) => mayDeviceWriteIndexRecord({
  spaceId: HOUSE, kind: 'fileDeleteRequest', record, signerDeviceId, at: Date.parse(record.updatedAt),
}) === 'allow';

/** The founder's second device decides and is believed; a stranger's is not. In one stretch, as `founderDecides`. */
export function founderSecondDevice(p: OffersProbe): void {
  const decided = { ...p.request, status: 'rejected' as const, decidedByDeviceId: p.who.deviceId, decidedAt: p.request.updatedAt };
  try {
    p.as({ founder: OWNER, owner: OWNER, role: 'founder' });
    if (!mayDecideDeleteRequests(HOUSE)) throw new Error('das zweite Gerät des Gründers darf nicht über die Lösch-Anfrage entscheiden');
    if (!taken(decided, p.who.deviceId)) throw new Error('die anderen nehmen die Entscheidung vom zweiten Gerät des Gründers nicht an');
    if (taken(decided, 'testlauf-fremd')) throw new Error('die anderen nehmen die Entscheidung eines fremden Geräts an');
    p.as({ owner: OWNER });
    if (mayDecideDeleteRequests(HOUSE) || taken(decided, p.who.deviceId)) throw new Error('das zweite Gerät eines Admins ohne Vollmacht darf entscheiden');
  } finally { p.as({}); }
}

/**
 * The second device of a member with the founder's authorisation sees the
 * request and declines it by the button; the record it signed is taken by the
 * others. The made-up house is gone before the send, so it has no receiver.
 */
export async function authorisedSecondDevice(p: OffersProbe): Promise<void> {
  const second: Partial<MadeUpHouse> = { owner: OWNER, authorised: true };
  p.as(second);
  await into(p, FREE);
  (await until(p, 'auf dem zweiten Gerät fehlt die Lösch-Anfrage', () => marker(p))).click();
  const decline = await until(p, 'auf dem zweiten Gerät geht das Fenster zum Entscheiden nicht auf', () => {
    const d = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((x) => x.textContent?.includes(REASON));
    return d && button(d, t('spaceCloud.deleteRequestReject'));
  });
  const now = () => readSpaceRecord<SpaceIndexFileDeleteRequestRecord>('fileDeleteRequest', p.request.id);
  let unsigned = false;
  const gone = () => { if (now()?.status === 'rejected') dropMadeUpHouse(HOUSE); };
  const noSeal = () => { unsigned = true; };
  for (const e of SPACE_INDEX_CHANGE_EVENTS) window.addEventListener(e, gone);
  window.addEventListener(SPACE_INDEX_UNSIGNED_EVENT, noSeal);
  try {
    decline.click();
    await until(p, 'die Entscheidung des zweiten Geräts wurde nicht gespeichert und unterschrieben', () => now()?.status === 'rejected' && (now()?.writeProof || unsigned));
  } finally {
    for (const e of SPACE_INDEX_CHANGE_EVENTS) window.removeEventListener(e, gone);
    window.removeEventListener(SPACE_INDEX_UNSIGNED_EVENT, noSeal);
  }
  if (unsigned) throw new Error('dieses Gerät konnte die Entscheidung nicht unterschreiben');
  const decided = now()!;
  p.as(second);
  if (!taken(decided, decided.writeProof!.signer_id)) throw new Error('die anderen nehmen die Entscheidung vom zweiten Gerät nicht an');
  p.as({ owner: OWNER, authorised: 'ended' });
  if (taken({ ...decided, updatedAt: new Date().toISOString() }, decided.writeProof!.signer_id)) throw new Error('nach dem Ende der Vollmacht zählt das zweite Gerät noch');
  p.as({});
  await back(p);
}

const [ADMIN, MEMBER] = ['testlauf-verwalter', 'testlauf-mitglied'];
/**
 * 7102k: the founder saves „Wer darf verwalten" and stays where they are. The
 * authorisation the others accept is signed from that note at once, and goes
 * with the note; every member gets the house, not the admin alone. What runs
 * is the code the houses' screen runs when it hears the note change.
 */
export async function switchedAtOnce(signal: AbortSignal, who: OffersWho): Promise<void> {
  const settled = new Map<string, string>();
  const runs: ReturnType<typeof upkeepRoleDelegations>[] = [];
  const run = () => upkeepRoleDelegations(HOUSE, { deviceId: who.deviceId }, settled);
  const at = new Date().toISOString();
  const request: SpaceIndexFileDeleteRequestRecord = {
    id: 'testlauf-anfrage', spaceId: HOUSE, updatedAt: at, spaceFileId: 'testlauf-datei', requestedByDeviceId: MEMBER, reason: REASON, status: 'pending',
    decidedByDeviceId: '', decidedAt: '', decidedReason: '', createdAt: at,
  };
  const decides = () => indexRecipients(HOUSE, { kind: 'space-cloud-index', op: 'update', space_id: HOUSE, record_kind: 'fileDeleteRequest', record: request, ts: at }).includes(ADMIN);
  const stop = onDelegationPolicyChange((id) => { if (id === HOUSE) runs.push(run()); });
  try {
    layMadeUpHouse({ id: HOUSE, me: who.deviceId, role: 'founder', founder: who.deviceId, others: [{ deviceId: ADMIN, role: 'admin' }, MEMBER] });
    await run(); // the admin's right to give roles, as any house has it
    if (decides()) throw new Error('der Admin gilt schon vor dem Umstellen als Entscheider');
    saveDelegationPolicy(HOUSE, { roles: ['admin'], issuedDeviceIds: [ADMIN], lastIssuedAt: at, expiresAt: Date.now() + 3_600_000 });
    await until({ signal }, 'nach dem Speichern von „Wer darf verwalten" bekommt der Admin das Recht nicht', decides);
    const to = (await runs[0])?.to;
    if (to && !(to.includes(ADMIN) && to.includes(MEMBER))) throw new Error(`das neue Recht ginge nur an ${to.join(', ')}`);
    await wait(5);
    clearDelegationPolicy(HOUSE);
    await until({ signal }, 'nach dem Entziehen gilt der Admin noch als Entscheider', () => !decides());
  } finally {
    stop();
    await Promise.allSettled(runs);
    clearDelegationPolicy(HOUSE);
    tidy();
  }
}
