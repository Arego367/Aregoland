import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Globe, ChevronRight, BookOpenText } from "lucide-react";
import AppHeader from "../AppHeader";
import SettingsCard from "../SettingsCard";
import {
  listFilters,
  listLists,
  loadWorldSettings,
  saveSettings,
} from "@/app/lib/world-storage";
import { broadcastSettings } from "@/app/lib/world-sync";
import { MODULE_COLORS } from "@/app/lib/module-colors";
import type {
  WorldDisplayMode,
  WorldEntity,
  WorldSettings,
} from "@/app/lib/world-types";

interface WorldSettingsTabProps {
  onBack: () => void;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

const DISPLAY_MODES: WorldDisplayMode[] = ["cards", "rows", "grid", "list"];

/**
 * Welt-Einstellungs-Tab (Aufgabe 1382). Ersetzt den ModulePlaceholder-Eintrag
 * für `world` durch einen echten Tab mit globaler Anzeige-Form-Einstellung
 * und einem optionalen Sprung-Ziel beim Öffnen.
 */
export default function WorldSettingsTab({
  onBack,
  onOpenProfile,
  onOpenQRCode,
  onOpenSettings,
  onOpenHelp,
  onOpenSearch,
}: WorldSettingsTabProps) {
  const { t } = useTranslation();
  const [settings, setSettings] = useState<WorldSettings>(() => loadWorldSettings());
  const [entities, setEntities] = useState<WorldEntity[]>(() => loadEntities());

  useEffect(() => {
    const refresh = () => {
      setSettings(loadWorldSettings());
      setEntities(loadEntities());
    };
    window.addEventListener("aregoland-world-settings-changed", refresh);
    window.addEventListener("aregoland-world-filters-changed", refresh);
    window.addEventListener("aregoland-world-lists-changed", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("aregoland-world-settings-changed", refresh);
      window.removeEventListener("aregoland-world-filters-changed", refresh);
      window.removeEventListener("aregoland-world-lists-changed", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  const updateDisplayMode = (mode: WorldDisplayMode) => {
    saveSettings({ displayMode: mode });
    const fresh = loadWorldSettings();
    broadcastSettings(fresh);
  };

  const updateStartEntity = (id: string | undefined) => {
    saveSettings({ startEntityId: id });
    const fresh = loadWorldSettings();
    broadcastSettings(fresh);
  };

  return (
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
      <AppHeader
        title={t("world.title")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        search={{
          onToggle: onOpenSearch,
          active: false,
          label: t("settings.searchToggle"),
        }}
      />

      <div className="flex-1 overflow-y-auto p-4">
        <div className="max-w-lg mx-auto space-y-4">
          {/* Header-Karte mit Modul-Identität */}
          <SettingsCard padding="lg" className="text-center space-y-2">
            <div
              className={`mx-auto w-14 h-14 rounded-2xl ${MODULE_COLORS.world.bgSoft} ${MODULE_COLORS.world.text} flex items-center justify-center`}
              aria-hidden="true"
            >
              <Globe size={28} />
            </div>
            <h2 className="text-base font-bold text-white">{t("world.settingsHeaderTitle")}</h2>
            <p className="text-xs text-gray-400">{t("world.settingsHeaderBody")}</p>
          </SettingsCard>

          {/* Anzeige-Form */}
          <section>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-400 px-1 mb-2">
              {t("world.settingsDisplayMode")}
            </h3>
            <SettingsCard padding="md" className="space-y-2">
              <p className="text-xs text-gray-400">{t("world.settingsDisplayModeHint")}</p>
              <div className="flex flex-wrap gap-2">
                {DISPLAY_MODES.map((m) => {
                  const active = settings.displayMode === m;
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => updateDisplayMode(m)}
                      aria-pressed={active}
                      className={`min-h-[44px] px-3 rounded-xl text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                        active
                          ? "bg-blue-600 text-white"
                          : "bg-gray-800 text-gray-300 hover:bg-gray-700"
                      }`}
                    >
                      {t(`world.displayMode_${m}`)}
                    </button>
                  );
                })}
              </div>
            </SettingsCard>
          </section>

          {/* Start-Ziel beim Öffnen */}
          <section>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-400 px-1 mb-2">
              {t("world.settingsStartEntity")}
            </h3>
            <SettingsCard padding="none">
              <button
                type="button"
                onClick={() => updateStartEntity(undefined)}
                aria-pressed={settings.startEntityId === undefined}
                className={`w-full flex items-center justify-between gap-3 p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 min-h-[44px] border-b border-gray-700/50 ${
                  settings.startEntityId === undefined ? "bg-blue-600/20" : "hover:bg-gray-800"
                }`}
              >
                <span className="text-sm text-white">{t("world.settingsStartEntityOff")}</span>
                {settings.startEntityId === undefined && (
                  <ChevronRight size={16} className="text-blue-400" aria-hidden="true" />
                )}
              </button>
              {entities.map((e, idx) => {
                const active = settings.startEntityId === e.id;
                const last = idx === entities.length - 1;
                return (
                  <button
                    key={e.id}
                    type="button"
                    onClick={() => updateStartEntity(e.id)}
                    aria-pressed={active}
                    className={`w-full flex items-center justify-between gap-3 p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 min-h-[44px] ${
                      last ? "" : "border-b border-gray-700/50"
                    } ${active ? "bg-blue-600/20" : "hover:bg-gray-800"}`}
                  >
                    <span className="text-sm text-white truncate">
                      {entityLabel(e, t)}
                    </span>
                    {active && (
                      <ChevronRight size={16} className="text-blue-400" aria-hidden="true" />
                    )}
                  </button>
                );
              })}
            </SettingsCard>
            <p className="text-xs text-gray-500 mt-2 px-1">
              {t("world.settingsStartEntityHint")}
            </p>
          </section>

          {/* Vision-Verweis */}
          <section>
            <SettingsCard padding="md" className="flex items-start gap-3">
              <div className="shrink-0 w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-300 flex items-center justify-center" aria-hidden="true">
                <BookOpenText size={18} />
              </div>
              <div className="min-w-0">
                <h4 className="text-sm font-semibold text-white">{t("world.visionTitle")}</h4>
                <p className="text-xs text-gray-400 mt-1 leading-relaxed">
                  {t("world.visionBody")}
                </p>
              </div>
            </SettingsCard>
          </section>
        </div>
      </div>
    </div>
  );
}

function loadEntities(): WorldEntity[] {
  return [...listFilters(), ...listLists()];
}

function entityLabel(
  entity: WorldEntity,
  t: (key: string, opts?: Record<string, unknown>) => string,
): string {
  if (entity.kind === "list" && entity.builtin === "forLater") {
    return t("world.forLater.title");
  }
  if (entity.kind === "list" && entity.builtin === "myHouses") {
    return t("world.myHouses.title");
  }
  return entity.name || t(entity.kind === "filter" ? "world.filterDefaultName" : "world.listDefaultName");
}
