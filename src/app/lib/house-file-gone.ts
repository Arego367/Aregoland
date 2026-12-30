/**
 * 6878 (card 10.7) — the house deleted the file a copy in the own cloud came
 * from. The proof is the house's signed deletion, which this device checked
 * and keeps in the deletion archive (`goneFiles`, the core's); a file that is
 * only missing here, or lies in the house's trash, counts as not known.
 *
 * The archive lets go of a deletion after 180 days and goes with the house, so
 * the finding is kept at the own copy (`sourceDeletedAt`) and travels with it
 * to the person's other devices.
 */
import { readRecords, saveAndBroadcastRecord, type CloudIndexFileRecord } from '@/app/lib/cloud-index-sync';
import { cardsReady, CoreCard, queryCardOr, whenCards } from '@/app/lib/core/app-core';

/** Which of these files of a house are deleted for good there, and when. */
export function goneInHouse(spaceId: string, fileIds: string[]): Map<string, string> {
  if (fileIds.length === 0) return new Map();
  return new Map(JSON.parse(queryCardOr<string, string>(CoreCard.Cloud, { houseApi: { q: 'goneFiles', spaceId, files: JSON.stringify(fileIds) } }, '[]')) as Array<[string, string]>);
}

/** The own copies made from this house file. */
export function copiesOf(spaceId: string, fileId: string): CloudIndexFileRecord[] {
  return readRecords<CloudIndexFileRecord>('file').filter((f) => f.sourceSpaceId === spaceId && f.sourceSpaceFileId === fileId);
}

function note(copy: CloudIndexFileRecord, at: string): void {
  if (copy.sourceDeletedAt) return;
  // One step after the copy's own stamp, not „now": nobody edited it, and a
  // rename made meanwhile on another device must win over this.
  const updatedAt = new Date((Date.parse(copy.updatedAt) || 0) + 1).toISOString();
  saveAndBroadcastRecord('file', { ...copy, sourceDeletedAt: at, updatedAt });
}

export function noteGoneInHouse(spaceId: string, fileId: string, at: string): void {
  for (const copy of copiesOf(spaceId, fileId)) note(copy, at);
}

/** At start: deletions that lie here from before, or came ahead of the copy. */
export function noteAllGoneInHouses(): void {
  if (!cardsReady()) { void whenCards().then(noteAllGoneInHouses).catch(() => {}); return; }
  const open = new Map<string, CloudIndexFileRecord[]>();
  for (const f of readRecords<CloudIndexFileRecord>('file')) {
    if (f.sourceSpaceId && f.sourceSpaceFileId && !f.sourceDeletedAt) open.set(f.sourceSpaceId, [...(open.get(f.sourceSpaceId) ?? []), f]);
  }
  for (const [spaceId, copies] of open) {
    const gone = goneInHouse(spaceId, copies.map((f) => f.sourceSpaceFileId!));
    for (const f of copies) {
      const at = gone.get(f.sourceSpaceFileId!);
      if (at) note(f, at);
    }
  }
}
