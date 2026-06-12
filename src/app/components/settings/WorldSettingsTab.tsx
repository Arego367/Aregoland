import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Globe, ChevronRight, BookOpenText } from "lucide-react";
import AppHeader from "../AppHeader";
import SettingsCard from "../SettingsCard";
import ChoicePills from "../ChoicePills";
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
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

const DISPLAY_MODES: WorldDisplayMode[] = ["cards", "rows", "grid", "list"];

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
    <div className="flex flex-col h-screen w-full bg-background text-fg font-sans">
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
            <h2 className="text-base font-bold text-fg">{t("world.settingsHeaderTitle")}</h2>
            <p className="text-xs text-fg-muted">{t("world.settingsHeaderBody")}</p>
          </SettingsCard>

          {/* Anzeige-Form */}
          <section>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-fg-muted px-1 mb-2">
              {t("world.settingsDisplayMode")}
            </h3>
            <SettingsCard padding="md" className="space-y-2">
              <p className="text-xs text-fg-muted">{t("world.settingsDisplayModeHint")}</p>
              {/* 434c: Segmentierte Auswahl über die kanonischen Auswahl-Pillen —
                  ausgewählt trägt die EINE Akzent-Rolle. */}
              <ChoicePills<WorldDisplayMode>
                ariaLabel={t("world.settingsDisplayMode")}
                value={settings.displayMode}
                onChange={updateDisplayMode}
                options={DISPLAY_MODES.map((m) => ({ value: m, label: t(`world.displayMode_${m}`) }))}
              />
            </SettingsCard>
          </section>

          {/* Start-Ziel beim Öffnen */}
          <section>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-fg-muted px-1 mb-2">
              {t("world.settingsStartEntity")}
            </h3>
            <SettingsCard padding="none">
              <button
                type="button"
                onClick={() => updateStartEntity(undefined)}
                aria-pressed={settings.startEntityId === undefined}
                className={`w-full flex items-center justify-between gap-3 p-4 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent min-h-[44px] border-b border-line ${
                  settings.startEntityId === undefined ? "bg-accent/10" : "hover:bg-surface-2"
                }`}
              >
                <span className="text-sm text-fg">{t("world.settingsStartEntityOff")}</span>
                {settings.startEntityId === undefined && (
                  <ChevronRight size={16} className="text-accent rtl-mirror" aria-hidden="true" />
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
                    className={`w-full flex items-center justify-between gap-3 p-4 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent min-h-[44px] ${
                      last ? "" : "border-b border-line"
                    } ${active ? "bg-accent/10" : "hover:bg-surface-2"}`}
                  >
                    <span className="text-sm text-fg truncate">
                      {entityLabel(e, t)}
                    </span>
                    {active && (
                      <ChevronRight size={16} className="text-accent rtl-mirror" aria-hidden="true" />
                    )}
                  </button>
                );
              })}
            </SettingsCard>
            <p className="text-xs text-fg-muted mt-2 px-1">
              {t("world.settingsStartEntityHint")}
            </p>
          </section>

          {/* Vision-Verweis */}
          <section>
            <SettingsCard padding="md" className="flex items-start gap-3">
              <div className="shrink-0 w-9 h-9 rounded-xl bg-icon-green-soft text-icon-green flex items-center justify-center" aria-hidden="true">
                <BookOpenText size={18} />
              </div>
              <div className="min-w-0">
                <h4 className="text-sm font-semibold text-fg">{t("world.visionTitle")}</h4>
                <p className="text-xs text-fg-muted mt-1 leading-relaxed">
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
