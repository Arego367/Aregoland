/**
 * An image address that came over the wire (a group's avatar, a member's
 * avatar) goes into `<img src>` only when it is a picture the device already
 * holds: a `data:image/…` address or a `blob:` address (2950f). Anything else —
 * `https://…` above all — would make the device fetch from a host a stranger
 * chose, and that host learns the reader's IP address and the moment the
 * screen was opened. `undefined` then; the caller shows its initials.
 *
 * 4458b: the rule runs in the core (card 4, part `wire`,
 * `core/src/cards/people/wire.rs`). Only the address's head crosses — the
 * core reads no further, and an avatar's data address is tens of kilobytes.
 */
import { peopleAsk } from "@/app/lib/core/people-core";

/** How much of an address the core is shown (it reads `data:image/` at most). */
const HEAD_UNITS = 16;

export function localImageSrc(src: string | null | undefined): string | undefined {
  const head = typeof src === "string" ? src.slice(0, HEAD_UNITS) : (src ?? null);
  return peopleAsk<boolean>("wire", { q: "imageSrc", head: JSON.stringify(head) }) ? (src as string) : undefined;
}
