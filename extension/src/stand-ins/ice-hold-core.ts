/**
 * Stand-in for `src/app/lib/core/ice-hold-core.ts` in the extension (5410,
 * see README.md). Since 5410 `device-sync-mesh.ts` holds a link's early ICE
 * candidates through `holdIce`, which asks the core (card App, part
 * `idframe`, question `iceHold`); the extension carries no core (no
 * WebAssembly). This holds by the same rule as `core/src/cards/app/id_frame.rs`
 * (`ICE_HOLD_MAX`): at most 64, a further one pushes out the oldest; held
 * against the core's vectors by `tests/extension-ice-hold.smoke.mjs`.
 */

const ICE_HOLD_MAX = 64;

/** Hold one candidate in `held`, first dropping as many of the oldest as the bound says. */
export function holdIce<T>(held: T[], candidate: T): void {
  const drop = Math.max(0, held.length + 1 - ICE_HOLD_MAX);
  if (drop > 0) held.splice(0, drop);
  held.push(candidate);
}
