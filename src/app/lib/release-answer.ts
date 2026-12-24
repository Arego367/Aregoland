/**
 * 6682 (cards 2 2.5.8, 4 4.26): what a released person answered to the child's
 * contact request. A release puts the person into the child's list; the person
 * gets a contact request from the child, under their switch „requests by
 * recommendation and link" (4.30). Until they accept, nothing passes between
 * the two — before 6682 nobody was told.
 *
 * Kept on the child's device beside the release (`aregoland_child_guardian_state`,
 * the core's part `guardianState`), reported to the guardians with the rest of
 * that state and shown at their grant. A block is told nowhere: the server
 * answers a blocked child like everybody, so it reads „off" or „waiting" as
 * the switch says.
 */
import { useEffect, useState } from "react";
import { isChildAccount } from "@/app/lib/child-lock";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";

/** Asked, no answer known · refused by their switch · they hold the child. */
export type ReleaseAnswer = "waiting" | "off" | "accepted";

/** What the guardian reads: `silent` = `waiting`, asked seven days ago or longer (6682x). */
export type ReleaseState = ReleaseAnswer | "silent";

/** Fired on the child's device when an answer changed. */
export const RELEASE_ANSWER_EVENT = "aregoland-release-answer";

interface ReleasedContact { granted?: boolean; answer?: ReleaseAnswer }

/** The answer for `contactId` on this child device; null = not released here, or never asked. */
export function releaseAnswerHere(contactId: string): ReleaseAnswer | null {
  if (!contactId || !isChildAccount()) return null;
  const state = JSON.parse(queryCard<string>(CoreCard.Account, { guardianState: { q: "state" } })) as { contacts?: Record<string, ReleasedContact> };
  const c = state.contacts?.[contactId];
  return c?.granted === true ? c.answer ?? null : null;
}

/**
 * The person's answer became known. The core takes it only for a contact a
 * guardian released, and never undoes „accepted"; a change goes to the guardians.
 * With „waiting" it keeps when the person was asked; `anew` = asked again now,
 * the seven days the guardian reads by start over (6682x).
 */
export function noteReleaseAnswer(contactId: string, answer: ReleaseAnswer, anew = false): void {
  if (!contactId || !isChildAccount()) return;
  if (!actCard<{ send: boolean }>(CoreCard.Account, { guardianState: { op: "contactAnswer", contact: contactId, answer, now: Date.now(), anew } }).send) return;
  window.dispatchEvent(new Event(RELEASE_ANSWER_EVENT));
  // Loaded late: that file hangs on the grants and the contacts, which hang on the pairing that calls here.
  void import("@/app/lib/child-guardian-state").then((m) => m.scheduleChildGuardianStateSend("change"));
}

/** {@link releaseAnswerHere}, following changes while the page is open. */
export function useReleaseAnswer(contactId: string): ReleaseAnswer | null {
  const [answer, setAnswer] = useState(() => releaseAnswerHere(contactId));
  useEffect(() => {
    const read = () => setAnswer(releaseAnswerHere(contactId));
    read();
    window.addEventListener(RELEASE_ANSWER_EVENT, read);
    return () => window.removeEventListener(RELEASE_ANSWER_EVENT, read);
  }, [contactId]);
  return answer;
}
