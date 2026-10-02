/**
 * Aregoland — asking the guardians for the three Bitten without a place of
 * their own, and the state each of them stands in (cover sheet 2758,
 * `0 App Module.md` 0.1.74).
 *
 * The one door for the calendar subscription, the contact scan and the level
 * request on the child side: it sends through the relay queue as before and
 * then records the Bitte (`guardian-bitten.ts`) at the entry it went out as.
 * The record is what the place reads after a reload.
 *
 * **The sign is 0.1.68's, folded by 1983:** clock while it waits with no
 * guardian device having acknowledged it, Haken once one has. Never an X —
 * this queue has no deadline (1874). And no sign at all where this device knows
 * nothing: the entry is gone from the queue without a receipt having reached
 * this record (it never held the order, or the order never entered the queue).
 */

import { loadContacts } from "@/app/auth/contacts";
import { normalizeAlId } from "@/app/auth/identity";
import { loadFskLevel, loadVerwalterApproved } from "@/app/lib/child-lock";
import { loadSubscriptions, requestChildCalendarSubscription } from "@/app/lib/calendar-subscriptions";
import { currentGuardianRelay, flushGuardianRelayOutbox, guardianRelayWaiting } from "@/app/lib/guardian-relay-outbox";
import {
  MAX_ID_LEN,
  guardianRelayWaits,
  requestContactApproval,
  requestFskApproval,
  type GuardianRelaySent,
} from "@/app/lib/parent-inbox";
import {
  addGuardianBitte,
  dropGuardianBitten,
  guardianBitteId,
  loadGuardianBitten,
  withdrawGuardianBitte,
  type CalendarBitte,
  type ContactBitte,
  type GuardianBitte,
  type LevelBitte,
} from "@/app/lib/guardian-bitten";
import type { SendingState } from "@/app/lib/sending-state";
import type { ShareableName } from "@/app/lib/shareable-name";

/** The two signs a Bitte can carry (0.1.68) — `null` is „this device does not know". */
export type GuardianBitteSign = Extract<SendingState, "in-delivery" | "delivered"> | null;

/**
 * Records the Bitte after the request was queued. What the queue refused is not
 * recorded — then the reason stands at the door, as before (2158).
 */
function record(
  sent: GuardianRelaySent,
  payload: Record<string, unknown>,
  bitte: Omit<CalendarBitte, "relayId" | "askedAt"> | Omit<ContactBitte, "relayId" | "askedAt"> | Omit<LevelBitte, "relayId" | "askedAt">,
): void {
  if (!guardianRelayWaits(sent) && sent !== "silent") return;
  const relayId = sent === "silent" ? "" : (currentGuardianRelay(payload)?.relayId ?? "");
  addGuardianBitte({ ...bitte, relayId, askedAt: Date.now() } as GuardianBitte);
}

/**
 * 2786e: an id the queue would cut. The relay payload carries an id cut to
 * MAX_ID_LEN, the record the whole id, and a withdrawal finds the entry by the
 * record's id — for a longer one it would miss, and the request would keep
 * waiting after the child took it back. No real device or space id is that
 * long; such a value comes from a forged QR, and it is refused, not cut.
 */
const fitsQueue = (id: string): boolean => !!id && id.length <= MAX_ID_LEN;

/** The calendar subscription of a space, asked of the guardians. */
export function askGuardiansForCalendar(space: { id: string; name: string }): GuardianRelaySent {
  if (!fitsQueue(space.id)) return "refused";
  const sent = requestChildCalendarSubscription(space);
  record(
    sent,
    { t: "calendar_subscription_request", space_id: space.id.slice(0, MAX_ID_LEN) },
    { kind: "calendar", spaceId: space.id, spaceName: space.name },
  );
  return sent;
}

/** A contact scanned on the spot, asked of the guardians. */
export function askGuardiansForContact(req: {
  fromDeviceId: string;
  fromDisplayName: ShareableName;
  fromPublicKeyJwk?: JsonWebKey;
  alId?: string;
}): GuardianRelaySent {
  if (!fitsQueue(req.fromDeviceId)) return "refused";
  // 2786e: the AL-ID comes from the scanned QR — kept only in the shape an
  // AL-ID has, else not at all (the row then shows the name alone).
  const alId = normalizeAlId(req.alId);
  const sent = requestContactApproval(req);
  record(
    sent,
    { t: "contact_scan_request", from_device_id: req.fromDeviceId.slice(0, MAX_ID_LEN) },
    {
      kind: "contact",
      deviceId: req.fromDeviceId,
      displayName: String(req.fromDisplayName ?? ""),
      ...(alId ? { alId } : {}),
    },
  );
  return sent;
}

/** A level, asked of the guardians. Replaces the level Bitte that stood before. */
export function askGuardiansForLevel(level: number): GuardianRelaySent {
  const sent = requestFskApproval(level);
  record(sent, { t: "fsk_request" }, { kind: "level", level });
  return sent;
}

/** Clock, Haken, or nothing — see the head of this file. */
export function guardianBitteSign(b: GuardianBitte): GuardianBitteSign {
  if (b.reached) return "delivered";
  if (!b.relayId) return null;
  const waiting = guardianRelayWaiting(b.relayId);
  if (!waiting) return null;
  return waiting.reached ? "delivered" : "in-delivery";
}

/**
 * Has what the Bitte asked for come true? Then it asks for nothing and its row
 * goes — the thing itself took its place (0.1.73): the subscription stands in
 * the list, the person stands in Menschen, the level is set.
 */
function answered(b: GuardianBitte): boolean {
  if (b.kind === "calendar") return loadSubscriptions().some((s) => s.spaceId === b.spaceId);
  if (b.kind === "contact") {
    return loadVerwalterApproved().includes(b.deviceId) || loadContacts().some((c) => c.deviceId === b.deviceId);
  }
  return loadFskLevel() >= b.level;
}

export interface OpenGuardianBitte<B extends GuardianBitte = GuardianBitte> {
  bitte: B;
  sign: GuardianBitteSign;
}

/**
 * The Bitten that stand at their place now, with their sign. Clears on the way
 * what stands no more: answered ones, and withdrawn ones the queue has let go.
 */
export function openGuardianBitten(): OpenGuardianBitte[] {
  const all = loadGuardianBitten();
  const settled: string[] = [];
  const open: OpenGuardianBitte[] = [];
  for (const b of all) {
    if (answered(b)) { settled.push(guardianBitteId(b)); continue; }
    if (b.withdrawn) {
      if (!b.relayId || !guardianRelayWaiting(b.relayId)) settled.push(guardianBitteId(b));
      continue;
    }
    open.push({ bitte: b, sign: guardianBitteSign(b) });
  }
  dropGuardianBitten(settled);
  return open;
}

/**
 * „Bitte zurückziehen" at a calendar or contact Bitte. The queue lets the entry
 * go at its next pass (`relayObjectGone`), which is started here so it does not
 * wait for a guardian to come online. What already went out stays out.
 * `false` = the store did not take it; the Bitte still stands.
 */
export function withdrawGuardianBitteAt(b: CalendarBitte | ContactBitte): boolean {
  if (!withdrawGuardianBitte(guardianBitteId(b))) return false;
  void flushGuardianRelayOutbox();
  return true;
}
