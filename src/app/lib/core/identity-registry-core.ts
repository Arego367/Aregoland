/**
 * The web side of card 2's part `identityRegistry` (cover 4455 piece 5457;
 * `core/src/cards/account/identity_registry.rs`): the identity list and its
 * bindings, „me in this Haus", the join profile choice, the identity account
 * key's rules and the recovery keys. The adapters (`identities/registry.ts`,
 * `haus-identity.ts`, `join-profile.ts`, `identity-account-key.ts`,
 * `identity-recovery.ts`) read the stores, keep the crypto and the server
 * calls, and hand the facts in; the core decides.
 *
 * Stored lists cross as their JSON text (as `readLocalList` reads them) and
 * come back as the JSON text to write, so the bytes are the web's; answers
 * about `here` (`identity-places-core.ts`) are positions in its lists.
 */
import { queryCard, CoreCard, CoreRefused } from "@/app/lib/core/app-core";

/** One question of the part; a stored value the web code threw on comes back as the `TypeError`. */
export function registryAsk<T>(q: string, question: Record<string, unknown>): T {
  try {
    return queryCard<T>(CoreCard.Account, { identityRegistry: { q, ...question } });
  } catch (err) {
    if (err instanceof CoreRefused && err.rule === "identity-type-error") throw new TypeError("A stored identity value has a shape the code cannot read");
    throw err;
  }
}

/** A value as JSON text — `undefined` (and what `JSON.stringify` cannot write) as `null`. */
export function asText(v: unknown): string {
  return JSON.stringify(v) ?? "null";
}
