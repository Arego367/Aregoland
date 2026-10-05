/**
 * OffloadCleanupCard — „Auf Geräten bereinigen" (Aufgabe 577d, Card 10.20).
 *
 * Der Bereinigen-Loop der Wolke (Schicht 2): zeigt sichtbar (kein Lärm, NICHT pro
 * Datei) den abgeglichenen Stand — „N Dateien sicher in der Wolke, auf diesem
 * Gerät bereinigbar" — und gibt sie auf Knopfdruck frei. NIE automatisch; lokal
 * erst frei, wenn sicher in der Wolke. Mülltonne (7-Tage) + Versionen werden nicht
 * berührt; hart löschen bleibt Handarbeit (siehe cloud-offload-engine).
 */
import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Clock, PackageOpen, RefreshCw, Loader2 } from "lucide-react";
import { loadIdentity } from "@/app/auth/identity";
import { reconcileOffload, cleanupOffload, type OffloadStatus, type OffloadCleanupResult } from "@/app/lib/cloud-offload-engine";
import StatusCard from "../StatusCard";
import LiveRegion from "../LiveRegion";
import SettingsCard from "../SettingsCard";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import Button from "../Button";

type TFn = (key: string, opts?: Record<string, unknown>) => string;

function formatBytes(bytes: number): string {
  if (!bytes || bytes < 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = bytes;
  let i = 0;
  while (v >= 1000 && i < units.length - 1) { v /= 1000; i++; }
  return `${v < 10 && i > 0 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

interface Props {
  t: TFn;
  isOpen: boolean;
  onToggle: () => void;
}

export default function OffloadCleanupCard({ t, isOpen, onToggle }: Props): JSX.Element {
  const [status, setStatus] = useState<OffloadStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<OffloadCleanupResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadedOnce, setLoadedOnce] = useState(false);

  const refresh = useCallback(async () => {
    const owner = loadIdentity()?.deviceId;
    if (!owner) return;
    setLoading(true);
    setError(null);
    try {
      const { status } = await reconcileOffload(owner);
      setStatus(status);
    } catch {
      setError(t("settings.offloadCheckFailed"));
    } finally {
      setLoading(false);
      setLoadedOnce(true);
    }
  }, [t]);

  // Beim ersten Aufklappen einmal prüfen — nichts läuft still im Hintergrund.
  useEffect(() => {
    if (isOpen && !loadedOnce && !loading) void refresh();
  }, [isOpen, loadedOnce, loading, refresh]);

  const handleCleanup = useCallback(async () => {
    const owner = loadIdentity()?.deviceId;
    if (!owner) return;
    setCleaning(true);
    setError(null);
    setResult(null);
    setProgress({ done: 0, total: status?.eligibleCount ?? 0 });
    try {
      const res = await cleanupOffload(owner, (done, total) => setProgress({ done, total }));
      setResult(res);
      await refresh();
    } catch {
      setError(t("settings.offloadCleanupFailed"));
    } finally {
      setCleaning(false);
      setProgress(null);
    }
  }, [status, refresh, t]);

  const subtitle = status
    ? status.cleanableCount > 0
      ? t("settings.offloadCleanableShort", { count: status.cleanableCount, size: formatBytes(status.cleanableBytes) })
      : status.eligibleCount > 0
        ? t("settings.offloadInSync")
        : t("settings.offloadNoneShort")
    : t("settings.offloadCardDesc");

  const renderStatus = (): JSX.Element => {
    if (!status || (!loadedOnce && loading)) {
      return (
        <StatusCard
          tone="neutral"
          icon={<Loader2 size={20} className="animate-spin" aria-hidden="true" />}
          title={t("settings.offloadChecking")}
        />
      );
    }
    if (status.eligibleCount === 0) {
      return (
        <StatusCard
          tone="neutral"
          icon={<PackageOpen size={20} aria-hidden="true" />}
          title={t("settings.offloadNoneTitle")}
          description={t("settings.offloadNoneDesc")}
        />
      );
    }
    // 2949 (J F8): Was beim Anbieter nicht prüfbar ist, bleibt hier — das sagt die
    // Karte dazu, statt es als „wird zuerst hochgeladen" ewig offen zu zeigen.
    const unverifiableNote = status.unverifiableCount > 0
      ? ` ${t("settings.offloadUnverifiableDesc", { count: status.unverifiableCount })}`
      : "";
    if (status.cleanableCount === 0 && status.needsUploadCount === 0) {
      return (
        <StatusCard
          tone="accent"
          icon={<CheckCircle2 size={20} aria-hidden="true" />}
          title={t("settings.offloadInSync")}
          description={unverifiableNote ? unverifiableNote.trim() : t("settings.offloadInSyncDesc")}
        />
      );
    }
    return (
      <StatusCard
        tone={status.cleanableCount > 0 ? "accent" : "warning"}
        icon={status.cleanableCount > 0 ? <PackageOpen size={20} aria-hidden="true" /> : <Clock size={20} aria-hidden="true" />}
        title={t("settings.offloadCleanableTitle", { count: status.cleanableCount, size: formatBytes(status.cleanableBytes) })}
        description={
          status.needsUploadCount > 0
            ? t("settings.offloadNeedsUploadDesc", { count: status.needsUploadCount, size: formatBytes(status.needsUploadBytes) }) + unverifiableNote
            : t("settings.offloadCleanableDesc") + unverifiableNote
        }
      />
    );
  };

  return (
    <CollapsibleSection
      variant="card"
      title={t("settings.offloadCardTitle")}
      subtitle={subtitle}
      leading={<SectionTile icon={PackageOpen} tone="cyan" />}
      isOpen={isOpen}
      onToggle={onToggle}
    >
      <div className="p-3 space-y-3">
        {renderStatus()}

        {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Meldung beim Erscheinen stumm. */}
        <LiveRegion tone="assertive">
          {error && (
            <div className="rounded-md border border-danger/40 bg-danger-soft p-3 text-sm text-danger">
              {error}
            </div>
          )}
        </LiveRegion>

        {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Meldung beim Erscheinen stumm. */}
        <LiveRegion tone="polite">
          {result && (
            <div className="rounded-md border border-accent/30 bg-accent-soft p-3 text-sm text-fg">
              {t("settings.offloadCleanupDone", { count: result.cleanedCount, size: formatBytes(result.cleanedBytes) })}
              {result.uploadedCount > 0 && ` ${t("settings.offloadCleanupUploaded", { count: result.uploadedCount })}`}
              {result.skippedCount > 0 && ` ${t("settings.offloadCleanupSkipped", { count: result.skippedCount })}`}
              {result.unverifiedCount > 0 && ` ${t("settings.offloadCleanupUnverified", { count: result.unverifiedCount })}`}
            </div>
          )}
        </LiveRegion>

        <SettingsCard padding="sm" className="text-sm text-fg-muted">
          {t("settings.offloadSafetyNote")}
        </SettingsCard>

        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" size="sm" onClick={() => void refresh()} disabled={loading || cleaning}>
            <RefreshCw size={16} aria-hidden="true" className={loading ? "animate-spin" : undefined} />
            {t("settings.offloadRecheck")}
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => void handleCleanup()}
            disabled={cleaning || loading || !status || (status.cleanableCount === 0 && status.needsUploadCount === 0)}
          >
            {cleaning ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <PackageOpen size={16} aria-hidden="true" />}
            {cleaning && progress
              ? t("settings.offloadCleaningProgress", { done: progress.done, total: progress.total })
              : t("settings.offloadCleanAction")}
          </Button>
        </div>
      </div>
    </CollapsibleSection>
  );
}
