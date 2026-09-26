/**
 * An invitation that was applied and produced no group — card 0.1.87 (2170).
 *
 * WHY THIS EXISTS. `applyHeldGroupInvitation` answers `null` in two cases: the
 * founder proof no longer holds, or I removed this group myself and what was
 * held is only a group message (1599). The funnel then drops the held
 * invitation, and until 2170 everything the person could see about it went in
 * the same move: the guardian really said yes, and the Kreis showed nothing
 * at all. Very likely the state behind „ich bestätige die zwei
 * Gruppen-Einladungen am Windows-Rechner und es passiert nichts" (1705) — a
 * „does not work" without a reason, which **P14** forbids.
 *
 * ONE IDENTIFIER AND NOTHING ELSE — the shape of `RefusedGroupMove` (**A13**,
 * **R6**). Not the held invitation: keeping it alive to carry a row would leave
 * a stranger's group name, sender and member list lying on a child's device.
 * So the row can name no group, ever, and that is structural — not read off
 * `childLocked`.
 *
 * WHICH SENTENCE is not stored here either: `doneInvitationLine`
 * (`group-guardian-admission.ts`) reads it off what this device holds at the
 * time of looking (0.1.80).
 *
 * WHEN IT GOES is keyed to the thing, and each clearing sits at the function
 * that makes it true (**S12**):
 *  - the group comes into being after all — at the group store's one meta
 *    write (`writeAllMeta` in `menschen-group-members.ts`), so every way a
 *    group arrives clears it, the device sync included. Until 2170p the
 *    clearing sat on `saveGroupMeta`, and the sync (`applyIncomingGroup`)
 *    writes past it: the group stood in the list with the row above it saying
 *    none had come into being (finding of the Tester);
 *  - the deletion note falls (`readmitGroup`) — it falls only where an
 *    invitation or the group itself came through. Left standing, the row would
 *    flip to „could not confirm who this group is from", a comparison this
 *    device never made (2170p);
 *  - a fresh invitation to the same group is held again (`holdGroupInvitation`);
 *  - the person clears the row ({@link dismissDoneGroupInvitation}).
 * Otherwise it stands.
 *
 * A LEAF: it imports nothing but the storage door, so the group store and the
 * deletion note can reach it. An import the other way would be a ring, and a
 * ring does not show as an error but as an empty value at load time (same build
 * as `group-move-refused.ts`).
 */

import { localKey, readLocal, readLocalList, writeLocalList } from "@/app/lib/local-store";

/**
 * Fired when a held invitation comes, goes or changes — the Kreis listens and
 * shows what is waiting, and what went through. Defined here because the row
 * below is the same row changing its sentence; `group-guardian-admission.ts`
 * re-exports it.
 */
export const HELD_GROUP_INVITATIONS_EVENT = "aregoland-group-invitations-held-changed";

function announce(): void {
  try { window.dispatchEvent(new CustomEvent(HELD_GROUP_INVITATIONS_EVENT)); } catch { /* SSR / no DOM */ }
}

export interface DoneGroupInvitation {
  groupId: string;
  /** When it went through (ms) — only for reading in the error case. */
  at: number;
}

const DONE_KEY = localKey("aregoland_group_invitations_done", {
  stays: "device",
  why: "Was DIESES Gerät mit einer gehaltenen Einladung versucht hat und woraus keine Gruppe wurde — die Einladung kam nur an dieses Gerät, der Versuch lief nur hier.",
});

export function loadDoneGroupInvitations(): DoneGroupInvitation[] {
  if (!readLocal(DONE_KEY)) return [];
  return readLocalList<DoneGroupInvitation>(DONE_KEY)
    .filter((d) => !!d && typeof d.groupId === "string" && !!d.groupId)
    .map((d) => ({ groupId: d.groupId, at: typeof d.at === "number" && Number.isFinite(d.at) ? d.at : 0 }));
}

/**
 * Its one caller is the funnel (`retireHeldGroupInvitation`) — the one place
 * that knows an invitation was tried. `false` = not stored.
 */
export function noteDoneGroupInvitation(groupId: string): boolean {
  const list = loadDoneGroupInvitations();
  if (list.some((d) => d.groupId === groupId)) return true;
  if (!writeLocalList(DONE_KEY, [...list, { groupId, at: Date.now() }])) return false;
  announce();
  return true;
}

/**
 * The row goes because the thing it is about is over. The cheap exit matters:
 * the group store calls this on every meta write, and for almost everybody
 * nothing is lying here.
 */
export function clearDoneGroupInvitation(groupId: string): void {
  if (!groupId || !readLocal(DONE_KEY)) return;
  clearDoneGroupInvitationsWhere((id) => id === groupId);
}

/** Every row whose group `isOver` says is over — for the group store's one write. */
export function clearDoneGroupInvitationsWhere(isOver: (groupId: string) => boolean): void {
  if (!readLocal(DONE_KEY)) return;
  const list = loadDoneGroupInvitations();
  const rest = list.filter((d) => !isOver(d.groupId));
  if (rest.length === list.length) return;
  if (writeLocalList(DONE_KEY, rest)) announce();
}

/**
 * „Eintrag entfernen" — takes ONLY the row. The stored yes stays, so a proper
 * invitation later applies without anybody being asked again; no signal leaves
 * the device and the inviter learns nothing (**P9**). `false` = the store did
 * not take it, and then the row stays standing and the screen says so.
 */
export function dismissDoneGroupInvitation(groupId: string): boolean {
  if (!groupId) return false;
  const list = loadDoneGroupInvitations();
  const rest = list.filter((d) => d.groupId !== groupId);
  if (rest.length === list.length) return true;
  if (!writeLocalList(DONE_KEY, rest)) return false;
  announce();
  return true;
}
