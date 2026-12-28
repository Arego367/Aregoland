/**
 * 7179 (card 2 2.7.2, card 10 10.53) — the deletion notes have one keeper, run
 * by `connection.deletion-notes`: a changed note waits two seconds in the
 * start module (4182), and the cards module writes notes of its own meanwhile.
 *
 * Made-up notes and one made-up file of a made-up house; every step runs in
 * one go, so no real note of this device waits in between. Nothing is sent.
 */
import { clearTombstone, flushTombstones, holdTombstoneWrites, markTombstone, tombstonedAt } from '@/app/lib/device-sync-tombstones';
import { movedLocalKey, readLocal, writeLocal } from '@/app/lib/local-store';
import { internalRemoveSpaceRecord, internalSaveSpaceRecord, readSpaceRecord, type SpaceIndexFileRecord } from '@/app/lib/space-cloud-index-sync';

const STORE = 'aregoland_sync_tombstones';
const POT = 'cal_event';
const ENTRY = 'testlauf-notiz-termin';
const OTHER = 'testlauf-notiz-anderer';
const HOUSE = 'testlauf-notiz-haus';
const FILE = 'testlauf-notiz-datei';
const FILE_POT = 'spaceidx_file';
const FILE_NOTE = `${HOUSE}:${FILE}`;

function must(ok: boolean, what: string): void { if (!ok) throw new Error(what); }

const stored = (pot: string, id: string): boolean => {
  const all = JSON.parse(readLocal(STORE) ?? '{}') as Record<string, Record<string, number> | undefined>;
  return all[pot]?.[id] !== undefined;
};

function file(at: number): SpaceIndexFileRecord {
  const iso = new Date(at).toISOString();
  return {
    id: FILE, spaceId: HOUSE, updatedAt: iso, folderId: 'testlauf-notiz-ordner', name: 'Testlauf', mimeType: 'text/plain', sizeBytes: 1, storageProvider: 'testlauf', storageKey: 'testlauf',
    createdByDeviceId: 'testlauf', createdAt: iso, mlsEpoch: null, folderKeyId: null, deletableAfter: null, recipientDeviceId: null, recipientUserFileId: null,
    recipientReceivedAt: null, deletedAt: null, retentionMode: null, retentionValue: null,
  };
}

/** Nothing of the check is left, and nothing waits. */
export function notesTidy(): void {
  if (readSpaceRecord('file', FILE)) internalRemoveSpaceRecord('file', HOUSE, FILE);
  for (const id of [ENTRY, OTHER]) clearTombstone(POT, id);
  clearTombstone(FILE_POT, FILE_NOTE);
  flushTombstones();
}

/** Every step starts as the running app does: changed notes wait, none does yet. */
function fresh(): void {
  holdTombstoneWrites();
  notesTidy();
}

/** A waiting note outlives a note the cards module writes, and both are stored. */
export function waitingKept(): void {
  fresh();
  markTombstone(POT, ENTRY);
  must(!stored(POT, ENTRY), 'die Lösch-Notiz wartet nicht, die Prüfung sagt nichts');
  internalRemoveSpaceRecord('file', HOUSE, FILE);
  must(tombstonedAt(FILE_POT, FILE_NOTE) > 0, 'die Lösch-Notiz der Haus-Wolke fehlt');
  must(tombstonedAt(POT, ENTRY) > 0, 'eine Löschung in der Haus-Wolke hat die wartende Lösch-Notiz eines Termins verloren');
  flushTombstones();
  must(stored(POT, ENTRY) && stored(FILE_POT, FILE_NOTE), 'eine der beiden Lösch-Notizen kam nicht in den Speicher');
}

/** A note cleared by the cards module while it waits does not come back. */
export function clearedStays(): void {
  fresh();
  const now = Date.now();
  markTombstone(FILE_POT, FILE_NOTE, now - 2_000);
  must(!stored(FILE_POT, FILE_NOTE), 'die Lösch-Notiz wartet nicht, die Prüfung sagt nichts');
  must(internalSaveSpaceRecord('file', file(now)), 'eine neuere Datei ließ sich nicht ablegen');
  flushTombstones();
  must(tombstonedAt(FILE_POT, FILE_NOTE) === 0 && !stored(FILE_POT, FILE_NOTE), 'eine aufgehobene Lösch-Notiz kam zurück');
}

/** Notes put in place by another hand (a restore, a wipe) win over what waits. */
export function otherHandWins(): void {
  fresh();
  const before = readLocal(STORE);
  const all = JSON.parse(before ?? '{}') as Record<string, Record<string, number>>;
  markTombstone(POT, ENTRY);
  const text = JSON.stringify({ ...all, [POT]: { ...all[POT], [OTHER]: Date.now() } });
  must(writeLocal(movedLocalKey(STORE), text), 'der Speicher hat die Notizen nicht angenommen');
  internalRemoveSpaceRecord('file', HOUSE, FILE);
  flushTombstones();
  must(tombstonedAt(POT, OTHER) > 0, 'die eingespielten Lösch-Notizen wurden überschrieben');
  must(tombstonedAt(POT, ENTRY) === 0, 'eine wartende Lösch-Notiz hat sich über eingespielte gelegt');
}
