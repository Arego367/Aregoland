/**
 * 5058: is the own tile shown in a group or house call? (6752: the house too)
 *
 * The last choice („Mich ausblenden" / „Mich einblenden") stays on this
 * device and every next group or house call starts with it. Hiding is local only —
 * the others still see this person (cards 11.12, 6.25).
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

/** 5058/6752: where I stand on the call screen for this count (others + me). */
export interface GroupCallSplit {
  /** The split for 3 and 4 people is in effect. */
  split: boolean;
  /** I have a field of my own here, shown or hidden — so no draggable corner picture. */
  ownField: boolean;
  /** The own tile „Du" stands on the screen (`ownField` and not hidden). */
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
 * others share the space: 2 stacked, 3 = one on top and two below.
 *
 * 6752 (`Eigenes-Bild-Videoanruf-6752.html`): in the video layout of the house
 * and the group call the own field also stands in the speaker grid (5 people
 * and more) and in the row under a big shared screen (any count). Only two
 * people without a big shared screen keep the small draggable picture. A call
 * without a camera has the own field only in the circle's split (`ownTile`).
 */
export function groupCallSplit(opts: {
  /** The circle's group call: the split with the own tile in a voice call too. */
  ownTile: boolean;
  /** The video layout is on: a video call, or the own camera runs in a voice call. */
  videoLayout: boolean;
  totalParticipants: number;
  bigScreenShare: boolean;
  selfHidden: boolean;
}): GroupCallSplit {
  const { ownTile, videoLayout, totalParticipants, bigScreenShare, selfHidden } = opts;
  const split = (ownTile || videoLayout) && !bigScreenShare && (totalParticipants === 3 || totalParticipants === 4);
  const ownField = split || (videoLayout && (bigScreenShare || totalParticipants > 4));
  const showOwnTile = ownField && !selfHidden;
  if (!split) return { split, ownField, showOwnTile, cols: 2, firstSpans: false };
  const fields = showOwnTile ? totalParticipants : totalParticipants - 1;
  return { split, ownField, showOwnTile, cols: fields === 2 ? 1 : 2, firstSpans: fields === 3 };
}
