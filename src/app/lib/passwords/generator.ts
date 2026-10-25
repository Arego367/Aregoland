/**
 * The password generator („Passwort würfeln", `Tresor-597.html` 4): length
 * 8–128, ab Werk 20, four character sets and „Verwechselbare weglassen"
 * (0 O 1 l I, off by default). Every character comes from
 * `crypto.getRandomValues` by rejection sampling, so no character is likelier
 * than another; every chosen set appears at least once.
 *
 * Since 3828c the drawing runs in the core's cards module
 * (`core/src/cards/passwords/generator.rs`, card 0.134.5) over bytes this
 * file draws from `crypto.getRandomValues` — the core takes them one per draw,
 * as this file did, and asks for more when they run out. The randomness stays
 * the platform's.
 */

import { CoreCard, queryCard } from "@/app/lib/core/app-core";

export const GENERATOR_MIN = 8;
export const GENERATOR_MAX = 128;
export const GENERATOR_DEFAULT_LENGTH = 20;

export interface GeneratorOptions {
  length: number;
  lower: boolean;
  upper: boolean;
  digits: boolean;
  symbols: boolean;
  /** Leave out 0 O 1 l I — for a password that is read off and typed by hand. */
  avoidAmbiguous: boolean;
}

export const GENERATOR_DEFAULTS: GeneratorOptions = {
  length: GENERATOR_DEFAULT_LENGTH,
  lower: true,
  upper: true,
  digits: true,
  symbols: true,
  avoidAmbiguous: false,
};

const hex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

/** Bytes in one draw at most (`getRandomValues` takes 65 536). */
const MAX_DRAW = 65_536;

/** `null` when no set is chosen or the length is outside 8–128 (the form refuses then). */
export function generatePassword(opts: GeneratorOptions): string | null {
  let random = "";
  for (let want = 0; ; want = Math.min(MAX_DRAW, Math.max(256, want * 2))) {
    if (want) random += hex(crypto.getRandomValues(new Uint8Array(want)));
    const done = queryCard<{ password?: string | null; more?: true }>(CoreCard.Passwords, {
      generator: { q: "generate", opts: JSON.stringify(opts), random },
    });
    if (!done.more) return done.password ?? null;
  }
}
