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
import { CoreCard, queryCard } from "@/app/lib/core/app-core";

/*
 * 4930h: which stored houses a pass looks at and which of their channels go to
 * the rotation are the core's (card App part `skdist`, `watch`; the rotation's
 * rule is there too). Here stay the store read, the death and identity look-ups
 * and the one-pass-at-a-time schedule.
 */

interface WatchedHouse {
  id: string;
  members: SenderKeyMember[];
  channels: SenderKeyChannel[];
}

function storedSpaces(): WatchedHouse[] {
  let text: string | null = null;
  try {
    text = readLocal(SPACES_KEY);
  } catch {
    text = null;
  }
  return queryCard<WatchedHouse[]>(CoreCard.App, { skdist: { q: "watch", a: JSON.stringify({ text }) } });
}

/** One pass over every house; returns `<house>/<channel>` of each rotated key. */
export async function rotateSenderKeysOfLeftReaders(): Promise<string[]> {
  const rotated: string[] = [];
  for (const space of storedSpaces()) {
    if (isSpaceDead(space.id)) continue;
    const myDeviceId = hausIdentity(space.id)?.deviceId;
    if (!myDeviceId) continue;
    const channels = space.channels;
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
