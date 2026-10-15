/**
 * The password generator („Passwort würfeln", `Tresor-597.html` 4): length
 * 8–128, ab Werk 20, four character sets and „Verwechselbare weglassen"
 * (0 O 1 l I, off by default). Every character comes from
 * `crypto.getRandomValues` by rejection sampling, so no character is likelier
 * than another; every chosen set appears at least once.
 */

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

const SETS = {
  lower: "abcdefghijklmnopqrstuvwxyz",
  upper: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  digits: "0123456789",
  symbols: "!#$%&*+-=?@_",
} as const;

const AMBIGUOUS = /[0O1lI]/g;

/** A uniform random index below `n` (n ≤ 256). */
function randomBelow(n: number): number {
  const limit = 256 - (256 % n);
  const buf = new Uint8Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return buf[0] % n;
  }
}

/** `null` when no set is chosen or the length is outside 8–128 (the form refuses then). */
export function generatePassword(opts: GeneratorOptions): string | null {
  const chosen = (Object.keys(SETS) as (keyof typeof SETS)[])
    .filter((k) => opts[k])
    .map((k) => (opts.avoidAmbiguous ? SETS[k].replace(AMBIGUOUS, "") : SETS[k]));
  if (!chosen.length) return null;
  if (!Number.isInteger(opts.length) || opts.length < GENERATOR_MIN || opts.length > GENERATOR_MAX) return null;
  const all = chosen.join("");
  const chars: string[] = chosen.map((set) => set[randomBelow(set.length)]);
  while (chars.length < opts.length) chars.push(all[randomBelow(all.length)]);
  // Shuffle so the guaranteed characters do not stand at the front.
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomBelow(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}
