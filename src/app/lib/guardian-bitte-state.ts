/**
 * Aregoland — asking the guardians for the Bitte without a place of its own,
 * and the state it stands in (cover sheet 2758, `0 App Module.md` 0.1.74).
 *
 * The one door for the contact scan on the child side (the calendar
 * subscription was the second until 3791): it sends through the relay queue as before and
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
import { loadVerwalterApproved } from "@/app/lib/child-lock";
import { currentGuardianRelay, flushGuardianRelayOutbox, loadGuardianRelays } from "@/app/lib/guardian-relay-outbox";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";
import {
  MAX_ID_LEN,
  guardianRelayWaits,
  requestContactApproval,
  type GuardianRelaySent,
} from "@/app/lib/parent-inbox";
import {
  addGuardianBitte,
  bittenAlIdNorm,
  bittenSaved,
  guardianBitteId,
  loadGuardianBitten,
  withdrawGuardianBitte,
  type ContactBitte,
} from "@/app/lib/guardian-bitten";
import type { SendingState } from "@/app/lib/sending-state";
import type { ShareableName } from "@/app/lib/shareable-name";

/**
 * The signs a Bitte can carry (0.1.68) — `null` is „this device does not know".
 * 3642ap: `not-out` = it cannot go out yet, because no envelope could be built
 * for one of the guardian devices and the queue never sends half a set (still
 * the clock, another word; Aras 3642ao).
 */
export type GuardianBitteSign = Extract<SendingState, "in-delivery" | "delivered"> | "not-out" | null;

/**
 * Records the Bitte after the request was queued. What the queue refused is not
 * recorded — then the reason stands at the door, as before (2158).
 */
/** What one contact ask comes to: whether it is kept as an ask (waiting or silent), without a relay id when silent, its relay payload and its entry. */
export function bittePlan(f: { deviceId: string; displayName: unknown; alId: string | null; sent: string; waits: boolean }): {
  record: boolean;
  relayless: boolean;
  payload: Record<string, unknown>;
  bitte: Omit<ContactBitte, "relayId" | "askedAt">;
} {
  // 4456bu: the ask's rules are the core's (card 2, part `guardianNotes`).
  const out = notesAsk<{ record: boolean; relayless: boolean; payload: string; bitte: string }>({ q: "bittePlan", f });
  return { record: out.record, relayless: out.relayless, payload: JSON.parse(out.payload), bitte: JSON.parse(out.bitte) };
}

function notesAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { guardianNotes: question });
}

/**
 * 2786e: an id the queue would cut. The relay payload carries an id cut to
 * MAX_ID_LEN, the record the whole id, and a withdrawal finds the entry by the
 * record's id — for a longer one it would miss, and the request would keep
 * waiting after the child took it back. No real device or space id is that
 * long; such a value comes from a forged QR, and it is refused, not cut.
 */
/** Does an id fit the guardian queue (non-empty, at most `MAX_ID_LEN`)? */
export function bitteFits(id: string): boolean {
  return notesAsk<boolean>({ q: "bitteFits", id: String(id ?? "") });
}

/** A contact scanned on the spot — or a member met in a group chat (`fromGroup`, 6660) — asked of the guardians. */
export function askGuardiansForContact(req: {
  fromDeviceId: string;
  fromDisplayName: ShareableName;
  fromPublicKeyJwk?: JsonWebKey;
  alId?: string;
  fromGroup?: boolean;
  groupName?: string;
}): GuardianRelaySent {
  if (!bitteFits(req.fromDeviceId)) return "refused";
  // 2786e: the AL-ID comes from the scanned QR — kept only in the shape an
  // AL-ID has, else not at all (the row then shows the name alone).
  const alId = normalizeAlId(req.alId);
  const sent = requestContactApproval({ ...req, ...(alId ? { fromAlId: alId } : {}) });
  const plan = bittePlan({ deviceId: req.fromDeviceId, displayName: req.fromDisplayName, alId, sent, waits: guardianRelayWaits(sent) });
  if (!plan.record) return sent;
  const relayId = plan.relayless ? "" : (currentGuardianRelay(plan.payload)?.relayId ?? "");
  addGuardianBitte({ ...plan.bitte, relayId, askedAt: Date.now() });
  return sent;
}

/** Clock, Haken, or nothing — see the head of this file. */
// (3900t: `guardianBitteSign` runs in the core, against the relay store.)

/**
 * Has what the Bitte asked for come true? Then it asks for nothing and its row
 * goes — the thing itself took its place (0.1.73): the person stands in
 * Menschen.
 */
/** The asks already answered: the contact approved, or already a contact (`contacts`: their device ids). */
export function bitteAnsweredIds(contacts: readonly string[]): string[] {
  return notesAsk<string[]>({ q: "bitteAnswered", contacts: [...contacts], norm: bittenAlIdNorm() });
}

export interface OpenGuardianBitte {
  bitte: ContactBitte;
  sign: GuardianBitteSign;
}

/**
 * The Bitten that stand at their place now, with their sign. Clears on the way
 * what stands no more: answered ones, and withdrawn ones the queue has let go.
 */
export function openGuardianBitten(): OpenGuardianBitte[] {
  // 3900t: the core walks the requests and asks the relay store itself; who has
  // been answered is read here (approved list, contacts).
  const norm = bittenAlIdNorm();
  const answeredIds = bitteAnsweredIds(loadContacts().map((c) => c.deviceId));
  type Out = { open: { bitte: string; sign: GuardianBitteSign }[]; saved: Parameters<typeof bittenSaved>[0] };
  const ask = () => actCard<Out>(CoreCard.Account, { guardianNotes: { op: "open", answered: answeredIds, norm } });
  let out: Out;
  try {
    out = ask();
  } catch {
    // An entry of the relay store without its id: given one where the old reader read it, then again.
    loadGuardianRelays();
    out = ask();
  }
  bittenSaved(out.saved);
  return out.open.map((o) => ({ bitte: JSON.parse(o.bitte) as ContactBitte, sign: o.sign }));
}

/**
 * „Bitte zurückziehen" at a contact Bitte. The queue lets the entry
 * go at its next pass (`relayObjectGone`), which is started here so it does not
 * wait for a guardian to come online. What already went out stays out.
 * `false` = the store did not take it; the Bitte still stands.
 */
export function withdrawGuardianBitteAt(b: ContactBitte): boolean {
  if (!withdrawGuardianBitte(guardianBitteId(b))) return false;
  void flushGuardianRelayOutbox();
  return true;
}
