/**
 * 3510cf — WATCH: MY CHANNEL KEYS FOLLOW THE HOUSE'S READERS.
 *
 * A device can stop reading a house without anything happening on this
 * device: it is removed from its member's account, and the member's renewed
 * device proof (`memberDevices`) arrives by sync — or my own account drops one
 * of my devices. My sender keys still sat on that device, and it read every
 * new message I wrote. After every change of the stored houses (and once at
 * the start) this watch asks, per house I am in, whether a channel key of
 * mine went to a device that no longer reads that channel, and rotates just
 * those (`rotateOwnSenderKeysWhereReadersLeft`). Nothing is sent otherwise.
 *
 * MLS houses: the removed device leaves the group through
 * `reconcileMlsMembershipForSpace` (card 6.73).
 */

import { hausIdentity } from "@/app/lib/identities/haus-identity";
import { readLocal } from "@/app/lib/local-store";
import { rotateOwnSenderKeysWhereReadersLeft, type SenderKeyChannel, type SenderKeyMember } from "@/app/lib/sender-key-distribution";
import { isSpaceDead } from "@/app/lib/space-death";
import { SPACES_KEY } from "@/app/lib/spaces-domain";
import { subscribeSpacesChanged } from "@/app/lib/spaces-events";

interface StoredSpace {
  id?: string;
  members?: SenderKeyMember[];
  channels?: SenderKeyChannel[];
  rooms?: { channels?: SenderKeyChannel[] }[];
}

function storedSpaces(): StoredSpace[] {
  try {
    const parsed = JSON.parse(readLocal(SPACES_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** One pass over every house; returns `<house>/<channel>` of each rotated key. */
export async function rotateSenderKeysOfLeftReaders(): Promise<string[]> {
  const rotated: string[] = [];
  for (const space of storedSpaces()) {
    if (!space?.id || isSpaceDead(space.id)) continue;
    const myDeviceId = hausIdentity(space.id)?.deviceId;
    if (!myDeviceId) continue;
    const channels = [
      ...(space.channels ?? []),
      ...(space.rooms ?? []).flatMap((r) => r?.channels ?? []),
    ].filter((c) => typeof c?.id === "string" && c.id);
    try {
      const done = await rotateOwnSenderKeysWhereReadersLeft({
        myDeviceId, spaceId: space.id, channels, members: space.members ?? [],
      });
      for (const ch of done) rotated.push(`${space.id}/${ch}`);
    } catch (err) {
      console.warn("[sender-keys] rotation for a left reader failed", space.id, err);
    }
  }
  return rotated;
}

let wired = false;
let running = false;
let again = false;

/** One pass at a time; a change during a pass runs one more after it. */
function schedule(): void {
  if (running) { again = true; return; }
  running = true;
  void rotateSenderKeysOfLeftReaders()
    .catch(() => [])
    .finally(() => {
      running = false;
      if (again) { again = false; schedule(); }
    });
}

export function initSenderKeyReaderWatch(): void {
  if (wired) return;
  wired = true;
  subscribeSpacesChanged(schedule);
  schedule();
}
