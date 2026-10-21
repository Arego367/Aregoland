/**
 * 3509d: who a group call can NOT ring, said before it rings.
 *
 * The receiver drops a group ring from a sender who is not its contact
 * (`shouldDropIncomingFrom`, 11.12) — on purpose and silently, so a stranger
 * who writes me into a group cannot ring me. The caller used to learn nothing
 * of that: the overlay waited the whole ring window. This counts, on the
 * caller's side, the members who are not the caller's contacts — the same
 * root question (`isUnknownSender`), asked as the identity the group knows.
 * Own devices (linked ones, further identities) are never counted.
 */
import { isUnknownSender } from "@/app/lib/menschen-unknown";
import { ownDeviceIds } from "@/app/lib/tasks";

export function groupMembersNotContacts(memberDeviceIds: readonly string[], asOwnDeviceId: string): { notContacts: string[]; others: number } {
  const own = ownDeviceIds();
  own.add(asOwnDeviceId);
  const seen = new Set<string>();
  const notContacts: string[] = [];
  for (const id of memberDeviceIds) {
    if (!id || own.has(id) || seen.has(id)) continue;
    seen.add(id);
    if (isUnknownSender(id, asOwnDeviceId)) notContacts.push(id);
  }
  return { notContacts, others: seen.size };
}

/** The sentence for the call overlay, or `null` when every member can be rung. */
export function groupCallReachNotice(reach: { notContacts: string[]; others: number }, t: (key: string, opts?: Record<string, unknown>) => string): string | null {
  const n = reach.notContacts.length;
  if (n === 0) return null;
  return n === reach.others ? t("groupCall.noContacts") : t("groupCall.notContacts", { count: n });
}
