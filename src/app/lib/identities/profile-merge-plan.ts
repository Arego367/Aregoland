/**
 * 3301 (H5): what each key of a profile's put-away stand becomes in the one view.
 *
 * MEASURED (15.10.2026, `localKey`/`localKeyFamily` declarations of the app):
 * 460 keys — 87 travel in 68 sync pots, 33 travel with a Haus, 18 with their
 * sender, 11 with the guardian, 7 lie on the server, the rest stay on the
 * device (transport, device, secret, cache, marker, diagnostics, unserved).
 * A put-away stand (`__p_<id>__<key>`) holds every `aregoland_*` key of the
 * profile's namespace (`profiles.ts` `isProfileScopedKey`).
 *
 * Every key falls into exactly one class ({@link classifyStandKey}):
 *  - `identity`  — the profile's OWN singular state (its identity, AL-ID,
 *                  level, account key and secret, own card, its device and
 *                  sync bookkeeping). It belongs to the identity's record and
 *                  key store (`registry.ts`, `keys.ts`) and never merges into
 *                  the page's state. What has no place there is kept aside.
 *  - `relation`  — the identity's relationships, converted to the identity-tagged
 *                  stores of H4: contacts, blocks, contact categories, chat rows,
 *                  incoming requests, waiting contact jobs, delivery orders and
 *                  the sending ledger, the asked-notes of pairings.
 *  - `setting`   — a personal app setting (theme, language, notifications …):
 *                  the one view keeps the page's; the profile's value is kept aside.
 *  - `shared`    — pots whose items can be shared with other people (Kreis
 *                  groups and their content, calendar invitations, tasks and
 *                  lists, cost split, polls …): by the CEO's rule A (3301bh) a
 *                  shared item stays the profile's and works AS the profile
 *                  (H5c); an unshared one merges plainly.
 *  - `own`       — the person's own, unshared data (calendar, diary, recipes,
 *                  world, weather, passwords …): merged plainly (H5d).
 *  - `union`     — everything else, keyed by ids that are unique to the
 *                  profile's world (its Häuser, its pair rooms, its waiting
 *                  sends): merged structurally ({@link unionValues}).
 *
 * Since 5459 (cover 4455) the classes, the structural union and the rest of
 * the merge's rules (`profile-merge.ts`) are card 2's part `profileMerge`
 * (`core/src/cards/account/profile_merge.rs`); this file asks it.
 */

import { CoreCard, queryCard } from '@/app/lib/core/app-core';

/** The classes of a stand key (see the head). */
export type StandKeyClass = 'identity' | 'relation' | 'setting' | 'shared' | 'own' | 'union';

/**
 * Where the web threw a `TypeError` on a broken stand, the core refuses with
 * one; it is thrown as one again.
 */
export function asTypeError(err: unknown): unknown {
  const message = err instanceof Error ? err.message : String(err);
  const at = message.indexOf('TypeError: ');
  return at >= 0 ? new TypeError(message.slice(at + 'TypeError: '.length)) : err;
}

/** One question of card 2's part `profileMerge`. */
function ask<T>(q: string, question: Record<string, unknown>): T {
  try {
    return queryCard<T>(CoreCard.Account, { profileMerge: { q, ...question } });
  } catch (err) {
    throw asTypeError(err);
  }
}

export function classifyStandKey(key: string): StandKeyClass {
  return ask<StandKeyClass>('classify', { key });
}

/**
 * Merge a stand value into the page's value of the same key. Lists keyed by an
 * id gain the stand's items (the newer one wins on the same id), maps gain the
 * stand's keys, and a plain value stays the page's — then `conflict` says the
 * stand's differed (the caller keeps it aside: nothing is lost).
 */
export function unionValues(mainRaw: string | null, standRaw: string): { raw: string; conflict: boolean } {
  const { raw, conflict } = ask<{ raw: string; conflict: boolean }>('union', { main: mainRaw, stand: standRaw });
  return { raw, conflict };
}
