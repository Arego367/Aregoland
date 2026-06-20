import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { PanelTop, RotateCcw } from "lucide-react";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import SettingsCard from "../SettingsCard";
import SettingRow from "../SettingRow";
import ActionRow from "../ActionRow";
import {
  HEADER_ACTION_CATALOG,
  HEADER_ACTIONS_CHANGED_EVENT,
  loadHeaderActionPinsFor,
  resetHeaderActionPinsFor,
  setHeaderActionPin,
  type HeaderModuleId,
} from "@/app/lib/header-actions";

// Aufgabe 512: „Schnellzugriff im Kopf" (465b) sitzt nicht mehr in einer
// separaten Sammel-Seite, sondern als aufklappbare Karte je Modul in der
// EIGENEN Einstellungs-Seite des Moduls (Alltag/Haus/Welt/Wolke). Diese Karte
// rendert genau die anheftbaren Aktionen DIESES Moduls (Struktur A:
// CollapsibleSection variant="card" + SectionTile, Optionen aus SettingRow,
// Zurücksetzen über ActionRow). Open-State steuert der jeweilige Tab über das
// gemeinsame Akkordeon (`isOpen`/`onToggle`).

interface HeaderActionsCardProps {
  module: HeaderModuleId;
  isOpen: boolean;
  onToggle: () => void;
}

export default function HeaderActionsCard({ module, isOpen, onToggle }: HeaderActionsCardProps) {
  const { t } = useTranslation();
  const entry = HEADER_ACTION_CATALOG.find((e) => e.module === module);
  const [pinned, setPinned] = useState<Set<string>>(() => loadHeaderActionPinsFor(module));

  useEffect(() => {
    const reload = () => setPinned(loadHeaderActionPinsFor(module));
    window.addEventListener(HEADER_ACTIONS_CHANGED_EVENT, reload);
    window.addEventListener("storage", reload);
    return () => {
      window.removeEventListener(HEADER_ACTIONS_CHANGED_EVENT, reload);
      window.removeEventListener("storage", reload);
    };
  }, [module]);

  if (!entry || entry.actions.length === 0) return null;

  const togglePin = (actionId: string) => {
    const wasPinned = pinned.has(actionId);
    setHeaderActionPin(module, actionId, !wasPinned);
    setPinned((prev) => {
      const next = new Set(prev);
      if (wasPinned) next.delete(actionId);
      else next.add(actionId);
      return next;
    });
  };

  const handleReset = () => {
    resetHeaderActionPinsFor(module);
    setPinned(new Set());
  };

  return (
    <CollapsibleSection
      variant="card"
      title={t("headerActions.tabTitle")}
      leading={<SectionTile icon={PanelTop} tone="indigo" />}
      isOpen={isOpen}
      onToggle={onToggle}
    >
      <div className="p-3 space-y-3">
        <p className="text-xs text-fg-muted leading-relaxed">{t("headerActions.cardDesc")}</p>
        <SettingsCard className="space-y-3">
          {entry.actions.map((action) => (
            <SettingRow
              key={action.id}
              title={t(action.labelKey)}
              checked={pinned.has(action.id)}
              onChange={() => togglePin(action.id)}
            />
          ))}
        </SettingsCard>
        {pinned.size > 0 && (
          <SettingsCard padding="none">
            <ActionRow
              icon={<RotateCcw size={18} aria-hidden="true" />}
              title={t("headerActions.reset")}
              actionLabel={t("headerActions.resetAction")}
              onAction={handleReset}
            />
          </SettingsCard>
        )}
      </div>
    </CollapsibleSection>
  );
}
