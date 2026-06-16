import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Calendar, Cloud, Globe, LayoutGrid, PanelTop, type LucideIcon } from "lucide-react";
import AppHeader from "../AppHeader";
import Toggle from "../Toggle";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import NoticeBox from "../NoticeBox";
import {
  HEADER_ACTION_CATALOG,
  HEADER_ACTIONS_CHANGED_EVENT,
  loadHeaderActionPinsFor,
  resetHeaderActionPins,
  setHeaderActionPin,
  type HeaderModuleId,
} from "@/app/lib/header-actions";

type SectionTileTone = "amber" | "green" | "teal" | "cyan" | "blue" | "indigo" | "violet" | "pink";

interface HeaderActionsSettingsTabProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

// Modul-Optik wie im Dashboard/Farb-System (MODULE_COLORS): gleiche Kachel-Farbe,
// gleiches Symbol — Wiedererkennung in der Einstellungs-Liste.
const MODULE_META: Record<HeaderModuleId, { icon: LucideIcon; tone: SectionTileTone }> = {
  calendar: { icon: Calendar, tone: "violet" },
  community: { icon: LayoutGrid, tone: "amber" },
  world: { icon: Globe, tone: "teal" },
  cloud: { icon: Cloud, tone: "cyan" },
};

export default function HeaderActionsSettingsTab({
  onBack,
  onOpenProfile,
  onOpenQRCode,
  onOpenSettings,
  onOpenHelp,
  onOpenSearch,
}: HeaderActionsSettingsTabProps) {
  const { t } = useTranslation();
  const [openModule, setOpenModule] = useState<HeaderModuleId | null>(null);
  // Pin-Zustand je Modul im lokalen State spiegeln (für sofortiges Toggle-Feedback).
  const [pins, setPins] = useState<Record<HeaderModuleId, Set<string>>>(() => {
    const map = {} as Record<HeaderModuleId, Set<string>>;
    for (const entry of HEADER_ACTION_CATALOG) map[entry.module] = loadHeaderActionPinsFor(entry.module);
    return map;
  });

  useEffect(() => {
    const reload = () => {
      const map = {} as Record<HeaderModuleId, Set<string>>;
      for (const entry of HEADER_ACTION_CATALOG) map[entry.module] = loadHeaderActionPinsFor(entry.module);
      setPins(map);
    };
    window.addEventListener(HEADER_ACTIONS_CHANGED_EVENT, reload);
    window.addEventListener("storage", reload);
    return () => {
      window.removeEventListener(HEADER_ACTIONS_CHANGED_EVENT, reload);
      window.removeEventListener("storage", reload);
    };
  }, []);

  const togglePin = (module: HeaderModuleId, actionId: string) => {
    const wasPinned = pins[module]?.has(actionId) ?? false;
    setHeaderActionPin(module, actionId, !wasPinned);
    setPins((prev) => {
      const next = new Set(prev[module]);
      if (wasPinned) next.delete(actionId);
      else next.add(actionId);
      return { ...prev, [module]: next };
    });
  };

  const totalPinned = HEADER_ACTION_CATALOG.reduce((sum, e) => sum + (pins[e.module]?.size ?? 0), 0);

  const handleReset = () => {
    resetHeaderActionPins();
    const map = {} as Record<HeaderModuleId, Set<string>>;
    for (const entry of HEADER_ACTION_CATALOG) map[entry.module] = new Set();
    setPins(map);
  };

  return (
    <div className="flex flex-col h-screen w-full bg-background text-fg font-sans">
      <AppHeader
        title={t("headerActions.tabTitle")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        search={{ onToggle: onOpenSearch, active: false, label: t("settings.searchToggle") }}
      />

      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-4 max-w-lg mx-auto">
          <NoticeBox icon={<PanelTop size={16} />}>{t("headerActions.intro")}</NoticeBox>

          {HEADER_ACTION_CATALOG.map((entry) => {
            const meta = MODULE_META[entry.module];
            const pinnedSet = pins[entry.module] ?? new Set<string>();
            return (
              <CollapsibleSection
                key={entry.module}
                variant="card"
                title={t(entry.titleKey)}
                leading={<SectionTile icon={meta.icon} tone={meta.tone} />}
                isOpen={openModule === entry.module}
                onToggle={() =>
                  setOpenModule((prev) => (prev === entry.module ? null : entry.module))
                }
              >
                <ul className="p-4 space-y-2">
                  {entry.actions.map((action) => {
                    const label = t(action.labelKey);
                    const checked = pinnedSet.has(action.id);
                    return (
                      <li
                        key={action.id}
                        className="flex items-center gap-3 px-3 py-2 rounded-xl border border-line bg-surface min-h-[56px]"
                      >
                        <span className="flex-1 text-sm font-medium text-fg truncate">{label}</span>
                        <Toggle
                          checked={checked}
                          onChange={() => togglePin(entry.module, action.id)}
                          aria-label={t(
                            checked ? "headerActions.unpinAction" : "headerActions.pinAction",
                            { name: label },
                          )}
                        />
                      </li>
                    );
                  })}
                </ul>
              </CollapsibleSection>
            );
          })}

          {totalPinned > 0 && (
            <button
              type="button"
              onClick={handleReset}
              className="w-full text-sm text-fg-muted hover:text-fg px-3 py-2 rounded-xl border border-line hover:bg-surface-2 transition-colors focus-visible:ring-2 focus-visible:ring-accent min-h-[44px]"
            >
              {t("headerActions.reset")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
