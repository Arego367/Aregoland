/**
 * The header avatar's picture and initials (`ProfileAvatar.tsx`): the own
 * profile's picture, the initials from the profile name, the identity's
 * display name or the AL-ID.
 */
import { avatarDisplayName, loadAlId } from "@/app/auth/identity";
import { readLocal } from "@/app/lib/local-store";

export function loadAvatar(): { avatarBase64: string | null; initials: string } {
  try {
    const profile = JSON.parse(readLocal("aregoland_profile") ?? "{}");
    // 448bd: Ohne gesetzten Namen wären die Initialen Hex-Zeichen der Geräte-ID
    // (Aras: „zeigt Anfang der Geräte-ID, nicht die AL-ID"). Stattdessen die
    // öffentliche AL-ID nehmen, wie überall sonst, wo früher die Geräte-ID stand.
    // 961: Seit dem Wurzel-Fix ist der Name in so einem Fall leer; diese Stelle
    // liest den Blob aber ROH (ohne `loadIdentity`, das Alt-Werte heilt), darum
    // zusätzlich gegen jede Kennung sperren — auch gegen eine fremde, die ein
    // Alt-Wert hier hinterlassen haben könnte. 3906a: that rule runs in the core.
    const named = !!profile.firstName;
    const recordName = avatarDisplayName(named);
    const hasRealName = named || recordName !== null;
    const nameSource = hasRealName
      ? (named
          ? `${profile.firstName} ${profile.lastName ?? ""}`
          : recordName as string)
      // 2941f: from the AL-ID only what comes after its fixed "AL-" — read
      // whole, every nameless account showed the same "AL". The first two
      // characters of the identifier itself tell accounts apart.
      : (loadAlId() ?? "").replace(/^AL-/i, "").replace(/[^A-Za-z0-9]/g, "");
    const firstName = nameSource.split(" ")[0] ?? "";
    const lastName = nameSource.split(" ").slice(1).join(" ") ?? "";
    const i1 = (firstName[0] ?? "").toUpperCase();
    const i2 = (lastName[0] ?? firstName[1] ?? "").toUpperCase();
    return { avatarBase64: profile.avatarBase64 ?? null, initials: i1 + i2 };
  } catch { return { avatarBase64: null, initials: "" }; }
}
