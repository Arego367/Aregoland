/**
 * 6897 (card 0 0.48): a test device says that its key store fills up BEFORE it
 * is full. Six times a WebKit device stood full, and what one saw were eight
 * reds in eight unrelated scenarios, none of which named the store.
 */
import { measureLocalStore, readLocal } from '@/app/lib/local-store';
import { privatePackageCount, sweptBag } from '@/app/lib/mls/key-package';
import { storeShape } from '@/app/lib/testmode/metrics';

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

export interface StoreRoom {
  figures: Record<string, number | null>;
  /** What fills the store when it is nearly full, by weight; else null. */
  red: string | null;
}

export function storeRoom(userAgent: string): StoreRoom {
  const packages = keyPackagesBounded();
  const store = measureLocalStore();
  if (!store.entries.length) throw new Error('der Speicher ließ sich nicht messen');
  const shape = storeShape(store, readLocal('aregoland_sync_tombstones'), readLocal('aregoland_sender_keys'));
  const webkit = isWebKitStore(userAgent);
  const kinds = Object.entries(shape.fam).slice(0, 9)
    .map(([k, chars]) => `${k} ${chars}${shape.cnt[k] ? ` (${shape.cnt[k]}×)` : ''}`).join(', ');
  return {
    figures: { ...shape.sum, keyPackages: packages.held, room: webkit ? WEBKIT_ROOM_CHARS - store.chars : null },
    red: webkit && store.chars >= ROOM_WARN_CHARS
      ? `Speicher fast voll: ${store.chars} von ${WEBKIT_ROOM_CHARS} Zeichen, ${shape.sum.n} Schlüssel, eigene Sende-Schlüssel ${shape.sum.ownKeys}; ${kinds}`
      : null,
  };
}
