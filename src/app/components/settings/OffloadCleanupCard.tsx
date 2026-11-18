/**
 * OffloadCleanupCard — „Auf Geräten bereinigen" (Aufgabe 577d, Card 10.20).
 *
 * Der Bereinigen-Loop der Wolke (Schicht 2): zeigt sichtbar (kein Lärm, NICHT pro
 * Datei) den abgeglichenen Stand — „N Dateien sicher in der Wolke, auf diesem
 * Gerät bereinigbar" — und gibt sie auf Knopfdruck frei. NIE automatisch; lokal
 * erst frei, wenn sicher in der Wolke. Mülltonne (7-Tage) + Versionen werden nicht
 * berührt; hart löschen bleibt Handarbeit (siehe cloud-offload-engine).
 *
 * 4952g (sheet Wolke-Einstellungen-Fassung2-4952): an open settings group —
 * row 1 the state (icon + title; 4952j: the „upload first" and „not
 * checkable" lines are states and stay, explanation sentences went), row 2 „Neu
 * prüfen" + „Bereinigen" with the messages after cleaning. Checked once when
 * the page opens; nothing runs silently in the background after that.
 */
import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Clock, PackageOpen, RefreshCw, Loader2 } from "lucide-react";
import { loadIdentity } from "@/app/auth/identity";
import { reconcileOffload, cleanupOffload, type OffloadStatus, type OffloadCleanupResult } from "@/app/lib/cloud-offload-engine";
import LiveRegion from "../LiveRegion";
import Button from "../Button";
import { Group } from "./SettingsGroup";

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
}

export default function OffloadCleanupCard({ t }: Props): JSX.Element {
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

  // 4952g: einmal prüfen, wenn die Seite aufgeht — danach läuft nichts still
  // im Hintergrund; „Neu prüfen" fragt erneut.
  useEffect(() => {
    void refresh();
  }, [refresh]);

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

  // Der Stand als EINE Zeile: Bild + Titel, keine Erklärsätze (4952g). 4952j:
  // „erst hochladen" und „nicht prüfbar" SIND Stände — sie stehen als Zeile da.
  const state = ((): { icon: JSX.Element; tone: string; title: string; lines: string[] } => {
    if (!status || (!loadedOnce && loading)) {
      return { icon: <Loader2 size={20} className="animate-spin" aria-hidden="true" />, tone: "text-fg-muted", title: t("settings.offloadChecking"), lines: [] };
    }
    if (status.eligibleCount === 0) {
      return { icon: <PackageOpen size={20} aria-hidden="true" />, tone: "text-fg-muted", title: t("settings.offloadNoneTitle"), lines: [] };
    }
    // 2949 (J F8): Was beim Anbieter nicht prüfbar ist, bleibt hier — das sagt die
    // Zeile dazu, statt es als „wird zuerst hochgeladen" ewig offen zu zeigen.
    const unverifiable = status.unverifiableCount > 0
      ? [t("settings.offloadUnverifiableDesc", { count: status.unverifiableCount })]
      : [];
    const needsUpload = t("settings.offloadNeedsUploadDesc", { count: status.needsUploadCount, size: formatBytes(status.needsUploadBytes) });
    if (status.cleanableCount === 0 && status.needsUploadCount === 0) {
      return { icon: <CheckCircle2 size={20} aria-hidden="true" />, tone: "text-accent", title: t("settings.offloadInSync"), lines: unverifiable };
    }
    if (status.cleanableCount === 0) {
      return { icon: <Clock size={20} aria-hidden="true" />, tone: "text-warning", title: needsUpload, lines: unverifiable };
    }
    return {
      icon: <PackageOpen size={20} aria-hidden="true" />,
      tone: "text-accent",
      title: t("settings.offloadCleanableTitle", { count: status.cleanableCount, size: formatBytes(status.cleanableBytes) }),
      lines: [...(status.needsUploadCount > 0 ? [needsUpload] : []), ...unverifiable],
    };
  })();

  return (
    <Group title={t("settings.offloadCardTitle")}>
      <div className="p-3 flex items-start gap-3" data-testid="offload-state">
        <span className={`shrink-0 ${state.tone}`}>{state.icon}</span>
        <div className="min-w-0 space-y-1">
          <p className="text-sm font-medium text-fg">{state.title}</p>
          {state.lines.map((line) => (
            <p key={line} className="text-xs text-fg-muted leading-snug">{line}</p>
          ))}
        </div>
      </div>

      <div className="p-3 space-y-3">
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
      </div>
    </Group>
  );
}
