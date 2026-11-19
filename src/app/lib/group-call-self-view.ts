/**
 * 5058: is the own tile shown in the circle's group call (3 or 4 people)?
 *
 * The last choice („Mich ausblenden" / „Mich einblenden") stays on this
 * device and every next group call starts with it. Hiding is local only —
 * the others still see this person (card 11.12).
 */

import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";

export const GROUP_CALL_SELF_HIDDEN_KEY = localKey("aregoland_group_call_self_hidden", {
  stays: "device",
  why: "Ob das eigene Bild im Gruppenanruf auf diesem Gerät ausgeblendet ist — eine Ansicht nur dieses Geräts, die anderen sehen einen weiter.",
});

export function loadGroupCallSelfHidden(): boolean {
  return readLocal(GROUP_CALL_SELF_HIDDEN_KEY) === "1";
}

/** Stores the choice; answers whether it was stored. */
export function saveGroupCallSelfHidden(hidden: boolean): boolean {
  return writeLocal(GROUP_CALL_SELF_HIDDEN_KEY, hidden ? "1" : "0");
}

/** 5058: how the call screen splits for this count (others + me). */
export interface GroupCallSplit {
  /** The split for 3 and 4 people is in effect (else today's layout). */
  split: boolean;
  /** The own tile „Du" stands in the split. */
  showOwnTile: boolean;
  /** Grid columns of the split: 1 (2 others, me hidden) or 2. */
  cols: 1 | 2;
  /** The first other spans the top row (3 fields: one on top, two below). */
  firstSpans: boolean;
}

/**
 * The split of the design sheet `Gruppenanruf-Aufteilung-Fassung2-5058.html`:
 * 3 people = one on top over the full width, the second and me below (me
 * bottom right); 4 people = four equal fields, me bottom right. Hidden, the
 * others share the space: 2 stacked, 3 = one on top and two below. Not with a
 * big shared screen, not from 5 people on (speaker view), not in the house
 * call (`ownTile` off).
 */
export function groupCallSplit(opts: {
  ownTile: boolean;
  totalParticipants: number;
  bigScreenShare: boolean;
  selfHidden: boolean;
}): GroupCallSplit {
  const split = opts.ownTile && !opts.bigScreenShare && (opts.totalParticipants === 3 || opts.totalParticipants === 4);
  if (!split) return { split: false, showOwnTile: false, cols: 2, firstSpans: false };
  const showOwnTile = !opts.selfHidden;
  const fields = showOwnTile ? opts.totalParticipants : opts.totalParticipants - 1;
  return { split, showOwnTile, cols: fields === 2 ? 1 : 2, firstSpans: fields === 3 };
}
