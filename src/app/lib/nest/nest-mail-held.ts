/**
 * The mails a contact's Nest holds for its owner (5975 option C) — the store
 * the mail route (`nest-mail-send.ts`) writes, read here on its own so the
 * chat sign (6290, card 0.1.68) can say „Sent" without loading the route.
 *
 * A held mail is accepted on the way: the recipient's Nest keeps it, none of
 * their devices took it yet. The Nest's late receipt (or its
 * `undeliverable`) takes it out of this store again.
 */

import { localKey, readLocalList, writeLocalList } from "@/app/lib/local-store";
import { targetOfRoom } from "@/app/lib/delivery-queue";

/** One held mail: what its receipt clears, which Nest holds it, the proof the ask names, when it was held and last asked. */
export interface NestHeldMail {
  id: string;
  roomId: string;
  nestId: string;
  msgIds: string[];
  packetIds: string[];
  proof: string;
  heldAt: number;
  askedAt: number;
}

export const NEST_MAIL_HELD_KEY = localKey("aregoland_nest_mail_held", {
  stays: "transport",
  why: "Welche Post das Nest eines Kontakts hält und wonach dieses Gerät dort fragt — gehört zur Warteschlange dieses Geräts; die Aufträge selbst reisen über den Topf delivery_order.",
});

/** 6290: fired after every write of the held store — the chat sign reads it again. */
export const NEST_MAIL_HELD_CHANGED = "aregoland-nest-mail-held-changed";

export function readNestHeld(): NestHeldMail[] {
  return readLocalList<NestHeldMail>(NEST_MAIL_HELD_KEY);
}

export function writeNestHeld(items: readonly NestHeldMail[]): void {
  writeLocalList(NEST_MAIL_HELD_KEY, items);
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new Event(NEST_MAIL_HELD_CHANGED));
  }
}

/**
 * 6290: which of these messages a Nest holds, for which target device —
 * `[message, target]` pairs. The target is the pair room's other device.
 */
export function nestHeldTargets(msgIds: ReadonlySet<string>): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const h of readNestHeld()) {
    if (!h || !Array.isArray(h.msgIds)) continue;
    const target = targetOfRoom(h.roomId);
    if (!target) continue;
    for (const m of h.msgIds) if (msgIds.has(m)) out.push([m, target]);
  }
  return out;
}
