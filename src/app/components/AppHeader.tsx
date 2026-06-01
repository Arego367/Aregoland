import { useTranslation } from "react-i18next";
import { ArrowLeft, Plus as PlusIcon, Search, User, QrCode, Settings, HelpCircle } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import Button from "./Button";
import ProfileAvatar from "./ProfileAvatar";

// Aufgabe 1309: Eine `AppHeader`-Komponente für alle Screens. Identische Maße,
// identische Positionen — Wiedererkennung beim Navigieren. Keine Forks mehr
// pro Screen, Variation nur über Props. Vorgänger `SettingsHeaderActions` ist
// weggefallen — der Avatar-Slot lebt jetzt direkt im AppHeader (immer derselbe
// Dropdown mit Profil/QR/Einstellungen/Hilfe).

/** Plus-Knopf-Slot. Entweder mit direktem `onClick` oder mit Dropdown-Inhalt. */
export type AppHeaderPlus = {
  label: string;
  // ElementType<any>, damit Lucides ForwardRefExoticComponent durchgeht
  // (LucideProps ist weiter als das hier gerenderte size/className-Set).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  icon?: React.ElementType<any>;
  disabled?: boolean;
  disabledLabel?: string;
} & (
  | { onClick: () => void; menuContent?: never }
  | { onClick?: never; menuContent: React.ReactNode }
);

/** Search-Icon rechts vor dem Avatar. */
export interface AppHeaderSearch {
  onToggle: () => void;
  active: boolean;
  label?: string;
}

interface AppHeaderProps {
  /** Sichtbarer Titel. Weglassen, wenn der Gradient (Haus-Detail) den Kontext signalisiert. */
  title?: string;
  /** Screenreader-Titel — Pflicht wenn kein sichtbarer `title`. */
  srTitle?: string;
  /** Kleines Icon vor dem Titel (z.B. Modul-Icon). */
  titleIcon?: React.ReactNode;

  /** Pfeil-zurück links. Default true; Dashboard setzt false. */
  showBack?: boolean;
  /** Pflicht wenn `showBack !== false`. */
  onBack?: () => void;

  /** Ersatz-Inhalt für den Title-Bereich (z.B. Wetter-Mini im Dashboard, Breadcrumb in Wolke). Hat Vorrang vor title/titleIcon. */
  leadingContent?: React.ReactNode;

  /** Plus-Knopf rechts, direkt vor dem Avatar (rund, blau, 44×44). */
  plus?: AppHeaderPlus;

  /** Such-Icon zwischen rightExtra und Avatar. */
  search?: AppHeaderSearch;

  /** Extra-Inhalte rechts (vor Such-Icon + Avatar) — Sortier-Knopf, Call-Status, Mode-Switcher etc. */
  rightExtra?: React.ReactNode;

  /** Tailwind-Klasse für den Hintergrund (z.B. `bg-gradient-to-br from-…`). Ersetzt Default `bg-gray-900`. */
  backgroundGradient?: string;

  // Account-Menü (Pflicht)
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

export default function AppHeader({
  title,
  srTitle,
  titleIcon,
  showBack = true,
  onBack,
  leadingContent,
  plus,
  search,
  rightExtra,
  backgroundGradient,
  onOpenProfile,
  onOpenQRCode,
  onOpenSettings,
  onOpenHelp,
}: AppHeaderProps) {
  const { t } = useTranslation();
  const PlusIconC = plus?.icon ?? PlusIcon;

  return (
    <header
      className={`px-4 h-16 flex items-center sticky top-0 z-20 border-b border-gray-800 ${backgroundGradient ?? "bg-gray-900"}`}
    >
      {/* Left: Back + (Leading | TitleIcon + Title) */}
      <div className="flex items-center gap-2 flex-1 min-w-0">
        {showBack && onBack && (
          <Button
            variant="ghost"
            size="icon"
            onClick={onBack}
            aria-label={t("common.back")}
            className="-ms-2"
          >
            <ArrowLeft className="rtl-mirror" size={22} aria-hidden="true" />
          </Button>
        )}
        {leadingContent ?? (
          <>
            {titleIcon && <div className="shrink-0">{titleIcon}</div>}
            {title ? (
              <h1 className="text-lg font-bold text-white truncate">{title}</h1>
            ) : (
              srTitle && <h1 className="sr-only">{srTitle}</h1>
            )}
          </>
        )}
      </div>

      {/* Right: Extras + Search + Plus + Avatar-Dropdown.
          1360: Plus von der Mitte in die rechte Gruppe direkt vor den Avatar
          gewandert. Vorher rutschte er auf Screens ohne Titel an den linken
          Rand neben den Zurück-Pfeil und wirkte nervös. Jetzt fester Anker
          rechts (WhatsApp/Telegram/Signal-Pattern, daumen-erwartbar). */}
      <div className="flex items-center gap-1.5 shrink-0">
        {rightExtra}

        {search && (
          <Button
            variant="ghost"
            size="icon"
            onClick={search.onToggle}
            aria-label={search.label ?? t("common.search")}
            aria-pressed={search.active}
            title={search.label ?? t("common.search")}
            className={search.active ? "text-blue-300 bg-blue-500/15 hover:bg-blue-500/25" : "text-gray-300"}
          >
            <Search size={20} aria-hidden="true" />
          </Button>
        )}

        {plus && (
          plus.menuContent ? (
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <Button
                  size="icon"
                  aria-label={plus.label}
                  title={plus.label}
                  disabled={plus.disabled}
                  className={`shrink-0 ${plus.disabled ? "bg-gray-700/60 text-gray-400" : ""}`}
                >
                  <PlusIconC size={20} aria-hidden="true" />
                </Button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>{plus.menuContent}</DropdownMenu.Portal>
            </DropdownMenu.Root>
          ) : (
            <Button
              size="icon"
              onClick={() => { if (!plus.disabled) plus.onClick?.(); }}
              disabled={plus.disabled}
              aria-disabled={plus.disabled}
              aria-label={plus.disabled ? (plus.disabledLabel ?? plus.label) : plus.label}
              title={plus.disabled ? (plus.disabledLabel ?? plus.label) : plus.label}
              className={`shrink-0 ${plus.disabled ? "bg-gray-700/60 text-gray-400" : ""}`}
            >
              <PlusIconC size={20} aria-hidden="true" />
            </Button>
          )
        )}

        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            {/* 1356: 44×44 statt 40×40 — EAA-Touch-Ziel. Avatar ist auf jedem
                Screen sichtbar, hier zaehlt jeder Klick.
                EAA: Avatar ist selbst der Trigger (echter <button>) — so ist das
                Konto-Menü tastaturbedienbar und hat über aria-label einen Namen. */}
            <ProfileAvatar size={44} aria-label={t("common.myAccount")} />
          </DropdownMenu.Trigger>

          <DropdownMenu.Portal>
            <DropdownMenu.Content
              className="min-w-[220px] bg-gray-800 rounded-xl shadow-2xl p-2 border border-gray-700 z-50 me-4"
              sideOffset={8}
              align="end"
            >
              <DropdownMenu.Label className="px-2 py-2 text-xs font-semibold text-gray-500 uppercase tracking-wider">
                {t("common.myAccount")}
              </DropdownMenu.Label>

              <DropdownMenu.Item
                onClick={onOpenProfile}
                className="group flex items-center gap-3 px-3 py-2.5 text-sm text-gray-200 rounded-lg hover:bg-blue-600 hover:text-white outline-none cursor-pointer transition-colors"
              >
                <User size={18} aria-hidden="true" />
                <span className="font-medium">{t("common.profile")}</span>
              </DropdownMenu.Item>

              <DropdownMenu.Item
                onClick={onOpenQRCode}
                className="group flex items-center gap-3 px-3 py-2.5 text-sm text-gray-200 rounded-lg hover:bg-blue-600 hover:text-white outline-none cursor-pointer transition-colors"
              >
                <QrCode size={18} aria-hidden="true" />
                <span className="font-medium">{t("common.qrCode")}</span>
              </DropdownMenu.Item>

              <DropdownMenu.Item
                onClick={onOpenSettings}
                className="group flex items-center gap-3 px-3 py-2.5 text-sm text-gray-200 rounded-lg hover:bg-blue-600 hover:text-white outline-none cursor-pointer transition-colors"
              >
                <Settings size={18} aria-hidden="true" />
                <span className="font-medium">{t("common.settings")}</span>
              </DropdownMenu.Item>

              {onOpenHelp && (
                <DropdownMenu.Item
                  onClick={onOpenHelp}
                  className="group flex items-center gap-3 px-3 py-2.5 text-sm text-gray-200 rounded-lg hover:bg-blue-600 hover:text-white outline-none cursor-pointer transition-colors"
                >
                  <HelpCircle size={18} aria-hidden="true" />
                  <span className="font-medium">{t("common.help")}</span>
                </DropdownMenu.Item>
              )}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    </header>
  );
}
