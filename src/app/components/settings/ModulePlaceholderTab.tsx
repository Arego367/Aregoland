import { Users, Calendar, CircleDot, LayoutGrid, Globe, HeartHandshake, Euro, Cloud, CookingPot, type LucideIcon } from "lucide-react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import Badge from "../Badge";

export type ModuleSettingsId = "menschen" | "calendar" | "kreis" | "spaces" | "world" | "discover" | "money" | "cloud" | "cooking";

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
  menschen:  { labelKey: "dashboard.menschen",  icon: Users,          iconBg: "bg-icon-pink-soft",   iconColor: "text-icon-pink" },
  calendar:  { labelKey: "dashboard.calendar",  icon: Calendar,       iconBg: "bg-icon-violet-soft", iconColor: "text-icon-violet" },
  // 1490bf: Kreis has its own page (`KreisSettingsTab`); this row is only the record's completeness.
  kreis:     { labelKey: "dashboard.kreis",     icon: CircleDot,      iconBg: "bg-icon-blue-soft",   iconColor: "text-icon-blue" },
  spaces:    { labelKey: "dashboard.spacesLabel", icon: LayoutGrid,   iconBg: "bg-icon-amber-soft",  iconColor: "text-icon-amber" },
  world:     { labelKey: "dashboard.world",     icon: Globe,          iconBg: "bg-icon-green-soft",  iconColor: "text-icon-green",  bodyKey: "settings.modulePlaceholderWorld", comingSoon: true },
  // 385j: Entdecken has its own page (`DiscoverSettingsTab`); this row is only the record's completeness.
  discover:  { labelKey: "dashboard.discover",  icon: HeartHandshake, iconBg: "bg-icon-indigo-soft", iconColor: "text-icon-indigo" },
  // Geld ohne BALD-Schildchen: der Bereich wird zurzeit nicht weitergebaut und
  // wie es weitergeht ist offen — „bald" wäre eine Zusage in die Zukunft, und
  // genau die verbietet P15 auch dann, wenn sie gerade stimmen würde.
  money:     { labelKey: "dashboard.pay",       icon: Euro,           iconBg: "bg-icon-green-soft",  iconColor: "text-icon-green",  bodyKey: "money.devPausedNotice" },
  cloud:     { labelKey: "dashboard.cloud",     icon: Cloud,          iconBg: "bg-icon-teal-soft",   iconColor: "text-icon-teal" },
  // Kochen has its own page (`CookingSettingsTab`); this row is only the record's completeness.
  cooking:   { labelKey: "dashboard.cooking",   icon: CookingPot,     iconBg: "bg-icon-amber-soft",  iconColor: "text-icon-amber" },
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
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={title}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-lg mx-auto flex flex-col items-center justify-center text-center py-16 px-6">
          <div className={`${config.iconBg} ${config.iconColor} p-5 rounded-2xl mb-5 relative`}>
            <Icon size={32} aria-hidden="true" />
            {/* Merkmal am Inhalt → Schildchen (0.1.39) statt selbst gebauter
                Mini-Pille. */}
            {config.comingSoon && (
              <Badge className="absolute -top-2 -end-2 uppercase tracking-wider">
                {t('dashboard.comingSoon')}
              </Badge>
            )}
          </div>
          <p className="text-fg-muted text-sm leading-relaxed max-w-sm whitespace-pre-line">
            {bodyText}
          </p>
        </div>
      </div>
    </div>
  );
}
