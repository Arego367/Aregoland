import { useState, useEffect, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { HardDrive, TriangleAlert } from "lucide-react";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import NumberField from "../NumberField";
import StatusCard from "../StatusCard";
import NoticeBox from "../NoticeBox";
import {
  loadStorageLimit,
  saveStorageLimit,
  subscribeStorageLimit,
  computeStoragePressure,
  formatBytes,
  type StorageLimit,
} from "@/app/lib/storage-limit";
import { refreshStorageEstimate } from "@/app/lib/storage-persist";

/**
 * Speicher-Limit-Karte (Aufgabe 851, Stufe 1) — Struktur A, eingebettet in die
 * App-Einstellungen (teilt deren Akkordeon-Zustand, wie Startseite/App-Sperre).
 * Der Nutzer wählt eine Obergrenze für den lokalen Platz dieses Geräts; die
 * Belegung kommt aus derselben Schätzung wie die Technischen Infos. Nähert sich
 * die Belegung dem Limit, warnt die Karte — und die App legt neue große Medien
 * nicht mehr doppelt lokal ab (Politik in `storage-limit.ts`/`cloud-file-cache.ts`).
 */
const BYTES_PER_GB = 1024 * 1024 * 1024;

export function StorageLimitSettingsSections({
  openSection,
  onToggle,
}: {
  openSection: string | null;
  onToggle: (key: string) => void;
}) {
  const { t } = useTranslation();
  const isOpen = openSection === "storageLimit";

  const [limit, setLimit] = useState<StorageLimit>(() => loadStorageLimit());
  const [pressure, setPressure] = useState(() => computeStoragePressure());

  const recompute = useCallback(() => {
    setLimit(loadStorageLimit());
    setPressure(computeStoragePressure());
  }, []);

  // Auf Limit-Änderungen (auch aus einem anderen Screen) hören.
  useEffect(() => subscribeStorageLimit(recompute), [recompute]);

  // Beim Öffnen die Belegung frisch ziehen, dann neu rechnen.
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    void refreshStorageEstimate().then(() => {
      if (!cancelled) setPressure(computeStoragePressure());
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  const handleLimitChange = useCallback((gb: number | null) => {
    // Leeres Feld ODER 0/negativ = Unbegrenzt (Aras: „leer = unbegrenzt").
    const next: StorageLimit = gb === null || gb <= 0 ? null : Math.round(gb * BYTES_PER_GB);
    saveStorageLimit(next);
    setLimit(next);
    setPressure(computeStoragePressure());
  }, []);

  // Feld-Wert in GB (leer/Unbegrenzt = null); auf 2 Stellen gerundet für die
  // Lesbarkeit — ganze/halbe GB gehen sauber hin und zurück.
  const limitGb = limit === null ? null : Math.round((limit / BYTES_PER_GB) * 100) / 100;

  const usageText =
    pressure.usageBytes === null
      ? t("settings.storageLimit.usageUnknown")
      : limit === null
        ? t("settings.storageLimit.usageUnlimited", { used: formatBytes(pressure.usageBytes) })
        : t("settings.storageLimit.usageOfLimit", {
            used: formatBytes(pressure.usageBytes),
            limit: formatBytes(limit),
          });

  const tone = pressure.over ? "danger" : pressure.near ? "warning" : "neutral";

  return (
    <CollapsibleSection
      variant="card"
      title={t("settings.storageLimit.title")}
      leading={<SectionTile icon={HardDrive} tone="cyan" />}
      isOpen={isOpen}
      onToggle={() => onToggle("storageLimit")}
    >
      <div className="p-3 space-y-3">
        <p className="text-xs text-fg-muted">{t("settings.storageLimit.intro")}</p>

        <StatusCard
          tone={tone}
          icon={<HardDrive size={18} aria-hidden="true" />}
          title={usageText}
          description={
            pressure.quotaBytes !== null
              ? t("settings.storageLimit.quotaNote", { quota: formatBytes(pressure.quotaBytes) })
              : undefined
          }
        />

        <NumberField
          value={limitGb}
          onChange={handleLimitChange}
          ariaLabel={t("settings.storageLimit.fieldAria")}
          unit={t("settings.storageLimit.unit")}
          placeholder={t("settings.storageLimit.unlimited")}
          min={0}
          step={0.5}
        />
        <p className="text-[11px] text-fg-muted">{t("settings.storageLimit.fieldHint")}</p>

        {(pressure.near || pressure.over) && (
          <NoticeBox tone="warning" icon={<TriangleAlert size={14} aria-hidden="true" />}>
            {t("settings.storageLimit.warnBox")}
          </NoticeBox>
        )}

        <p className="text-[11px] text-fg-muted leading-relaxed">{t("settings.storageLimit.note")}</p>
      </div>
    </CollapsibleSection>
  );
}
