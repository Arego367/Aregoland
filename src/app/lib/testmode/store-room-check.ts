/**
 * 6897 (card 0 0.48): a test device says that its key store fills up BEFORE it
 * is full. Six times a WebKit device stood full, and what one saw were eight
 * reds in eight unrelated scenarios, none of which named the store.
 */
import { measureLocalStore, readLocal } from '@/app/lib/local-store';
import { privatePackageCount, sweptBag } from '@/app/lib/mls/key-package';
import { storeShape } from '@/app/lib/testmode/metrics';
import { EXCHANGED_NOTE_KEEP_MS, OTHER_NOTE_KEEP_MS, outlivedTestNotes, resetTestNoteTidy, SCENARIO_NOTE_KEEP_MS, tidyTestNotes } from '@/app/lib/testmode/note-tidy';

/** WebKit ends at 5 MiB, two bytes a character. */
export const WEBKIT_ROOM_CHARS = 2_621_440;
/** Red from here on: about 120,000 characters before the end, days before the first refusal. */
export const ROOM_WARN_CHARS = 2_500_000;

/** Safari, the iPhone's and the Linux app's page; Chromium names WebKit too. */
export function isWebKitStore(userAgent: string): boolean {
  return /AppleWebKit/i.test(userAgent) && !/Android|Chrome|Chromium|Edg|OPR/i.test(userAgent);
}

/**
 * 6943: the private halves of the key packages have an end. A made-up bag of 60
 * halves, the 2 oldest still offered: those 2 and the 16 newest stay, in the
 * core's own rule. Then this device's bag: no more than its pools and the loose
 * ones may hold (8 above it: a pool being filled right now). Reads only.
 */
export function keyPackagesBounded(): { held: number; most: number } {
  const name = (i: number) => `made-up-${i}`;
  const bag = JSON.stringify({ byPublic: Object.fromEntries(Array.from({ length: 60 }, (_, i) => [name(i), 'half'])) });
  const offered = [name(0), name(1)];
  const swept = sweptBag(bag, [JSON.stringify(offered)]);
  const left = Object.keys((JSON.parse(swept ?? bag) as { byPublic: Record<string, string> }).byPublic);
  const want = [...offered, ...Array.from({ length: 16 }, (_, i) => name(44 + i))];
  if (left.join() !== want.join()) throw new Error(`von 60 Schlüssel-Paketen blieben ${left.length} statt 18 (${left.slice(0, 4).join()} …)`);
  const own = privatePackageCount();
  if (own.held > own.most + 8) throw new Error(`${own.held} eigene Schlüssel-Pakete liegen hier, höchstens ${own.most} werden gebraucht`);
  return own;
}

/**
 * 6943h: the test runs' deletion notes have an end. Made-up notes, one just
 * before and one just after the end of each kind: only the outlived ones go,
 * and one an own device has not taken stays. Then this device's own notes are
 * tidied for real. `held` = how many wait for an own device.
 */
export async function testNotesBounded(): Promise<{ held: number }> {
  const now = Date.now();
  const pair = (id: string, keep: number) => ({ [`${id}-old`]: now - keep - 60_000, [`${id}-young`]: now - keep + 60_000 });
  const made = {
    task: { ...pair('made-up', SCENARIO_NOTE_KEEP_MS), 'made-up-open': 1 },
    spaceidx_file: { ...pair('testlauf-made-up', SCENARIO_NOTE_KEEP_MS), ...pair('space-made-up', OTHER_NOTE_KEEP_MS) },
    chat_message: pair('testlauf-made-up', EXCHANGED_NOTE_KEEP_MS),
    delivery_order: { 'testlauf-made-up': 1 },
  };
  const { drop, held } = outlivedTestNotes(made, now, (_pot, id) => id === 'made-up-open');
  const got = drop.map(([pot, id]) => `${pot}/${id}`).sort().join(', ');
  const want = 'chat_message/testlauf-made-up-old, spaceidx_file/space-made-up-old, spaceidx_file/testlauf-made-up-old, task/made-up-old';
  if (got !== want) throw new Error(`abgelaufene Lösch-Notizen: ${got || 'keine'} statt ${want}`);
  if (held !== 1) throw new Error(`${held} statt 1 Lösch-Notiz wartet auf ein eigenes Gerät`);
  resetTestNoteTidy();
  const done = await tidyTestNotes();
  if (!done) throw new Error('die Lösch-Notizen ließen sich nicht aufräumen');
  return { held: done.held };
}

export interface StoreRoom {
  figures: Record<string, number | null>;
  /** What fills the store when it is nearly full, by weight; else null. */
  red: string | null;
}

export async function storeRoom(userAgent: string): Promise<StoreRoom> {
  const packages = keyPackagesBounded();
  const notes = await testNotesBounded();
  const store = measureLocalStore();
  if (!store.entries.length) throw new Error('der Speicher ließ sich nicht messen');
  const shape = storeShape(store, readLocal('aregoland_sync_tombstones'), readLocal('aregoland_sender_keys'));
  const webkit = isWebKitStore(userAgent);
  const kinds = Object.entries(shape.fam).slice(0, 9)
    .map(([k, chars]) => `${k} ${chars}${shape.cnt[k] ? ` (${shape.cnt[k]}×)` : ''}`).join(', ');
  return {
    figures: { ...shape.sum, keyPackages: packages.held, notesHeld: notes.held, room: webkit ? WEBKIT_ROOM_CHARS - store.chars : null },
    red: webkit && store.chars >= ROOM_WARN_CHARS
      ? `Speicher fast voll: ${store.chars} von ${WEBKIT_ROOM_CHARS} Zeichen, ${shape.sum.n} Schlüssel, eigene Sende-Schlüssel ${shape.sum.ownKeys}; ${kinds}`
      : null,
  };
}
