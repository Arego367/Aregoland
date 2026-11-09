import { useState, useEffect, forwardRef } from "react";
import type { ButtonHTMLAttributes } from "react";
import { loadAvatar } from "@/app/lib/profile-avatar";

// `onClick` ist optional, weil der Avatar als Auslöser des Aufklapp-Menüs
// (`AppMenu`, 0.1.33) dient — dann liefert das Menü das Öffnen über die
// durchgereichten Props. `forwardRef` + Props-Spread sind Pflicht: das Menü
// hängt seinen Anker, seinen Auf/Zu-Zustand und die Tasten an genau diesen
// echten <button> (EAA: Konto-Menü tastaturbedienbar).
interface ProfileAvatarProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  size?: number;
  /**
   * The button's name, rendered as sr-only content — not `aria-label`: as the
   * menu trigger this is a popup button, and Android drops an attribute name
   * there (3636).
   */
  label: string;
}

const ProfileAvatar = forwardRef<HTMLButtonElement, ProfileAvatarProps>(
  function ProfileAvatar({ size = 44, label, className, ...rest }, ref) {
    const [avatar, setAvatar] = useState(loadAvatar);

    useEffect(() => {
      const refresh = () => setAvatar(loadAvatar());
      window.addEventListener("storage", refresh);
      // 448bd: same-tab Aktualisierung — die AL-ID/das Profil kommt oft erst nach
      // dem ersten Server-Kontakt rein (`storage` feuert nicht im selben Tab).
      window.addEventListener("aregoland-al-id-updated", refresh);
      window.addEventListener("aregoland-profile-updated", refresh);
      return () => {
        window.removeEventListener("storage", refresh);
        window.removeEventListener("aregoland-al-id-updated", refresh);
        window.removeEventListener("aregoland-profile-updated", refresh);
      };
    }, []);

    return (
      <button
        ref={ref}
        type="button"
        className={`rounded-full border-2 border-transparent hover:border-accent transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent bg-icon-blue-solid text-white flex items-center justify-center shrink-0 ${className ?? ""}`}
        style={{ width: size, height: size }}
        {...rest}
      >
        <span className="sr-only">{label}</span>
        {/* Avatar-Inhalt rund beschneiden. */}
        <span className="w-full h-full rounded-full overflow-hidden flex items-center justify-center">
          {avatar.avatarBase64 ? (
            <img loading="lazy" decoding="async" src={avatar.avatarBase64} alt="" className="w-full h-full object-cover" />
          ) : (
            <span className="text-sm font-bold select-none" aria-hidden="true">{avatar.initials}</span>
          )}
        </span>
      </button>
    );
  },
);

export default ProfileAvatar;
