/**
 * 6897 (card 0 0.48): a test device says that its key store fills up BEFORE it
 * is full. Six times a WebKit device stood full, and what one saw were eight
 * reds in eight unrelated scenarios, none of which named the store.
 */
import { measureLocalStore, readLocal } from '@/app/lib/local-store';
import { storeShape } from '@/app/lib/testmode/metrics';

/** WebKit ends at 5 MiB, two bytes a character. */
export const WEBKIT_ROOM_CHARS = 2_621_440;
/** Red from here on: about 120,000 characters before the end, days before the first refusal. */
export const ROOM_WARN_CHARS = 2_500_000;

/** Safari, the iPhone's and the Linux app's page; Chromium names WebKit too. */
export function isWebKitStore(userAgent: string): boolean {
  return /AppleWebKit/i.test(userAgent) && !/Android|Chrome|Chromium|Edg|OPR/i.test(userAgent);
}

export interface StoreRoom {
  figures: Record<string, number | null>;
  /** What fills the store when it is nearly full, by weight; else null. */
  red: string | null;
}

export function storeRoom(userAgent: string): StoreRoom {
  const store = measureLocalStore();
  if (!store.entries.length) throw new Error('der Speicher ließ sich nicht messen');
  const shape = storeShape(store, readLocal('aregoland_sync_tombstones'), readLocal('aregoland_sender_keys'));
  const webkit = isWebKitStore(userAgent);
  const kinds = Object.entries(shape.fam).slice(0, 9)
    .map(([k, chars]) => `${k} ${chars}${shape.cnt[k] ? ` (${shape.cnt[k]}×)` : ''}`).join(', ');
  return {
    figures: { ...shape.sum, room: webkit ? WEBKIT_ROOM_CHARS - store.chars : null },
    red: webkit && store.chars >= ROOM_WARN_CHARS
      ? `Speicher fast voll: ${store.chars} von ${WEBKIT_ROOM_CHARS} Zeichen, ${shape.sum.n} Schlüssel, eigene Sende-Schlüssel ${shape.sum.ownKeys}; ${kinds}`
      : null,
  };
}
