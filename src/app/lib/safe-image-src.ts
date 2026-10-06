/**
 * An image address that came over the wire (a group's avatar, a member's
 * avatar) goes into `<img src>` only when it is a picture the device already
 * holds: a `data:image/…` address or a `blob:` address (2950f). Anything else —
 * `https://…` above all — would make the device fetch from a host a stranger
 * chose, and that host learns the reader's IP address and the moment the
 * screen was opened. `undefined` then; the caller shows its initials.
 */
export function localImageSrc(src: string | null | undefined): string | undefined {
  if (typeof src !== "string") return undefined;
  return src.startsWith("data:image/") || src.startsWith("blob:") ? src : undefined;
}
