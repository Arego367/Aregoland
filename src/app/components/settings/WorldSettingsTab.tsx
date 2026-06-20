import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Globe, LayoutGrid, BookOpenText } from "lucide-react";
import AppHeader from "../AppHeader";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import ChoicePills from "../ChoicePills";
import RadioCardGroup from "../RadioCardGroup";
import NoticeBox from "../NoticeBox";
import StatusCard from "../StatusCard";
import HeaderActionsCard from "./HeaderActionsCard";
import {
  listFilters,
  listLists,
  loadWorldSettings,
  saveSettings,
} from "@/app/lib/world-storage";
import { broadcastSettings } from "@/app/lib/world-sync";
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

// Struktur A (0 App Modul.md 0.1.5): nur eine Sektion gleichzeitig offen.
type SectionKey = "displayMode" | "startEntity" | "headerActions";
// Sentinel für „kein Start-Ziel" in der echten radiogroup (Wert muss string sein).
const START_OFF = "__off__";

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
  const [openSection, setOpenSection] = useState<SectionKey | null>(null);
  const toggleSection = (key: SectionKey) => setOpenSection((cur) => (cur === key ? null : key));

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
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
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
          {/* Modul-Identität als kanonische Status-Karte (Struktur A: kein
              Eigenbau-Header mehr). */}
          <StatusCard
            tone="neutral"
            icon={<Globe size={22} aria-hidden="true" />}
            title={t("world.settingsHeaderTitle")}
            description={t("world.settingsHeaderBody")}
          />

          {/* Anzeige-Form — aufklappbare Karte (Struktur A), ChoicePills innen. */}
          <CollapsibleSection
            variant="card"
            title={t("world.settingsDisplayMode")}
            leading={<SectionTile icon={LayoutGrid} tone="teal" />}
            isOpen={openSection === "displayMode"}
            onToggle={() => toggleSection("displayMode")}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted">{t("world.settingsDisplayModeHint")}</p>
              <ChoicePills<WorldDisplayMode>
                ariaLabel={t("world.settingsDisplayMode")}
                value={settings.displayMode}
                onChange={updateDisplayMode}
                options={DISPLAY_MODES.map((m) => ({ value: m, label: t(`world.displayMode_${m}`) }))}
              />
            </div>
          </CollapsibleSection>

          {/* Start-Ziel beim Öffnen — aufklappbare Karte (Struktur A),
              Auswahl-Karten (RadioCardGroup) statt Eigenbau-Zeilen. */}
          <CollapsibleSection
            variant="card"
            title={t("world.settingsStartEntity")}
            leading={<SectionTile icon={Globe} tone="green" />}
            isOpen={openSection === "startEntity"}
            onToggle={() => toggleSection("startEntity")}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted">{t("world.settingsStartEntityHint")}</p>
              <RadioCardGroup<string>
                ariaLabel={t("world.settingsStartEntity")}
                value={settings.startEntityId ?? START_OFF}
                onChange={(v) => updateStartEntity(v === START_OFF ? undefined : v)}
                options={[
                  { value: START_OFF, label: t("world.settingsStartEntityOff") },
                  ...entities.map((e) => ({ value: e.id, label: entityLabel(e, t) })),
                ]}
              />
            </div>
          </CollapsibleSection>

          {/* 512: Schnellzugriff im Kopf — anheftbare Welt-Aktionen (465b),
              aus der früheren Sammel-Seite hierher in die Modul-Einstellung. */}
          <HeaderActionsCard
            module="world"
            isOpen={openSection === "headerActions"}
            onToggle={() => toggleSection("headerActions")}
          />

          {/* Vision-Verweis als kanonische Hinweis-Box (info). */}
          <NoticeBox tone="info" icon={<BookOpenText size={16} aria-hidden="true" />}>
            <div className="font-semibold text-fg">{t("world.visionTitle")}</div>
            <p className="mt-1 leading-relaxed">{t("world.visionBody")}</p>
          </NoticeBox>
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
