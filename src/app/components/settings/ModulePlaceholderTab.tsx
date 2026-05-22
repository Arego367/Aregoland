import { ArrowLeft, Users, Calendar, LayoutGrid, Globe, HeartHandshake, Euro, Cloud, type LucideIcon } from "lucide-react";
import SettingsHeaderActions from "./SettingsHeaderActions";

export type ModuleSettingsId = "menschen" | "calendar" | "spaces" | "world" | "discover" | "money" | "cloud";

interface ModuleConfig {
  labelKey: string;
  icon: LucideIcon;
  iconBg: string;
  iconColor: string;
}

const MODULE_CONFIG: Record<ModuleSettingsId, ModuleConfig> = {
  menschen:  { labelKey: "dashboard.menschen",  icon: Users,         iconBg: "bg-pink-500/20",    iconColor: "text-pink-400" },
  calendar:  { labelKey: "dashboard.calendar",  icon: Calendar,      iconBg: "bg-purple-500/20",  iconColor: "text-purple-400" },
  spaces:    { labelKey: "dashboard.spacesLabel", icon: LayoutGrid,  iconBg: "bg-orange-500/20",  iconColor: "text-orange-400" },
  world:     { labelKey: "dashboard.world",     icon: Globe,         iconBg: "bg-emerald-500/20", iconColor: "text-emerald-400" },
  discover:  { labelKey: "dashboard.discover",  icon: HeartHandshake,iconBg: "bg-indigo-500/20",  iconColor: "text-indigo-400" },
  money:     { labelKey: "dashboard.pay",       icon: Euro,          iconBg: "bg-green-500/20",   iconColor: "text-green-400" },
  cloud:     { labelKey: "dashboard.cloud",     icon: Cloud,         iconBg: "bg-teal-500/20",    iconColor: "text-teal-400" },
};

interface ModulePlaceholderTabProps {
  moduleId: ModuleSettingsId;
  onBack: () => void;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onOpenProfile?: () => void;
  onOpenSearch?: () => void;
}

export default function ModulePlaceholderTab({ moduleId, onBack, t, onOpenProfile, onOpenSearch }: ModulePlaceholderTabProps) {
  const config = MODULE_CONFIG[moduleId];
  const title = t(config.labelKey);
  const Icon = config.icon;

  return (
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
      <header className="px-4 py-4 flex items-center gap-4 bg-gray-900 sticky top-0 z-20 border-b border-gray-800">
        <button onClick={onBack} className="p-2 -ml-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full transition-all">
          <ArrowLeft size={24} />
        </button>
        <h1 className="text-xl font-bold flex-1 truncate">{title}</h1>
        <SettingsHeaderActions onOpenProfile={onOpenProfile} onOpenSearch={onOpenSearch} />
      </header>
      <div className="flex-1 overflow-y-auto p-4">
        <div className="max-w-lg mx-auto flex flex-col items-center justify-center text-center py-16 px-6">
          <div className={`${config.iconBg} ${config.iconColor} p-5 rounded-2xl mb-5`}>
            <Icon size={32} />
          </div>
          <p className="text-gray-300 text-sm leading-relaxed max-w-sm">
            {t('settings.modulePlaceholderText', { module: title })}
          </p>
        </div>
      </div>
    </div>
  );
}
