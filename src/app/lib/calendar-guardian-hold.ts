/**
 * 4175 (Aras 4175e) — child side: an appointment invitation for a child under
 * 12 from somebody who is not its guardian waits HERE for the guardian's yes.
 *
 * Under 12 the child is never asked (the child lock, `gateIncomingShare`). Up
 * to 4175 such an invitation was dropped; now, when a guardian is linked, it is
 * held on this device — not shown to the child — and the guardians are asked
 * through the sealed relay (`requestCalendarInviteApproval`). Their signed yes
 * (`child_calendar_invite_approved`, `use-child-actions.ts`) files it; a no
 * stays on the guardian's device and the held invitation ends with its day.
 * Without a guardian nothing is held: it stays dropped, as before.
 *
 * The yes covers exactly what the guardian was shown ({@link calendarInviteDigest}):
 * an invitation the organizer changed meanwhile asks again instead of riding
 * on the old yes.
 *
 * 4456c: the rules (digest, staleness, caps, the same invitation again, a
 * changed one, another inviter) run in the core (card 2, part
 * `childCalendar`, `core/src/cards/account/child_calendar.rs`, start module).
 * Here stay what is the web's: `Date.parse` of a day the app did not write
 * (the core asks), the name's wire form, which group of mine the inviter is
 * in, the question through the relay, whether a line is the organizer's.
 */

import { localKey } from "@/app/lib/local-store";
import { wireName, type ShareableName } from "@/app/lib/shareable-name";
import { listGroupIds, loadGroupMembers, loadGroupMeta } from "@/app/lib/menschen-group-members";
import { requestCalendarInviteApproval, sendCalendarInviteWithdrawal } from "@/app/lib/parent-inbox";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";

/** The store the core writes (its key is generated from this declaration). */
export const CALENDAR_INVITES_HELD_KEY = localKey("aregoland_calendar_invites_held", {
  stays: "transport",
  why: "Termin-Einladung an ein Kind unter 12, die auf das Ja des Verwalters wartet — kam nur an dieses Gerät.",
});

/** What the guardian is shown — and what his yes is bound to. */
export interface CalendarInviteFacts {
  eventId: string;
  title: string;
  date: string;
  startTime?: string;
  duration?: string;
  customDurationMinutes?: number;
  endDate?: string;
  address?: string;
  organizerDeviceId: string;
}

export interface HeldCalendarInvite extends CalendarInviteFacts {
  organizerName: ShareableName;
  /** The group of mine the inviter is in, when exactly one is (Q517). */
  groupName?: string;
  /** The invitation as the receive handler would file it. */
  record: unknown;
  digest: string;
  heldAt: number;
}

interface Need { key: string; fn: string; args: (string | null)[] }

/** One call of the core's `childCalendar` part, answering what it asks (`Date.parse`). */
function calendarCore<T>(act: boolean, body: Record<string, unknown>): T {
  const answers: Record<string, unknown> = {};
  for (;;) {
    const call = { childCalendar: { ...body, answers } };
    const out = (act ? actCard(CoreCard.Account, call) : queryCard(CoreCard.Account, call)) as T | { need: Need[] };
    if (!out || typeof out !== "object" || !("need" in out)) return out as T;
    for (const n of out.need) {
      // NaN does not cross as JSON: `null`.
      const ms = Date.parse(JSON.parse(n.args[0] ?? "null") as string);
      answers[n.key] = Number.isNaN(ms) ? null : ms;
    }
  }
}

/** The digest over the shown facts — the child computes it, the guardian signs it back. */
export function calendarInviteDigest(f: CalendarInviteFacts): string {
  return queryCard<string>(CoreCard.Account, { childCalendar: { q: "digest", facts: JSON.stringify(f) } });
}

export function loadHeldCalendarInvites(now = Date.now()): HeldCalendarInvite[] {
  return JSON.parse(calendarCore<string>(false, { q: "held", now })) as HeldCalendarInvite[];
}

export function heldCalendarInvite(eventId: string): HeldCalendarInvite | null {
  const one = calendarCore<string | null>(false, { q: "heldOne", event: String(eventId), now: Date.now() });
  return one === null ? null : (JSON.parse(one) as HeldCalendarInvite);
}

/** The one group of mine the inviter stands in, by name — none or several: nothing. */
function groupNameOf(organizerDeviceId: string): string | undefined {
  const names = listGroupIds()
    .filter((gid) => !loadGroupMeta(gid)?.membershipEndedAt && loadGroupMembers(gid).some((m) => m.deviceId === organizerDeviceId))
    .map((gid) => loadGroupMeta(gid)?.name ?? "");
  return names.length === 1 && names[0] ? names[0] : undefined;
}

/**
 * Holds the invitation and asks the guardians. `true` = it is held and the
 * question lies in the relay queue (the receive handler then acknowledges it as
 * filed); `false` = nothing is held, the caller drops it as before.
 *
 * The same invitation again: unchanged, it neither stacks nor asks twice; changed
 * by its organizer, it replaces the held one and asks again (the old yes does
 * not cover it). Another inviter under the same id is refused.
 */
export function holdCalendarInviteForGuardian(args: {
  facts: CalendarInviteFacts;
  organizerName: unknown;
  record: unknown;
}, now = Date.now()): boolean {
  const { facts } = args;
  const group = facts.eventId && facts.organizerDeviceId ? groupNameOf(facts.organizerDeviceId) : undefined;
  const out = calendarCore<{ result: "no" | "same" | "held"; entry?: string; undo?: string }>(true, {
    op: "hold",
    facts: JSON.stringify(facts),
    name: JSON.stringify(wireName(args.organizerName)),
    ...(group ? { group } : {}),
    ...(args.record === undefined ? {} : { record: JSON.stringify(args.record) }),
    now,
  });
  if (out.result !== "held") return out.result === "same";
  if (!requestCalendarInviteApproval(JSON.parse(out.entry as string) as HeldCalendarInvite)) {
    // Not in the queue: nothing would ever ask — hold nothing either, so a
    // resend of the invitation tries again.
    actCard(CoreCard.Account, { childCalendar: { op: "restore", list: out.undo } });
    return false;
  }
  return true;
}

/** The guardian's yes filed it (or it went otherwise) — it waits no longer. */
export function releaseHeldCalendarInvite(eventId: string): void {
  calendarCore<null>(true, { op: "release", event: String(eventId), now: Date.now() });
}

/**
 * The organizer withdrew the invitation (`calendar_invite_cancel`): the held one
 * goes, and the guardian's card with it. `true` = there was one, and the line it
 * came over is its organizer's (proven, as for the invitation itself).
 */
export function withdrawHeldCalendarInvite(eventId: string, transportPeerId: string | null): boolean {
  const held = heldCalendarInvite(eventId);
  if (!held || !transportPeerId || !isSenderAccountProven(held.organizerDeviceId, transportPeerId)) return false;
  releaseHeldCalendarInvite(eventId);
  sendCalendarInviteWithdrawal(eventId);
  return true;
}
