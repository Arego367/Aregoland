import { useEffect, useState } from "react";
import { useTranslation } from "@/i18n/react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import ChoicePills from "../ChoicePills";
import SelectField from "../SelectField";
import { Group, Row } from "./SettingsGroup";
import GuardianLockNotice from "../GuardianLockNotice";
import { useGuardianLock } from "@/app/hooks/use-guardian-lock";
import { loadChildWorldMode, type ChildWorldMode } from "@/app/lib/child-lock";
import {
  listFilters,
  listLists,
  loadWorldSettings,
  saveSettings,
} from "@/app/lib/world-storage";
import { broadcastSettings } from "@/app/lib/world-sync";
import { cardsReady, whenCards, CARDS_CORE_READY_EVENT } from "@/app/lib/core/app-core";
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

// Struktur A (0 App Module.md 0.1.5), 4951f (sheet Welt-Entdecken-Einstellungen-
// Fassung2-4951): the group ALLGEMEIN (Anzeigeform, Start beim Öffnen) and, only
// with the guardian lock, the group „Welt" above it — no accordion, no section
// tiles, no explanation sentences.
// Sentinel für „kein Start-Ziel" in der Auswahl (Wert muss string sein).
const START_OFF = "__off__";

/**
 * 3642t: the world's settings live in card 7, in the core's cards module
 * (card 0.134.5), which loads after the first paint. Until it stands the tab
 * shows the world's loading line under its header — never a world without
 * its settings.
 */
export default function WorldSettingsTab(props: WorldSettingsTabProps) {
  const { t } = useTranslation();
  const [ready, setReady] = useState(cardsReady);
  useEffect(() => {
    if (ready) return;
    const done = () => setReady(true);
    window.addEventListener(CARDS_CORE_READY_EVENT, done);
    void whenCards().then(done);
    return () => window.removeEventListener(CARDS_CORE_READY_EVENT, done);
  }, [ready]);
  if (ready) return <WorldSettingsBody {...props} />;
  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t("world.title")}
        onBack={props.onBack}
        onOpenProfile={props.onOpenProfile}
        onOpenQRCode={props.onOpenQRCode}
        onOpenSettings={props.onOpenSettings}
        onOpenHelp={props.onOpenHelp}
      />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <p className="text-sm text-fg-muted text-center py-8">{t("world.loading")}</p>
      </div>
    </div>
  );
}

function WorldSettingsBody({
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
  // 989: Verwalter-Welt-Hebel (694) — nur beim Kind und nur wenn gesetzt.
  const worldLock = useGuardianLock("world");
  const [worldMode, setWorldMode] = useState<ChildWorldMode>(() => loadChildWorldMode());
  useEffect(() => {
    const sync = () => setWorldMode(loadChildWorldMode());
    window.addEventListener("aregoland-world-mode-changed", sync);
    window.addEventListener("aregoland-fsk-updated", sync);
    return () => {
      window.removeEventListener("aregoland-world-mode-changed", sync);
      window.removeEventListener("aregoland-fsk-updated", sync);
    };
  }, []);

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
    // Nur was hier abgelegt ist, geht an die anderen Geräte (1409g).
    const saved = saveSettings({ displayMode: mode });
    if (saved) broadcastSettings(saved);
  };

  const updateStartEntity = (id: string | undefined) => {
    // Nur was hier abgelegt ist, geht an die anderen Geräte (1409g).
    const saved = saveSettings({ startEntityId: id });
    if (saved) broadcastSettings(saved);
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
      />

      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-lg mx-auto space-y-4">
          {/* 989: Hat der Verwalter die Welt fürs Kind begrenzt (694: „on" /
              „limited" / „off"), soll das Kind das SEHEN — die Gruppe erscheint
              nur, wenn er gesetzt ist; die Auswahl steht sichtbar da, ist aber
              gesperrt. Kein Ansage-Rahmen nötig (1745u): sie steht schon beim
              Öffnen da, nicht mitten in der Sitzung eingeblendet. */}
          {worldLock.locked && (
            <Group id="world-settings-guardian" title={t("settings.guardianLock.worldTitle")}>
              {/* One row without a label of its own: the head already says „Welt". */}
              <div className="p-3 space-y-2">
                <ChoicePills<ChildWorldMode>
                  ariaLabel={t("settings.guardianLock.worldTitle")}
                  value={worldMode}
                  onChange={() => {}}
                  disabled
                  options={[
                    { value: "on", label: t("settings.guardianLock.worldOn") },
                    { value: "limited", label: t("settings.guardianLock.worldLimited") },
                    { value: "off", label: t("settings.guardianLock.worldOff") },
                  ]}
                />
                <GuardianLockNotice kategorie="world" />
              </div>
            </Group>
          )}

          <Group title={t("settings.appPage.groupGeneral")}>
            <Row label={t("world.settingsDisplayMode")}>
              <ChoicePills<WorldDisplayMode>
                ariaLabel={t("world.settingsDisplayMode")}
                value={settings.displayMode}
                onChange={updateDisplayMode}
                options={DISPLAY_MODES.map((m) => ({ value: m, label: t(`world.displayMode_${m}`) }))}
              />
            </Row>
            <Row label={t("world.settingsStartEntity")} labelId="world-start-entity-label">
              <SelectField<string>
                id="world-start-entity-field"
                ariaLabelledBy="world-start-entity-label"
                value={settings.startEntityId ?? START_OFF}
                onChange={(v) => updateStartEntity(v === START_OFF ? undefined : v)}
                options={[
                  { value: START_OFF, label: t("world.settingsStartEntityOff") },
                  ...entities.map((e) => ({ value: e.id, label: entityLabel(e, t) })),
                ]}
              />
            </Row>
          </Group>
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
