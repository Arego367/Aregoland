import { useState, useEffect, useCallback } from "react";
import { useTranslation } from "@/i18n/react";
import { Download } from "lucide-react";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import NumberField from "../NumberField";
import RadioCardGroup from "../RadioCardGroup";
import {
  loadAutoFetchLimit,
  saveAutoFetchLimit,
  subscribeAutoFetchLimit,
  AUTO_FETCH_DEFAULT_BYTES,
  AUTO_FETCH_UNLIMITED,
  AUTO_FETCH_NONE,
  type AutoFetchLimit,
} from "@/app/lib/auto-fetch-limit";
import { formatBytes } from "@/app/lib/storage-limit";
import { loadVideoOnCellular, saveVideoOnCellular } from "@/app/lib/moment-media-receive";
import SettingRow from "../SettingRow";

/**
 * 870i — „Große Dateien laden": ab wann fragt dieses Gerät nach, bevor es eine
 * Datei von selbst holt? Struktur-A-Karte in den App-Einstellungen, direkt
 * neben dem Speicher-Limit (2.4.26) — beide beantworten dieselbe Frage: wie
 * viel zieht sich DIESES Gerät.
 *
 * Aras (870h): „Das sollte der Nutzer selber entscheiden ab wann er gefragt
 * werden will. Vielleicht auch niemals, so wie bei mir."
 */
const BYTES_PER_MB = 1024 * 1024;

type Mode = "never" | "limit" | "always";

function modeOf(limit: AutoFetchLimit): Mode {
  if (limit === AUTO_FETCH_UNLIMITED) return "never";
  if (limit <= 0) return "always";
  return "limit";
}

export function AutoFetchLimitSettingsSections({
  openSection,
  onToggle,
}: {
  openSection: string | null;
  onToggle: (key: string) => void;
}) {
  const { t } = useTranslation();
  const isOpen = openSection === "autoFetchLimit";

  const [limit, setLimit] = useState<AutoFetchLimit>(() => loadAutoFetchLimit());
  // Die zuletzt eingetippte Schwelle überlebt einen Ausflug zu „nie"/„immer" —
  // sonst müsste der Nutzer sie neu eingeben, nur weil er kurz umgeschaltet hat.
  const [lastBytes, setLastBytes] = useState<number>(() => {
    const start = loadAutoFetchLimit();
    return Number.isFinite(start) && start > 0 ? start : AUTO_FETCH_DEFAULT_BYTES;
  });

  const reload = useCallback(() => setLimit(loadAutoFetchLimit()), []);
  useEffect(() => subscribeAutoFetchLimit(reload), [reload]);

  const mode = modeOf(limit);
  const [videoOnCellular, setVideoOnCellular] = useState<boolean>(() => loadVideoOnCellular());

  const apply = useCallback((next: AutoFetchLimit) => {
    saveAutoFetchLimit(next);
    // 2941f: zeigen, was jetzt GILT, nicht was gewollt war — kam der Wert
    // nirgends an, steht hier der alte, statt eines gespeichert aussehenden.
    setLimit(loadAutoFetchLimit());
  }, []);

  const handleMode = useCallback((next: Mode) => {
    if (next === "never") apply(AUTO_FETCH_UNLIMITED);
    else if (next === "always") apply(AUTO_FETCH_NONE);
    else apply(lastBytes);
  }, [apply, lastBytes]);

  const handleBytes = useCallback((mb: number | null) => {
    // Leeres Feld oder 0 wäre „immer fragen" — das ist eine eigene Wahl oben,
    // hier bleibt der Wert dann einfach beim zuletzt gültigen.
    if (mb === null || mb <= 0) return;
    const bytes = Math.round(mb * BYTES_PER_MB);
    setLastBytes(bytes);
    apply(bytes);
  }, [apply]);

  const limitMb = Number.isFinite(limit) && limit > 0
    ? Math.round((limit / BYTES_PER_MB) * 10) / 10
    : Math.round((lastBytes / BYTES_PER_MB) * 10) / 10;

  return (
    <CollapsibleSection
      variant="card"
      title={t("settings.autoFetch.title")}
      leading={<SectionTile icon={Download} tone="indigo" />}
      isOpen={isOpen}
      onToggle={() => onToggle("autoFetchLimit")}
    >
      <div className="p-3 space-y-3">
        <p className="text-xs text-fg-muted">{t("settings.autoFetch.intro")}</p>

        <RadioCardGroup<Mode>
          ariaLabel={t("settings.autoFetch.title")}
          value={mode}
          onChange={handleMode}
          options={[
            {
              value: "never",
              label: t("settings.autoFetch.modeNever"),
              description: t("settings.autoFetch.modeNeverDesc"),
            },
            {
              value: "limit",
              label: t("settings.autoFetch.modeLimit"),
              description: t("settings.autoFetch.modeLimitDesc", {
                size: formatBytes(AUTO_FETCH_DEFAULT_BYTES),
              }),
            },
            {
              value: "always",
              label: t("settings.autoFetch.modeAlways"),
              description: t("settings.autoFetch.modeAlwaysDesc"),
            },
          ]}
        />

        {mode === "limit" && (
          <>
            <NumberField
              value={limitMb}
              onChange={handleBytes}
              ariaLabel={t("settings.autoFetch.fieldAria")}
              unit={t("settings.autoFetch.unit")}
              min={1}
              decimal
            />
            <p className="text-[11px] text-fg-muted">{t("settings.autoFetch.fieldHint")}</p>
          </>
        )}

        {/* 3613: the mobile-data rule of moment videos — it only decides below a size;
            „Nie fragen" loads everything and „Immer fragen" nothing by itself. */}
        {mode === "limit" && (
          <SettingRow
            title={t("settings.autoFetch.videoCellular")}
            hint={t("settings.autoFetch.videoCellularHint")}
            checked={videoOnCellular}
            onChange={(next) => { saveVideoOnCellular(next); setVideoOnCellular(loadVideoOnCellular()); }}
          />
        )}

        <p className="text-[11px] text-fg-muted leading-relaxed">{t("settings.autoFetch.note")}</p>
      </div>
    </CollapsibleSection>
  );
}
