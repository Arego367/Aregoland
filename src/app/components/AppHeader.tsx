import { useTranslation } from "react-i18next";
import { ArrowLeft, User, QrCode, Settings, HelpCircle } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import ProfileAvatar from "./ProfileAvatar";

interface AppHeaderProps {
  /** Optional — when omitted, no title text is rendered (e.g. space-detail header where the gradient itself signals the house). */
  title?: string;
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  /** Primary action button in the center */
  action?: {
    icon: React.ComponentType<{ size?: number; className?: string }>;
    label: string;
    onClick: () => void;
    disabled?: boolean;
    disabledLabel?: string;
  };
  /** Extra content rendered in the center (e.g. add-new dropdown) */
  centerExtra?: React.ReactNode;
  /** Extra buttons rendered before the avatar (e.g. search icon, today button) */
  rightExtra?: React.ReactNode;
  /** Small icon rendered before the title (e.g. space avatar in space-detail header) */
  titleIcon?: React.ReactNode;
  /** Optional gradient background classes (e.g. for space-detail header). Replaces default bg. */
  bgClassName?: string;
  /** Screen-reader-only title for variants that render no visible title (e.g. space-detail header where the gradient signals the house). Falls back to `title` when omitted. */
  srTitle?: string;
}

export default function AppHeader({ title, onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, action, centerExtra, rightExtra, titleIcon, bgClassName, srTitle }: AppHeaderProps) {
  const { t } = useTranslation();

  return (
    <header className={`px-4 py-3 flex items-center sticky top-0 z-20 border-b border-gray-800 ${bgClassName ?? "bg-gray-900"}`}>
      {/* Left: Back + (optional Icon) + Title */}
      <div className="flex items-center gap-2 flex-1 min-w-0">
        <button onClick={onBack} aria-label={t("common.back")} className="p-2 -ml-2 text-gray-200 hover:text-white hover:bg-white/10 rounded-full transition-all shrink-0 focus-visible:ring-2 focus-visible:ring-blue-500">
          <ArrowLeft size={22} aria-hidden="true" />
        </button>
        {titleIcon && <div className="shrink-0">{titleIcon}</div>}
        {title
          ? <h1 className="text-lg font-bold text-white truncate">{title}</h1>
          : srTitle && <h1 className="sr-only">{srTitle}</h1>}
      </div>

      {/* Center: Primary action or custom center content */}
      {action && (
        <button
          onClick={() => { if (!action.disabled) action.onClick(); }}
          disabled={action.disabled}
          aria-disabled={action.disabled}
          aria-label={action.disabled ? (action.disabledLabel ?? action.label) : action.label}
          title={action.disabled ? (action.disabledLabel ?? action.label) : action.label}
          className={`flex items-center gap-1.5 px-3 py-2 rounded-xl max-[480px]:rounded-full max-[480px]:p-2.5 transition-all text-sm font-medium min-w-[44px] min-h-[44px] justify-center mx-2 shrink-0 focus-visible:ring-2 focus-visible:ring-blue-500 ${
            action.disabled
              ? "bg-gray-700/60 backdrop-blur-md text-gray-400 cursor-not-allowed"
              : "bg-blue-600 hover:bg-blue-500 text-white"
          }`}>
          <action.icon size={18} aria-hidden="true" />
          <span className="max-[480px]:hidden">{action.label}</span>
        </button>
      )}
      {centerExtra && <div className="mx-2 shrink-0">{centerExtra}</div>}

      {/* Right: Extra buttons + Avatar with dropdown */}
      <div className="flex items-center gap-1.5 flex-1 justify-end">
        {rightExtra}

        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <div>
              <ProfileAvatar onClick={() => {}} />
            </div>
          </DropdownMenu.Trigger>

          <DropdownMenu.Portal>
            <DropdownMenu.Content
              className="min-w-[220px] bg-gray-800 rounded-xl shadow-2xl p-2 border border-gray-700 z-50 mr-4"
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
                <User size={18} />
                <span className="font-medium">{t("common.profile")}</span>
              </DropdownMenu.Item>

              <DropdownMenu.Item
                onClick={onOpenQRCode}
                className="group flex items-center gap-3 px-3 py-2.5 text-sm text-gray-200 rounded-lg hover:bg-blue-600 hover:text-white outline-none cursor-pointer transition-colors"
              >
                <QrCode size={18} />
                <span className="font-medium">{t("common.qrCode")}</span>
              </DropdownMenu.Item>

              <DropdownMenu.Item
                onClick={onOpenSettings}
                className="group flex items-center gap-3 px-3 py-2.5 text-sm text-gray-200 rounded-lg hover:bg-blue-600 hover:text-white outline-none cursor-pointer transition-colors"
              >
                <Settings size={18} />
                <span className="font-medium">{t("common.settings")}</span>
              </DropdownMenu.Item>

              {onOpenHelp && (
                <DropdownMenu.Item
                  onClick={onOpenHelp}
                  className="group flex items-center gap-3 px-3 py-2.5 text-sm text-gray-200 rounded-lg hover:bg-blue-600 hover:text-white outline-none cursor-pointer transition-colors"
                >
                  <HelpCircle size={18} />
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
