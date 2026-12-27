/**
 * 7027 — what a server answer or a background run says about ONE house is
 * written onto the house as it is STORED at that moment (card 6.102, 6.74).
 *
 * WHY NOT INTO THE SCREEN'S STATE. The house screen put such answers into its
 * list state and stored that list after the next render. Any other writer that
 * stored the houses in between (the node grant, a signed proof, a sync) also
 * replaced that list — and the answer was gone. A house founded on a node lost
 * its AL-H-ID this way: grant and anchor answer arrive in the same moment. The
 * id is the short name of the house's public page, so the founder's device had
 * no page to give, and nobody saw why.
 *
 * Read, change and store happen in one turn here; the "spaces changed" event of
 * `saveSpaces` brings the result to every open screen.
 */
import { loadSpaces, saveSpaces, type Space } from "@/app/lib/spaces-domain";
import { isSpaceDead } from "@/app/lib/space-death";

/** Puts `patch` onto the stored house. False: no such house, a dead one, or not stored. No write when nothing changes. */
export function keepOnHouse(spaceId: string, patch: Partial<Space>): boolean {
  if (isSpaceDead(spaceId)) return false;
  const all = loadSpaces();
  const idx = all.findIndex((s) => s.id === spaceId);
  if (idx < 0) return false;
  const before = all[idx] as unknown as Record<string, unknown>;
  const changed = Object.entries(patch).some(([k, v]) => JSON.stringify(before[k]) !== JSON.stringify(v));
  if (!changed) return true;
  all[idx] = { ...all[idx], ...patch };
  return saveSpaces(all);
}

/**
 * The anchor's answer (`initSpaceSubscription`) onto the house. An answer
 * without an AL-H-ID never takes a known one away. When the house gets its id
 * now, the public page can go to the node for the first time — it goes at once.
 */
export function keepAnchorAnswer(spaceId: string, patch: Partial<Space>, alId: string | null | undefined): boolean {
  const known = loadSpaces().find((s) => s.id === spaceId)?.alId;
  const kept = keepOnHouse(spaceId, alId ? { ...patch, alId } : patch);
  if (kept && alId && alId !== known) {
    void import("@/app/lib/space-site-node").then((m) => m.publishSiteToNodes(spaceId)).catch(() => {});
  }
  return kept;
}
