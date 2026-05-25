import { Users, Calendar, LayoutGrid, Globe, HeartHandshake, Euro, Cloud, type LucideIcon } from "lucide-react";
import AppHeader from "../AppHeader";

export type ModuleSettingsId = "menschen" | "calendar" | "spaces" | "world" | "discover" | "money" | "cloud";

interface ModuleConfig {
  labelKey: string;
  icon: LucideIcon;
  iconBg: string;
  iconColor: string;
  /** i18n-Schlüssel für den Hinweis-Text. Wenn nicht gesetzt, greift der generische `settings.modulePlaceholderText`. */
  bodyKey?: string;
  /** Wenn true: BALD-Badge im Header der Platzhalter-Karte. Aufgabe 1374 — Welt+Geld als saubere BALD-Platzhalter. */
  comingSoon?: boolean;
}

const MODULE_CONFIG: Record<ModuleSettingsId, ModuleConfig> = {
  menschen:  { labelKey: "dashboard.menschen",  icon: Users,          iconBg: "bg-pink-500/20",    iconColor: "text-pink-400" },
  calendar:  { labelKey: "dashboard.calendar",  icon: Calendar,       iconBg: "bg-purple-500/20",  iconColor: "text-purple-400" },
  spaces:    { labelKey: "dashboard.spacesLabel", icon: LayoutGrid,   iconBg: "bg-orange-500/20",  iconColor: "text-orange-400" },
  world:     { labelKey: "dashboard.world",     icon: Globe,          iconBg: "bg-emerald-500/20", iconColor: "text-emerald-400", bodyKey: "settings.modulePlaceholderWorld", comingSoon: true },
  discover:  { labelKey: "dashboard.discover",  icon: HeartHandshake, iconBg: "bg-indigo-500/20",  iconColor: "text-indigo-400" },
  money:     { labelKey: "dashboard.pay",       icon: Euro,           iconBg: "bg-green-500/20",   iconColor: "text-green-400",   bodyKey: "settings.modulePlaceholderMoney", comingSoon: true },
  cloud:     { labelKey: "dashboard.cloud",     icon: Cloud,          iconBg: "bg-teal-500/20",    iconColor: "text-teal-400" },
};

interface ModulePlaceholderTabProps {
  moduleId: ModuleSettingsId;
  onBack: () => void;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

export default function ModulePlaceholderTab({ moduleId, onBack, t, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: ModulePlaceholderTabProps) {
  const config = MODULE_CONFIG[moduleId];
  const title = t(config.labelKey);
  const Icon = config.icon;
  const bodyText = config.bodyKey ? t(config.bodyKey) : t('settings.modulePlaceholderText', { module: title });

  return (
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
      <AppHeader
        title={title}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
      />
      <div className="flex-1 overflow-y-auto p-4">
        <div className="max-w-lg mx-auto flex flex-col items-center justify-center text-center py-16 px-6">
          <div className={`${config.iconBg} ${config.iconColor} p-5 rounded-2xl mb-5 relative`}>
            <Icon size={32} aria-hidden="true" />
            {config.comingSoon && (
              <span className="absolute -top-2 -right-2 px-2 py-0.5 bg-gray-700 text-gray-300 text-[10px] font-semibold uppercase tracking-wider rounded-full">
                {t('dashboard.comingSoon')}
              </span>
            )}
          </div>
          <p className="text-gray-300 text-sm leading-relaxed max-w-sm whitespace-pre-line">
            {bodyText}
          </p>
        </div>
      </div>
    </div>
  );
}
