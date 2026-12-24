/**
 * 6904 (card 6 6.7, card 0 0.48): a member the founder takes in while the key
 * store is full stays in his house. On the elternteil iPhone the refused house
 * list went to the shelf, `loadSpaces` read past it, and the next save, built
 * on the older list, lost the member for good.
 *
 * Made-up house and people, nothing is sent. The whole pass runs in one
 * synchronous stretch and takes the house away again at its end, so no other
 * part of the app ever works with it.
 */
import { dropLocal } from '@/app/lib/local-store';
import { applyApprovedJoin } from '@/app/lib/space-join-approve';
import { loadSpaces, saveSpaces, SPACES_KEY, type Space } from '@/app/lib/spaces-domain';

export interface FullStoreHouse {
  /** In the house list while the store still refuses. */
  listed: boolean;
  /** Still there after a further save, also refused. */
  kept: boolean;
  /** Really in the key store once it takes writes again. */
  stored: boolean;
}

export function fullStoreHouse(myDeviceId: string): FullStoreHouse {
  const id = `testlauf-voll-${Date.now().toString(36)}`;
  const guest = `testlauf-mitglied-${id}`;
  const listed = () => !!loadSpaces().find((s) => s.id === id)?.members.some((m) => m.deviceId === guest);
  const now = new Date().toISOString();
  const house = {
    id, name: id, founderId: myDeviceId, createdAt: now,
    members: [{ deviceId: myDeviceId, displayName: 'Testlauf', role: 'founder', joinedAt: now }],
  } as unknown as Space;
  const proto = Storage.prototype;
  const setItem = proto.setItem;
  try {
    if (!saveSpaces([...loadSpaces(), house])) throw new Error('der Speicher dieses Geräts ist wirklich voll — schon das Testhaus ging nicht hinein');
    const seen: FullStoreHouse = { listed: false, kept: false, stored: false };
    proto.setItem = function full(): void {
      throw new DOMException('test: the store is full', 'QuotaExceededError');
    };
    try {
      const row = { user_id: guest, space_id: id, user_name: 'Testlauf', status: 'pending' } as unknown as Parameters<typeof applyApprovedJoin>[0];
      applyApprovedJoin(row, null, false, myDeviceId);
      seen.listed = listed();
      saveSpaces(loadSpaces().map((s) => (s.id === id ? { ...s, description: 'testlauf' } : s)));
      seen.kept = listed();
    } finally {
      proto.setItem = setItem;
    }
    // Taking a key away is the moment the shelf tries its writes again.
    dropLocal('aregoland_testlauf_none');
    seen.stored = (localStorage.getItem(SPACES_KEY) ?? '').includes(guest);
    return seen;
  } finally {
    saveSpaces(loadSpaces().filter((s) => s.id !== id));
  }
}
