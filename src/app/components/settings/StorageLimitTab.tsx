import { useState, useEffect, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { HardDrive, TriangleAlert } from "lucide-react";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import RadioCardGroup from "../RadioCardGroup";
import StatusCard from "../StatusCard";
import NoticeBox from "../NoticeBox";
import {
  loadStorageLimit,
  saveStorageLimit,
  subscribeStorageLimit,
  computeStoragePressure,
  visiblePresets,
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
const UNLIMITED_VALUE = "unlimited";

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

  const handleChange = useCallback((value: string) => {
    const next: StorageLimit = value === UNLIMITED_VALUE ? null : Number(value);
    saveStorageLimit(next);
    setLimit(next);
    setPressure(computeStoragePressure());
  }, []);

  const options = [
    ...visiblePresets(pressure.quotaBytes, limit).map((b) => ({ value: String(b), label: formatBytes(b) })),
    { value: UNLIMITED_VALUE, label: t("settings.storageLimit.unlimited") },
  ];
  const currentValue = limit === null ? UNLIMITED_VALUE : String(limit);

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

        <RadioCardGroup
          ariaLabel={t("settings.storageLimit.title")}
          value={currentValue}
          onChange={handleChange}
          options={options}
        />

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
