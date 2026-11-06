/**
 * The group image (2950s, card 11 Circle 11.41): a shared group property like
 * the name. The owner picks a photo, it is re-encoded here on the device and
 * goes to the members inside `meta_updated` (`groupMeta.avatar`).
 *
 * What the wire may carry (2950f): only a small `data:image/{jpeg,png,webp}`
 * — never a URL, which `<img src>` would fetch and so tell a stranger's server
 * the member's address. An empty string is the removal: an older client
 * stores it as is, and `localImageSrc("")` draws the initials there too.
 */

import { houseRoles, houseText as T } from "@/app/lib/core/house-core";

// 4015g: what a member takes from the wire — the group image and the group
// name — is decided on the core (`core/src/cards/house/house_images.rs`, card 6
// 6.141 part 8g, start module); the canvas stays here.

/** Longest edge of the stored picture — it is only ever drawn as a circle. */
export const GROUP_AVATAR_MAX_EDGE = 256;
/** Upper bound for a received picture (characters of the data URL). A 256 px
 *  JPEG at 0.82 stays well under 60 000; a bigger one was not made by us. */
export const GROUP_AVATAR_MAX_CHARS = 120_000;

// (`/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/` — on the core.)

/**
 * Check a group image from the wire. `""` is the removal and is passed on;
 * anything that is not a small inline picture is `undefined` — the caller then
 * keeps what it had.
 */
export function acceptGroupAvatar(raw: unknown): string | undefined {
  return houseRoles<string | null>("groupAvatarAccept", { raw: T(raw) }) ?? undefined;
}

/**
 * Turn a picked file into the group image: scaled to {@link GROUP_AVATAR_MAX_EDGE},
 * always re-encoded as JPEG (whatever came in — metadata like the place a photo
 * was taken does not survive the canvas). `null` if the file is no readable
 * image or the result would not pass {@link acceptGroupAvatar} on the other side.
 */
export async function makeGroupAvatar(file: File): Promise<string | null> {
  if (!file.type.startsWith("image/")) return null;
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("image_load_failed"));
      i.src = url;
    });
    const longest = Math.max(img.width, img.height);
    if (!longest) return null;
    const scale = longest > GROUP_AVATAR_MAX_EDGE ? GROUP_AVATAR_MAX_EDGE / longest : 1;
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    // JPEG has no transparency — a transparent PNG gets a white ground, not black.
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const out = canvas.toDataURL("image/jpeg", 0.82);
    return acceptGroupAvatar(out) ? out : null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Longest group name the rename field takes. */
export const GROUP_NAME_MAX = 40;
/**
 * Check a group name from the wire: trimmed, not empty, not absurdly long —
 * up to 200, wider than the field, because names made elsewhere (invitations,
 * older clients) were never cut to 40.
 */
export function acceptGroupName(raw: unknown): string | undefined {
  return houseRoles<string | null>("groupNameAccept", { raw: T(raw) }) ?? undefined;
}
