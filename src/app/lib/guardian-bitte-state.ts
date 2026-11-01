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
import { actCard, CoreCard } from "@/app/lib/core/app-core";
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
function record(
  sent: GuardianRelaySent,
  payload: Record<string, unknown>,
  bitte: Omit<ContactBitte, "relayId" | "askedAt">,
): void {
  if (!guardianRelayWaits(sent) && sent !== "silent") return;
  const relayId = sent === "silent" ? "" : (currentGuardianRelay(payload)?.relayId ?? "");
  addGuardianBitte({ ...bitte, relayId, askedAt: Date.now() });
}

/**
 * 2786e: an id the queue would cut. The relay payload carries an id cut to
 * MAX_ID_LEN, the record the whole id, and a withdrawal finds the entry by the
 * record's id — for a longer one it would miss, and the request would keep
 * waiting after the child took it back. No real device or space id is that
 * long; such a value comes from a forged QR, and it is refused, not cut.
 */
const fitsQueue = (id: string): boolean => !!id && id.length <= MAX_ID_LEN;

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

/** Clock, Haken, or nothing — see the head of this file. */
// (3900t: `guardianBitteSign` runs in the core, against the relay store.)

/**
 * Has what the Bitte asked for come true? Then it asks for nothing and its row
 * goes — the thing itself took its place (0.1.73): the person stands in
 * Menschen.
 */
function answered(b: ContactBitte): boolean {
  return loadVerwalterApproved().includes(b.deviceId) || loadContacts().some((c) => c.deviceId === b.deviceId);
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
  const answeredIds = loadGuardianBitten().filter(answered).map((b) => b.deviceId);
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
