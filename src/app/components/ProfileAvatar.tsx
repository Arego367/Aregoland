import { useState, useEffect, forwardRef } from "react";
import type { ButtonHTMLAttributes } from "react";
import { useTranslation } from "react-i18next";
import { loadAlId } from "@/app/auth/identity";
import { isDeviceId } from "@/app/auth/crypto";
import { useSupportUnread } from "@/app/hooks/use-support-unread";

function loadAvatar(): { avatarBase64: string | null; initials: string } {
  try {
    const profile = JSON.parse(localStorage.getItem("aregoland_profile") ?? "{}");
    const identity = JSON.parse(localStorage.getItem("aregoland_identity") ?? "{}");
    // 448bd: Ohne gesetzten Namen wären die Initialen Hex-Zeichen der Geräte-ID
    // (Aras: „zeigt Anfang der Geräte-ID, nicht die AL-ID"). Stattdessen die
    // öffentliche AL-ID nehmen, wie überall sonst, wo früher die Geräte-ID stand.
    // 961: Seit dem Wurzel-Fix ist der Name in so einem Fall leer; diese Stelle
    // liest den Blob aber ROH (ohne `loadIdentity`, das Alt-Werte heilt), darum
    // zusätzlich per `isDeviceId` gegen jede Kennung sperren — auch gegen eine
    // fremde, die ein Alt-Wert hier hinterlassen haben könnte.
    const hasRealName =
      !!profile.firstName ||
      (!!identity.displayName && !isDeviceId(identity.displayName));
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

// `onClick` ist optional, weil der Avatar als Auslöser des Aufklapp-Menüs
// (`AppMenu`, 0.1.33) dient — dann liefert das Menü das Öffnen über die
// durchgereichten Props. `forwardRef` + Props-Spread sind Pflicht: das Menü
// hängt seinen Anker, seinen Auf/Zu-Zustand und die Tasten an genau diesen
// echten <button> (EAA: Konto-Menü tastaturbedienbar).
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
    // 642g: gemeinsamer Hook — dieselbe ungelesen-Quelle für Avatar, Konto-Menü
    // („Hilfe") und Hilfe-Screen („Meine Anliegen"), damit die Punkt-Spur überall
    // synchron an-/ausgeht.
    const supportUnread = useSupportUnread();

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
        className={`relative rounded-full border-2 border-transparent hover:border-accent transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent bg-icon-blue-solid text-white flex items-center justify-center shrink-0 ${className ?? ""}`}
        style={{ width: size, height: size }}
        {...rest}
      >
        {/* Avatar-Inhalt rund beschneiden — Beschnitt liegt auf diesem inneren
            Element, damit der Support-Punkt unten NICHT mit weggeschnitten wird. */}
        <span className="w-full h-full rounded-full overflow-hidden flex items-center justify-center">
          {avatar.avatarBase64 ? (
            <img src={avatar.avatarBase64} alt="" className="w-full h-full object-cover" />
          ) : (
            <span className="text-sm font-bold text-fg select-none" aria-hidden="true">{avatar.initials}</span>
          )}
        </span>
        {supportUnread && (
          <span
            // EAA: 3:1-Kontrast gegen den Avatar (heller roter Punkt) und gegen den
            // dunklen Kopf (Ring) — als Bild mit Namen für Screenreader gemeldet.
            className="absolute -top-0.5 -end-0.5 w-3 h-3 rounded-full bg-danger ring-2 ring-line"
            role="img"
            aria-label={t("help.supportUnreadBadge")}
          />
        )}
      </button>
    );
  },
);

export default ProfileAvatar;
