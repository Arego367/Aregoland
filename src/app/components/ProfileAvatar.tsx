import { useState, useEffect, forwardRef } from "react";
import type { ButtonHTMLAttributes } from "react";
import { useTranslation } from "react-i18next";
import { loadAlId } from "@/app/auth/identity";
import { countUnreadSupportTickets, SUPPORT_UNREAD_EVENT } from "@/app/lib/supportTickets";

function loadAvatar(): { avatarBase64: string | null; initials: string } {
  try {
    const profile = JSON.parse(localStorage.getItem("aregoland_profile") ?? "{}");
    const identity = JSON.parse(localStorage.getItem("aregoland_identity") ?? "{}");
    // 448bd: Ohne gesetzten Namen trägt identity.displayName die rohe Geräte-ID
    // (Hex) — die Initialen wären dann Hex-Zeichen (Aras: „zeigt Anfang der
    // Geräte-ID, nicht die AL-ID"). Stattdessen die öffentliche AL-ID nehmen,
    // wie überall sonst, wo früher die Geräte-ID stand.
    const hasRealName =
      !!profile.firstName ||
      (!!identity.displayName && identity.displayName !== identity.deviceId);
    const nameSource = hasRealName
      ? (profile.firstName
          ? `${profile.firstName} ${profile.lastName ?? ""}`
          : identity.displayName)
      : (loadAlId() ?? "");
    const firstName = nameSource.split(" ")[0] ?? "";
    const lastName = nameSource.split(" ").slice(1).join(" ") ?? "";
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
    const { t } = useTranslation();
    const [avatar, setAvatar] = useState(loadAvatar);
    // 625j: Ungelesene Support-Antwort? Der Punkt am Avatar blubbert den Hinweis bis
    // zum Profil hoch (Einstieg „Mein Konto"), damit man eine Antwort sofort sieht,
    // ohne erst nach Mein Konto → Hilfe → Meine Anliegen zu navigieren.
    const [supportUnread, setSupportUnread] = useState<boolean>(() => countUnreadSupportTickets() > 0);

    useEffect(() => {
      const refresh = () => setAvatar(loadAvatar());
      window.addEventListener("storage", refresh);
      // 448bd: same-tab Aktualisierung — die AL-ID/das Profil kommt oft erst nach
      // dem ersten Server-Kontakt rein (`storage` feuert nicht im selben Tab).
      window.addEventListener("aregoland-al-id-updated", refresh);
      window.addEventListener("aregoland-profile-updated", refresh);
      // 625j: ungelesen-Stand same-tab (Event vom Poll/Chat) und cross-tab (storage)
      const refreshUnread = () => setSupportUnread(countUnreadSupportTickets() > 0);
      window.addEventListener(SUPPORT_UNREAD_EVENT, refreshUnread);
      window.addEventListener("storage", refreshUnread);
      return () => {
        window.removeEventListener("storage", refresh);
        window.removeEventListener("aregoland-al-id-updated", refresh);
        window.removeEventListener("aregoland-profile-updated", refresh);
        window.removeEventListener(SUPPORT_UNREAD_EVENT, refreshUnread);
        window.removeEventListener("storage", refreshUnread);
      };
    }, []);

    return (
      <button
        ref={ref}
        type="button"
        className={`relative rounded-full border-2 border-transparent hover:border-blue-500 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 bg-gradient-to-br from-blue-600 to-blue-400 flex items-center justify-center shrink-0 ${className ?? ""}`}
        style={{ width: size, height: size }}
        {...rest}
      >
        {/* Avatar-Inhalt rund beschneiden — Beschnitt liegt auf diesem inneren
            Element, damit der Support-Punkt unten NICHT mit weggeschnitten wird. */}
        <span className="w-full h-full rounded-full overflow-hidden flex items-center justify-center">
          {avatar.avatarBase64 ? (
            <img src={avatar.avatarBase64} alt="" className="w-full h-full object-cover" />
          ) : (
            <span className="text-sm font-bold text-white select-none" aria-hidden="true">{avatar.initials}</span>
          )}
        </span>
        {supportUnread && (
          <span
            // EAA: 3:1-Kontrast gegen den Avatar (heller roter Punkt) und gegen den
            // dunklen Kopf (Ring) — als Bild mit Namen für Screenreader gemeldet.
            className="absolute -top-0.5 -end-0.5 w-3 h-3 rounded-full bg-red-500 ring-2 ring-gray-900"
            role="img"
            aria-label={t("help.supportUnreadBadge")}
          />
        )}
      </button>
    );
  },
);

export default ProfileAvatar;
