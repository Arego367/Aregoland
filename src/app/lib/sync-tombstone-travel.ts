/**
 * The deletion notes that travel (5985v, card 0 0.134.8; 3301 H5b): what
 * `sync-engine.ts` hands its siblings beside a state or a change while a
 * hidden identity keeps some ids at home.
 *
 * `travellingTombstones` — the notes of the named pots (as
 * `exportTombstones` gives them); with a matcher, the ids it names are left
 * out, a pot left without a note is left out, the rest keeps its order.
 *
 * The matcher is the platform's (the identities layer knows what is hidden):
 * it is asked here over every note; what then travels is the core's (account
 * card part `sync`, question `travelling` over
 * `transport::sync::tombstones::travelling`).
 */

import { queryCard, CoreCard } from "@/app/lib/core/app-core";
import { exportTombstones, type TombstoneBundle } from "@/app/lib/device-sync-tombstones";

/** Does this id of this pot stay on this device? */
export type HomeMatch = (pot: string, id: string) => boolean;

/** The deletion notes of `potNames` without those whose id stays here. */
export function travellingTombstones(potNames: string[], home: HomeMatch | null): TombstoneBundle {
  const all = exportTombstones(potNames);
  if (!home) return all;
  const kept: [string, string][] = [];
  for (const [pot, set] of Object.entries(all)) {
    for (const id of Object.keys(set)) if (home(pot, id)) kept.push([pot, id]);
  }
  return JSON.parse(queryCard<string>(CoreCard.Account, { sync: { q: "travelling", pots: potNames.map(String), home: kept } })) as TombstoneBundle;
}
