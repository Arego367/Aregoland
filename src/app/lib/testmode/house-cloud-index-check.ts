/**
 * 6575ao (card 10 10.53) — the index of a house's cloud on this device: which
 * record counts, what a house may not do to another one's, and what is taken
 * from another member's device, run by `house.cloud-index`.
 *
 * Two made-up houses (made-up-house.ts) this person founded, made-up folders
 * and files. What comes in is signed with this device's own account key and
 * goes the real way in (`applyIncomingSpaceCloudIndex`). Nothing is sent.
 */
import {
  applyIncomingSpaceCloudIndex, buildSpaceSnapshots, internalRemoveSpaceRecord, internalSaveSpaceRecord, readSpaceRecord, readSpaceRecords,
  type SpaceIndexFileRecord, type SpaceIndexFolderRecord, type SpaceIndexKind, type SpaceIndexRecord,
} from '@/app/lib/space-cloud-index-sync';
import { createSpaceIndexWriteProof } from '@/app/lib/space-cloud-index-write-signature';
import { createSpaceIndexDeleteProof } from '@/app/lib/space-cloud-index-delete-signature';
import { clearTombstone, flushTombstones } from '@/app/lib/device-sync-tombstones';
import { movedLocalKey, readLocalList, writeLocal } from '@/app/lib/local-store';
import { dropMadeUpHouse, layMadeUpHouse } from '@/app/lib/testmode/made-up-house';

const HOUSE = 'testlauf-index-haus';
const OTHER = 'testlauf-index-haus-zwei';
const MEMBER = 'testlauf-index-mitglied';
const STRANGER = 'testlauf-index-fremd';
const FOLDER = 'testlauf-index-ordner';
const FILE = 'testlauf-index-datei';
const LATE_FOLDER = 'testlauf-index-ordner-spaet';
const LATE_FILE = 'testlauf-index-datei-spaet';
const DELETIONS = 'aregoland_space_index_deletions';
/** Kind, pot of its deletion notes, the made-up ids of it. */
const LAID: readonly [SpaceIndexKind, string, readonly string[]][] = [
  ['folder', 'spaceidx_folder', [FOLDER, LATE_FOLDER]],
  ['file', 'spaceidx_file', [FILE, LATE_FILE]],
];
const HOUR = 3_600_000;

/**
 * The running app writes changed deletion notes two seconds later, and the
 * index (the cards module) knows only the written ones. So what waits is
 * written first, all records go before any note does, and the cleared notes
 * are written at once: else the next step meets the notes of the last one.
 */
function tidy(): void {
  flushTombstones();
  for (const house of [HOUSE, OTHER]) {
    for (const [kind] of LAID) for (const r of readSpaceRecords(kind, house)) internalRemoveSpaceRecord(kind, house, r.id);
    dropMadeUpHouse(house);
  }
  for (const house of [HOUSE, OTHER]) for (const [, pot, ids] of LAID) for (const id of ids) clearTombstone(pot, `${house}:${id}`);
  flushTombstones();
  const all = readLocalList<{ space_id?: string }>(DELETIONS);
  const rest = all.filter((d) => d?.space_id !== HOUSE && d?.space_id !== OTHER);
  if (rest.length !== all.length) writeLocal(movedLocalKey(DELETIONS), JSON.stringify(rest));
}

export interface IndexProbe {
  me: string;
  /** The start of the check; the records are stamped around it. */
  base: number;
  done(): void;
}

export function indexOpen(me: string): IndexProbe {
  tidy();
  for (const id of [HOUSE, OTHER]) layMadeUpHouse({ id, me, role: 'founder', founder: me, others: [MEMBER] });
  return { me, base: Date.now() - HOUR, done: tidy };
}

/** Every step starts with an empty index of both houses and without notes. */
function fresh(p: IndexProbe): void { indexOpen(p.me); }

const iso = (ms: number) => new Date(ms).toISOString();

function folder(p: IndexProbe, at: number, how: Partial<SpaceIndexFolderRecord> = {}): SpaceIndexFolderRecord {
  return { id: FOLDER, spaceId: HOUSE, updatedAt: iso(at), parentFolderId: null, name: 'Testlauf', createdByDeviceId: p.me, createdAt: iso(p.base), ...how };
}

function file(p: IndexProbe, at: number, name: string, how: Partial<SpaceIndexFileRecord> = {}): SpaceIndexFileRecord {
  return {
    id: FILE, spaceId: HOUSE, updatedAt: iso(at), folderId: FOLDER, name, mimeType: 'text/plain', sizeBytes: 1, storageProvider: 'testlauf', storageKey: 'testlauf',
    createdByDeviceId: p.me, createdAt: iso(p.base), mlsEpoch: null, folderKeyId: null, deletableAfter: null, recipientDeviceId: null, recipientUserFileId: null,
    recipientReceivedAt: null, deletedAt: null, retentionMode: null, retentionValue: null, ...how,
  };
}

const nameOf = (id = FILE) => readSpaceRecord<SpaceIndexFileRecord>('file', id)?.name;

function must(ok: boolean, what: string): void { if (!ok) throw new Error(what); }

async function signed<T extends SpaceIndexRecord>(kind: SpaceIndexKind, record: T): Promise<T> {
  const writeProof = await createSpaceIndexWriteProof({ kind, record });
  if (!writeProof) throw new Error('dieses Gerät kann keinen Eintrag der Haus-Wolke unterschreiben');
  return { ...record, writeProof };
}

/** One record arriving from a device of the house. */
const arrives = (p: IndexProbe, kind: SpaceIndexKind, record: SpaceIndexRecord, from = p.me, house = HOUSE) => applyIncomingSpaceCloudIndex(
  { kind: 'space-cloud-index', op: 'update', space_id: house, record_kind: kind, record, ts: record.updatedAt }, { spaceId: house, senderDeviceId: from },
);

/** The newest state of a file counts, in whichever order the states come. */
export function newestCounts(p: IndexProbe): void {
  fresh(p);
  must(internalSaveSpaceRecord('file', file(p, p.base + 2_000, 'zwei')), 'der Eintrag ließ sich nicht ablegen');
  must(!internalSaveSpaceRecord('file', file(p, p.base + 1_000, 'eins')) && nameOf() === 'zwei', 'ein älterer Stand hat den neueren ersetzt');
  must(!internalSaveSpaceRecord('file', file(p, p.base, 'ohne', { updatedAt: '' })) && nameOf() === 'zwei', 'ein Stand ohne Zeit hat den neueren ersetzt');
  must(internalSaveSpaceRecord('file', file(p, p.base + 3_000, 'drei')) && nameOf() === 'drei', 'der neueste Stand wurde nicht übernommen');
}

/** One house neither overwrites nor removes a record of another. */
export function housesApart(p: IndexProbe): void {
  fresh(p);
  must(internalSaveSpaceRecord('file', file(p, p.base, 'meins')), 'der Eintrag ließ sich nicht ablegen');
  must(!internalSaveSpaceRecord('file', file(p, p.base + 1_000, 'fremd', { spaceId: OTHER })) && nameOf() === 'meins', 'ein anderes Haus hat die Datei überschrieben');
  must(!internalRemoveSpaceRecord('file', OTHER, FILE, p.base + 2_000) && nameOf() === 'meins', 'ein anderes Haus hat die Datei gelöscht');
  must(readSpaceRecords('file', OTHER).length === 0, 'die Datei steht auch im anderen Haus');
}

/** Only a record signed as it stands, of this house and from one of its members, is taken. */
export async function onlySigned(p: IndexProbe): Promise<void> {
  fresh(p);
  await arrives(p, 'folder', await signed('folder', folder(p, p.base)));
  must(!!readSpaceRecord('folder', FOLDER), 'ein unterschriebener Ordner wurde nicht übernommen');
  const good = await signed('file', file(p, p.base + 1_000, 'echt'));
  const ahead = await signed('file', file(p, Date.now() + HOUR, 'voraus'));
  const { writeProof: _taken, ...bare } = good;
  for (const [what, record, from, house] of [
    ['ohne Unterschrift', bare as SpaceIndexFileRecord, p.me, HOUSE],
    ['nach der Unterschrift verändert', { ...good, name: 'verändert' }, p.me, HOUSE],
    ['von einem Gerät, das nicht zum Haus gehört', good, STRANGER, HOUSE],
    ['für ein anderes Haus', good, p.me, OTHER],
    ['mit einer Zeit in der Zukunft', ahead, p.me, HOUSE],
  ] as const) {
    await arrives(p, 'file', record, from, house);
    must(nameOf() === undefined, `übernommen wurde eine Datei ${what}`);
  }
  await arrives(p, 'file', good, MEMBER);
  must(nameOf() === 'echt', 'die unterschriebene Datei wurde nicht übernommen');
}

/** A record that names somebody else as its maker, without their proof, is credited to the one who signed it. */
export async function makerProven(p: IndexProbe): Promise<void> {
  fresh(p);
  await arrives(p, 'folder', await signed('folder', folder(p, p.base)));
  await arrives(p, 'file', await signed('file', file(p, p.base, 'fremder Name', { createdByDeviceId: MEMBER })));
  const maker = readSpaceRecord<SpaceIndexFileRecord>('file', FILE)?.createdByDeviceId;
  must(maker !== undefined, 'die Datei wurde nicht übernommen');
  must(maker === p.me, 'eine Datei steht unter dem Namen eines Mitglieds, das sie nicht angelegt hat');
}

/** An admin's file that comes before its subfolder waits and is there with it (a founder may write anywhere, so nothing of theirs waits). */
export async function fileWaits(p: IndexProbe): Promise<void> {
  fresh(p);
  layMadeUpHouse({ id: HOUSE, me: p.me, role: 'admin', founder: MEMBER });
  must(internalSaveSpaceRecord('folder', folder(p, p.base, { createdByDeviceId: MEMBER })), 'der Ordner ließ sich nicht ablegen');
  await arrives(p, 'file', await signed('file', file(p, p.base, 'spät', { id: LATE_FILE, folderId: LATE_FOLDER })));
  must(nameOf(LATE_FILE) === undefined, 'eine Datei ohne ihren Ordner wurde schon übernommen');
  await arrives(p, 'folder', await signed('folder', folder(p, p.base, { id: LATE_FOLDER, parentFolderId: FOLDER })));
  must(nameOf(LATE_FILE) === 'spät', 'die Datei kam mit ihrem Ordner nicht nach');
}

/** A signed deletion takes the file and an older copy does not bring it back; one unsigned or older than the file does nothing. */
export async function deletedStays(p: IndexProbe): Promise<void> {
  fresh(p);
  await arrives(p, 'folder', await signed('folder', folder(p, p.base)));
  const held = await signed('file', file(p, p.base + 2_000, 'weg'));
  await arrives(p, 'file', held);
  const removal = async (at: number, sign: boolean) => {
    const deletion = sign ? await createSpaceIndexDeleteProof({ spaceId: HOUSE, kind: 'file', recordId: FILE, roomId: null, deletedAt: iso(at) }) : null;
    if (sign && !deletion) throw new Error('dieses Gerät kann keine Löschung unterschreiben');
    await applyIncomingSpaceCloudIndex(
      { kind: 'space-cloud-index', op: 'remove', space_id: HOUSE, record_kind: 'file', record_id: FILE, ...(deletion ? { deletion } : {}), ts: iso(at) },
      { spaceId: HOUSE, senderDeviceId: MEMBER },
    );
  };
  await removal(p.base + 3_000, false);
  must(nameOf() === 'weg', 'eine Löschung ohne Unterschrift hat die Datei genommen');
  await removal(p.base + 1_000, true);
  must(nameOf() === 'weg', 'eine Löschung von vor der letzten Änderung hat die Datei genommen');
  await removal(p.base + 3_000, true);
  must(nameOf() === undefined, 'eine unterschriebene Löschung hat die Datei nicht genommen');
  await arrives(p, 'file', held);
  must(nameOf() === undefined, 'ein alter Stand hat die gelöschte Datei zurückgebracht');
}

/** What a member catching up gets: this house's records and deletions, no other house's; taken in, it gives the same index. */
export async function caughtUp(p: IndexProbe): Promise<void> {
  fresh(p);
  await arrives(p, 'folder', await signed('folder', folder(p, p.base)));
  await arrives(p, 'file', await signed('file', file(p, p.base, 'nachgeholt')));
  must(internalSaveSpaceRecord('file', file(p, p.base, 'anderes Haus', { id: LATE_FILE, spaceId: OTHER })), 'der Eintrag ließ sich nicht ablegen');
  const snaps = buildSpaceSnapshots(HOUSE, MEMBER);
  must(snaps.length > 0 && snaps.every((s) => s.space_id === HOUSE), 'das Nachholen nennt ein anderes Haus');
  const ids = snaps.flatMap((s) => Object.values(s.records ?? {}).flatMap((rows) => (rows ?? []).map((r) => r.id))).sort();
  must(ids.join() === [FILE, FOLDER].sort().join(), `das Nachholen trägt ${ids.join(', ') || 'nichts'}`);
  fresh(p);
  must(nameOf() === undefined, 'der Index war vor dem Nachholen nicht leer');
  for (const s of snaps) await applyIncomingSpaceCloudIndex(s, { spaceId: HOUSE, senderDeviceId: MEMBER });
  must(nameOf() === 'nachgeholt' && !!readSpaceRecord('folder', FOLDER), 'nach dem Nachholen fehlt ein Eintrag');
}
