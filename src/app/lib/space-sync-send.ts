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
