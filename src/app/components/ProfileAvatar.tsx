import { useState, useEffect, forwardRef } from "react";
import type { ButtonHTMLAttributes } from "react";

function loadAvatar(): { avatarBase64: string | null; initials: string } {
  try {
    const profile = JSON.parse(localStorage.getItem("aregoland_profile") ?? "{}");
    const identity = JSON.parse(localStorage.getItem("aregoland_identity") ?? "{}");
    const firstName = profile.firstName ?? identity.displayName?.split(" ")[0] ?? "";
    const lastName = profile.lastName ?? identity.displayName?.split(" ").slice(1).join(" ") ?? "";
    const i1 = (firstName[0] ?? "").toUpperCase();
    const i2 = (lastName[0] ?? firstName[1] ?? "").toUpperCase();
    return { avatarBase64: profile.avatarBase64 ?? null, initials: i1 + i2 };
  } catch { return { avatarBase64: null, initials: "" }; }
}

// `onClick` ist optional, weil der Avatar als Radix-Dropdown-Trigger (`asChild`)
// genutzt wird — dann liefert Radix das Öffnen über die durchgereichten Props.
// `forwardRef` + Props-Spread sind Pflicht, damit `asChild` Fokus, Tastatur und
// ARIA korrekt auf den echten <button> legt (EAA: Konto-Menü tastaturbedienbar).
interface ProfileAvatarProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  size?: number;
}

const ProfileAvatar = forwardRef<HTMLButtonElement, ProfileAvatarProps>(
  function ProfileAvatar({ size = 44, className, ...rest }, ref) {
    const [avatar, setAvatar] = useState(loadAvatar);

    useEffect(() => {
      const refresh = () => setAvatar(loadAvatar());
      window.addEventListener("storage", refresh);
      return () => window.removeEventListener("storage", refresh);
    }, []);

    return (
      <button
        ref={ref}
        type="button"
        className={`rounded-full overflow-hidden border-2 border-transparent hover:border-blue-500 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 bg-gradient-to-br from-blue-600 to-blue-400 flex items-center justify-center shrink-0 ${className ?? ""}`}
        style={{ width: size, height: size }}
        {...rest}
      >
        {avatar.avatarBase64 ? (
          <img src={avatar.avatarBase64} alt="" className="w-full h-full object-cover" />
        ) : (
          <span className="text-sm font-bold text-white select-none" aria-hidden="true">{avatar.initials}</span>
        )}
      </button>
    );
  },
);

export default ProfileAvatar;
