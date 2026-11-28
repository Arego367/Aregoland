/**
 * Stand-in for `src/app/lib/arego-code.ts` in the extension (5414, see
 * README.md). Since 4458b the app's module asks the core (card 4, part
 * `wire`) to stamp a QR code; the extension carries no core. It stamps only
 * the one code it shows — its pairing offer as a vault device — and does so
 * with the rule of `core/src/cards/people/wire.rs` (`stamp`): `AG1`, ONE type
 * letter, `:`, the body as it is. Held against the core's vectors
 * (`tests/extension-arego-code.smoke.mjs`).
 */

/** The known Aregoland code types (the app module's type). */
export type AregoCodeType = "contact" | "device" | "space" | "child" | "vault";

const SCHEME = "AG1";

/** Type → its one letter (`wire.rs` `letter`). */
const LETTER: Readonly<Record<AregoCodeType, string>> = {
  contact: "c",
  device: "d",
  space: "s",
  child: "k",
  vault: "v",
};

/** `AG1<t>:<body>`; an unknown type is refused, as the core refuses it. */
export function stampAregoCode(type: AregoCodeType, body: string): string {
  const letter = Object.hasOwn(LETTER, type) ? LETTER[type] : undefined;
  if (!letter) throw new Error(`people wire: unknown code type \`${type}\``);
  return `${SCHEME}${letter}:${body}`;
}
