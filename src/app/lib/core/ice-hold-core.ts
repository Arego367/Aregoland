/**
 * 5410: the ICE candidates a peer sends before this end has its remote
 * description are held — and the hold is bounded by the core's rule, card
 * App part `idframe`, question `iceHold` (`ICE_HOLD_MAX` in
 * `core/src/cards/app/id_frame.rs`, 5399): at most 64 per line, a further
 * one pushes out the oldest. The live line asks it itself (`p2p-manager.ts`
 * `addOrQueueIce`); the 1:1 call (`call-manager.ts`), the house call's mesh
 * peers (`space-call-manager.ts`) and the own-device mesh
 * (`device-sync-mesh.ts`) hold through here. Holding, the flush after the
 * answer and emptying the hold stay with each caller.
 */
import { CoreCard, queryCard } from "@/app/lib/core/app-core";

/** Hold one candidate in `held`, first dropping as many of the oldest as the core says. */
export function holdIce<T>(held: T[], candidate: T): void {
  const drop = queryCard<number>(CoreCard.App, { idframe: { q: "iceHold", a: JSON.stringify({ held: held.length }) } });
  if (drop > 0) held.splice(0, drop);
  held.push(candidate);
}
