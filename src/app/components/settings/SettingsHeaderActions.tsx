/**
 * SettingsHeaderActions — gemeinsamer Right-Slot-Block in jedem Settings-Header
 * (Hauptseite und alle Sub-Tabs). Liefert die zwei Aktionen:
 *
 *   1. Lupe — Tap öffnet die Suche. Auf der Hauptseite klappt die Suchleiste
 *      darunter auf. In Sub-Tabs ruft sie `onOpenSearch` auf — der wechselt
 *      üblicherweise zur Hauptseite (Settings) und aktiviert dort die Suche.
 *
 *   2. Avatar — runder Profil-Knopf, führt direkt in `Mein Konto → Profil`.
 *
 * Wird unmittelbar nach `<h1>` eingehängt, h1 sollte `flex-1` haben damit das
 * Layout zusammen läuft.
 */
import { Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import ProfileAvatar from "../ProfileAvatar";

interface Props {
  onOpenProfile?: () => void;
  onOpenSearch?: () => void;
  searchActive?: boolean;
}

export default function SettingsHeaderActions({ onOpenProfile, onOpenSearch, searchActive }: Props) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-1.5 shrink-0">
      {onOpenSearch && (
        <button
          onClick={onOpenSearch}
          aria-label={t('settings.searchToggle')}
          aria-pressed={!!searchActive}
          title={t('settings.searchToggle')}
          className={`p-2 rounded-full min-w-[44px] min-h-[44px] flex items-center justify-center transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 ${
            searchActive
              ? "text-blue-300 bg-blue-500/15 hover:bg-blue-500/25"
              : "text-gray-300 hover:text-white hover:bg-white/10"
          }`}
        >
          <Search size={18} />
        </button>
      )}
      {onOpenProfile && (
        <ProfileAvatar onClick={onOpenProfile} size={36} />
      )}
    </div>
  );
}
