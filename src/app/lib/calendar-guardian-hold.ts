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
 */
import { sha256 } from "@/app/lib/vault/sync-crypto";
import { localKey, readLocalList, writeLocalList } from "@/app/lib/local-store";
import { wireName, type ShareableName } from "@/app/lib/shareable-name";
import { listGroupIds, loadGroupMembers, loadGroupMeta } from "@/app/lib/menschen-group-members";
import { requestCalendarInviteApproval, sendCalendarInviteWithdrawal } from "@/app/lib/parent-inbox";
import { isSenderAccountProven } from "@/app/lib/task-invitations";

const HELD_KEY = localKey("aregoland_calendar_invites_held", {
  stays: "transport",
  why: "Termin-Einladung an ein Kind unter 12, die auf das Ja des Verwalters wartet — kam nur an dieses Gerät.",
});

/** At most this many wait at once, and this many from one inviter (like the pending shares, 2943). */
const MAX_HELD = 30;
const MAX_HELD_PER_SENDER = 10;
/** A held invitation whose day lies this long behind asks for nothing any more. */
const STALE_AFTER_DAYS = 2;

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

/** The digest over the shown facts — the child computes it, the guardian signs it back. */
export function calendarInviteDigest(f: CalendarInviteFacts): string {
  const canonical = JSON.stringify([
    f.eventId, f.title, f.date, f.startTime ?? "", f.duration ?? "", f.customDurationMinutes ?? 0,
    f.endDate ?? "", f.address ?? "", f.organizerDeviceId,
  ]);
  return Array.from(sha256(new TextEncoder().encode(canonical)), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function loadHeldCalendarInvites(now = Date.now()): HeldCalendarInvite[] {
  return readLocalList<HeldCalendarInvite>(HELD_KEY)
    .filter((h) => !!h && typeof h.eventId === "string" && typeof h.digest === "string" && !isStale(h, now));
}

function isStale(h: { date: string; endDate?: string }, now: number): boolean {
  const last = Date.parse(`${h.endDate || h.date}T23:59:59`);
  return Number.isFinite(last) && now - last > STALE_AFTER_DAYS * 86_400_000;
}

export function heldCalendarInvite(eventId: string): HeldCalendarInvite | null {
  return loadHeldCalendarInvites().find((h) => h.eventId === eventId) ?? null;
}

function save(list: HeldCalendarInvite[]): boolean {
  return writeLocalList(HELD_KEY, list);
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
  if (!facts.eventId || !facts.organizerDeviceId || isStale(facts, now)) return false;
  const digest = calendarInviteDigest(facts);
  const list = loadHeldCalendarInvites(now);
  const prev = list.find((h) => h.eventId === facts.eventId);
  if (prev && prev.organizerDeviceId !== facts.organizerDeviceId) return false;
  if (prev && prev.digest === digest) return true;
  const rest = list.filter((h) => h.eventId !== facts.eventId);
  if (!prev && (rest.length >= MAX_HELD
    || rest.filter((h) => h.organizerDeviceId === facts.organizerDeviceId).length >= MAX_HELD_PER_SENDER)) return false;
  const entry: HeldCalendarInvite = {
    ...facts,
    organizerName: wireName(args.organizerName),
    ...(groupNameOf(facts.organizerDeviceId) ? { groupName: groupNameOf(facts.organizerDeviceId) } : {}),
    record: args.record,
    digest,
    heldAt: now,
  };
  if (!save([...rest, entry])) return false;
  if (!requestCalendarInviteApproval(entry)) {
    // Not in the queue: nothing would ever ask — hold nothing either, so a
    // resend of the invitation tries again.
    save(prev ? list : rest);
    return false;
  }
  return true;
}

/** The guardian's yes filed it (or it went otherwise) — it waits no longer. */
export function releaseHeldCalendarInvite(eventId: string): void {
  const list = loadHeldCalendarInvites();
  const rest = list.filter((h) => h.eventId !== eventId);
  if (rest.length !== list.length) save(rest);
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
