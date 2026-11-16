import { useState, useEffect, useCallback } from "react";
import { useTranslation } from "@/i18n/react";
import NumberField from "../NumberField";
import ChoicePills from "../ChoicePills";
import { Row, SwitchRow } from "./SettingsGroup";
import {
  loadAutoFetchLimit,
  saveAutoFetchLimit,
  subscribeAutoFetchLimit,
  AUTO_FETCH_DEFAULT_BYTES,
  AUTO_FETCH_UNLIMITED,
  AUTO_FETCH_NONE,
  type AutoFetchLimit,
} from "@/app/lib/auto-fetch-limit";
import { loadVideoOnCellular, saveVideoOnCellular } from "@/app/lib/moment-media-receive";

/**
 * 870i — „Vor großen Dateien fragen": ab wann fragt dieses Gerät nach, bevor es
 * eine Datei von selbst holt? 4937l: rows of the SPEICHER group in
 * Einstellungen › Wolke (`StorageSettingsGroup`), as pills Nie · Ab Größe ·
 * Immer — no explanation sentences.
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

export function AutoFetchRows() {
  const { t } = useTranslation();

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
    // 2941f: zeigen, was jetzt GILT, nicht was gewollt war.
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
    <>
      <Row label={t("settings.autoFetch.askTitle")}>
        <ChoicePills<Mode>
          ariaLabel={t("settings.autoFetch.askTitle")}
          value={mode}
          onChange={handleMode}
          options={[
            { value: "never", label: t("settings.autoFetch.askNever") },
            { value: "limit", label: t("settings.autoFetch.askFromSize") },
            { value: "always", label: t("settings.autoFetch.askAlways") },
          ]}
        />
        {mode === "limit" && (
          <NumberField
            value={limitMb}
            onChange={handleBytes}
            ariaLabel={t("settings.autoFetch.fieldAria")}
            unit={t("settings.autoFetch.unit")}
            min={1}
            decimal
          />
        )}
      </Row>

      {/* 3613: the mobile-data rule of moment videos — it only decides below a size;
          „Nie" loads everything and „Immer" nothing by itself, so the switch
          stands only with „Ab Größe". */}
      {mode === "limit" && (
        <SwitchRow
          label={t("settings.autoFetch.videoCellular")}
          checked={videoOnCellular}
          onChange={(next) => { saveVideoOnCellular(next); setVideoOnCellular(loadVideoOnCellular()); }}
        />
      )}
    </>
  );
}
