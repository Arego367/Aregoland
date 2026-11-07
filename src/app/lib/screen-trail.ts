/**
 * 4114: the way back between the app's screens.
 *
 * The app switches screens through one state (`currentScreen` in App.tsx) and
 * keeps no browser history. Most screens used to answer back with a fixed
 * target — the start page — so a screen opened from another screen (the
 * calendar from a group's „weitere Termine", a house's tasks from the
 * calendar, …) lost its origin and back landed on the start page.
 *
 * The trail is the list of screens walked since the start page, the open one
 * last. Every screen change goes through {@link trailAfterMove}:
 *   - the start page empties it (it is the bottom of every way back);
 *   - a screen already on the trail cuts it back to there — whether the move
 *     was a back press or a forward jump onto a screen walked before, there
 *     is never a loop to walk back through;
 *   - any other screen is added on top.
 * Back ({@link trailBackTarget}) is the stop below the open screen that the
 * account can still reach; without one, the screen's own fallback.
 *
 * A stop carries `spot`: what the screen had open when it was left (the open
 * group in the circle, the open house), so back can open it again.
 */

export interface TrailStop<S extends string> {
  screen: S;
  spot?: TrailSpot;
}

/** What a screen had open inside itself when it was left. */
export interface TrailSpot {
  /** Kreis: the group card that was open. */
  groupId?: string | null;
  /** Spaces: the house and its tab that were open. */
  space?: { spaceId: string; tab: string } | null;
}

/** The trail after a screen change to `to`. */
export function trailAfterMove<S extends string>(trail: readonly TrailStop<S>[], to: S, home: S): TrailStop<S>[] {
  if (to === home) return [];
  const at = trail.findIndex((stop) => stop.screen === to);
  if (at >= 0) return trail.slice(0, at + 1);
  return [...trail, { screen: to }];
}

/**
 * 4015ag: the trail as a BACK press leaves it — the open screen (and anything
 * above it) taken off before the move. Without this, back to a screen's
 * fallback was stacked on top like a forward jump: after a reload the trail
 * was only the restored screen, back from Familie & Kinder went to its
 * fallback Kreis ([family, kreis]), back from Kreis found Familie below it,
 * and the arrow went round between the two for ever. Taken off first, the
 * fallback becomes the bottom, and its own back goes on down to the start page.
 */
export function trailAfterBack<S extends string>(trail: readonly TrailStop<S>[], current: S): TrailStop<S>[] {
  for (let i = trail.length - 1; i >= 0; i--) {
    if (trail[i].screen === current) return trail.slice(0, i);
  }
  return [...trail];
}

/** The trail with the open screen's (last stop's) spot noted, as it is left. */
export function trailWithSpot<S extends string>(trail: readonly TrailStop<S>[], screen: S, spot: TrailSpot | undefined): TrailStop<S>[] {
  const last = trail[trail.length - 1];
  if (!last || last.screen !== screen) return [...trail];
  return [...trail.slice(0, -1), spot ? { screen, spot } : { screen }];
}

/**
 * Where back from `current` goes: the nearest stop below it that `reachable`
 * still allows (a tile can have gone since — level, world lever), else
 * `fallback`.
 */
export function trailBackTarget<S extends string>(
  trail: readonly TrailStop<S>[],
  current: S,
  fallback: S,
  reachable: (screen: S) => boolean,
): TrailStop<S> {
  let at = -1;
  for (let i = trail.length - 1; i >= 0; i--) {
    if (trail[i].screen === current) { at = i; break; }
  }
  for (let i = (at >= 0 ? at : trail.length) - 1; i >= 0; i--) {
    if (trail[i].screen !== current && reachable(trail[i].screen)) return trail[i];
  }
  return { screen: fallback };
}
