/**
 * 3301 (F1): the ONE place that decides which own identity is used.
 *
 * A caller names its place — `{kind: 'haus', ref: spaceId}` — or nothing. A
 * place bound to a known identity (`registry.ts`) gets that identity; every
 * other place gets the page's own identity. Nothing else reads the bindings to
 * choose, so a new use (dating, polls …) only registers its kind.
 *
 * Result: an identity id, or `null` for the main identity — the same scope the
 * Signal store, its meta and MLS use (`signal/identity-scope.ts`).
 *
 * The page's own identity is still the active profile while the profile switch
 * exists (2.7.3): a separated profile runs under its own identity. The
 * H-slices of 3301 remove the switch; then it is always the main identity.
 */

import { activeSignalIdentityId } from '@/app/lib/signal/identity-scope';
import { identityHere, identityPlacesAsk, hereText } from '@/app/lib/core/identity-places-core';

export interface IdentityContext {
  /** Free string of the use, e.g. "haus". */
  kind?: string;
  /** What the use points at, e.g. the space id. */
  ref?: string;
}

/**
 * 5456: the rule is card 2's part `identityPlaces` (`speaker`, the first
 * binding of the place whose identity is still in the list). Without a place
 * the answer is the page's own identity and nothing is asked: that call comes
 * from the boot loader too, before the core is there (the boot loader itself
 * reads `activeSignalIdentityId`, `native/idb-mirror.ts`).
 */
export function identityFor(context: IdentityContext = {}): string | null {
  const { kind, ref } = context;
  if (kind && ref) {
    const here = identityHere();
    const bound = identityPlacesAsk<number | null>('speaker', { here: hereText(here), kind, ref });
    // A binding whose identity is gone from this device decides nothing.
    if (bound !== null) return here.bindings[bound].identityId;
  }
  return activeSignalIdentityId();
}
