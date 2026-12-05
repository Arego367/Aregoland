/**
 * 1274 (Schritt J) — der EINE Weg, auf dem ein Hausstand dieses Gerät verlässt.
 *
 * `buildSyncPayload` gibt seit Schritt J `null` zurück, wenn an einen Empfänger
 * gar nichts hinausgehen darf: er ist kein Mitglied und das Haus steht nicht im
 * Verzeichnis (Begründung an `syncPayloadForRecipient` in `spaces-domain.ts`).
 * `null` bedeutet SCHWEIGEN — nicht „leer senden": eine leere Nutzlast wäre auf
 * der Empfangsseite an mehreren Stellen ein Löschbefehl, und eine Absage wäre
 * selbst eine Auskunft („dieses Haus gibt es", **S10**).
 *
 * Diese Funktion nimmt den Fall EINMAL ab, statt ihn an vierzehn Sende-Stellen
 * zu wiederholen. Wer stattdessen `buildSyncPayload` direkt ruft, bekommt einen
 * Übersetzungsfehler, solange er `null` nicht behandelt — das Netz bleibt also
 * gespannt, auch wenn jemand an dieser Funktion vorbeibaut.
 *
 * Der Rückgabewert ist immer ein Promise, das nicht wirft (wie die bisherigen
 * `.catch(() => {})` an den Sende-Stellen): ein Sync ist Beiwerk und darf den
 * Aufrufer nie mitreißen. Beim Schweigen ist es sofort erfüllt.
 */
import { buildSyncPayload, type Space } from "@/app/lib/spaces-domain";
import { sendSpaceSync } from "@/app/lib/spaces-api";
import { logDiag, shortId } from "@/app/lib/diagnostics";
import { houseRoles, houseText } from "@/app/lib/core/house-core";

export function sendSpaceSyncTo(recipientId: string, space: Space): Promise<void> {
  const payload = buildSyncPayload(space, recipientId);
  if (!payload) return Promise.resolve();
  // 3510cu: the house's node gets the house as well, once per burst, from the
  // device acting for the founder (node-house-state.ts checks who sends).
  void import("@/app/lib/node-house-state").then((m) => m.scheduleHouseStateToNodes(space.id), () => {});
  // 4012ax: a house state that did not leave says so in the `sync` probe — a
  // lost showing or deletion left no trace before (only a refusal was loud).
  return sendSpaceSync(recipientId, payload).then((r) => {
    if (r && !r.ok) logDiag("sync", "house sync not sent", `space=${shortId(space.id)} to=${shortId(recipientId)} why=${r.reason ?? "-"}${r.status ? ` status=${r.status}` : ""}`);
    // 5282: and one that left says so too (6:P31 could not tell „never sent" from „refused there").
    else if (r?.ok) logDiag("sync", "house sync sent", `space=${shortId(space.id)} to=${shortId(recipientId)} v=${payload.versionMeta?.version ?? "-"}`);
  }, () => {});
}

/**
 * 5949: an admission changed the roster — the house goes to EVERY member, not
 * only to the one taken in. Before, the founder sent it to the newcomer alone;
 * everyone else heard of the change only through the version probe on the
 * house's meta line, and that reaches only the devices that have this very
 * house open at that moment. A guest who joined earlier and sat on the house
 * list (or opened the house while the founder stood in its settings) never
 * listed the later joiners (seen in 5933f). The inbox line runs app-wide, so
 * every member online gets the new roster now; one who is offline gets it with
 * the next sync, as before. The node path does the same (3510eo: the node
 * sends every member the house). `newcomer` is skipped — its own send carries
 * the welcome and goes first. Recipients: `founderRosterTo` (the roster
 * without me), each payload filtered per recipient by `buildSyncPayload`.
 */
export function sendAdmissionToRoster(
  space: Space, myId: string, newcomer: string,
  send: (to: string, space: Space) => unknown = sendSpaceSyncTo,
): void {
  sendRosterChangeToRoster(space, myId, [newcomer], send);
}

/**
 * 5951: any change to who holds what in a house — a role set, added or taken,
 * a member put into a room, a cleanup downgrade — goes to EVERY member, like an
 * admission (5949). Before, the device that made the change sent the house to
 * the member concerned alone and left the rest to the meta-line probe, which
 * reaches only devices with this very house open. A member on the house list
 * kept the old roles; and when an admin (not the founder) made the change, the
 * founder did not have it either, so a later open ask (`askHouseStateOnOpen`)
 * was answered from the old state. `concerned` are skipped here — the caller
 * sends to them first (their own send carries the notice). Recipients:
 * `founderRosterTo` (the roster without me), each payload filtered per
 * recipient by `buildSyncPayload`.
 */
export function sendRosterChangeToRoster(
  space: Space, myId: string, concerned: readonly string[],
  send: (to: string, space: Space) => unknown = sendSpaceSyncTo,
): void {
  let to: string[] = [];
  try { to = houseRoles<string[]>("founderRosterTo", { space: houseText(space), me: houseText(myId) }); } catch { return; }
  for (const id of to) {
    if (typeof id !== "string" || !id || concerned.includes(id)) continue;
    void send(id, space);
  }
}
