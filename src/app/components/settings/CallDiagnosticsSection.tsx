import { useState, useCallback, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Activity, Copy, Share2, Trash2, Info, Check, RefreshCw } from "lucide-react";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import SettingRow from "../SettingRow";
import Button from "../Button";
import NoticeBox from "../NoticeBox";
import {
  getCallDiagnosticsText,
  clearCallDiagnostics,
  callDiagnosticsCount,
  isCallDiagnosticsEnabled,
  setCallDiagnosticsEnabled,
} from "@/app/lib/call-diagnostics";

/**
 * 558k — Anruf-Diagnose-Karte (Struktur A). Zeigt den geräte-lokalen Mitschnitt
 * des letzten Anruf-Ablaufs und lässt ihn teilen/kopieren, damit wir sehen, an
 * welcher Stelle ein Anruf am echten Gerät hängt. Bleibt REIN LOKAL — der Text
 * wird nur auf Knopfdruck vom Nutzer selbst geteilt (eiserne Regel). 569a: jeder
 * Nutzer schaltet selbst, auch Kind-Konten (kein Verwalter-Zwang).
 */
export default function CallDiagnosticsSection({
  isOpen,
  onToggle,
  syncSignal,
  onEnabledChange,
}: {
  isOpen: boolean;
  onToggle: () => void;
  /** 637 — bumpt der Master-Schalter, liest die Karte ihren Schalter-Stand neu. */
  syncSignal?: number;
  /** 637 — meldet dem Master-Schalter, dass dieser Einzel-Schalter sich geändert hat. */
  onEnabledChange?: () => void;
}) {
  const { t } = useTranslation();
  // 565d: „Teilen" nur zeigen, wenn die Plattform echtes natives Teilen kann
  // (Handy/native Hülle). Auf Browser/PWA fehlt navigator.share → der Knopf wäre
  // nur ein zweiter „Kopieren" und verschwindet darum; „Kopieren" wird dort primär.
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  // Beim Öffnen den aktuellen Stand einlesen; „Aktualisieren" liest neu.
  const [text, setText] = useState<string>(() => getCallDiagnosticsText());
  const [count, setCount] = useState<number>(() => callDiagnosticsCount());
  const [copied, setCopied] = useState(false);
  // 564a: Opt-in-Schalter. Standard AUS. 569a: jeder schaltet selbst, auch Kind-Konten.
  const [enabled, setEnabled] = useState<boolean>(() => isCallDiagnosticsEnabled());

  const toggleEnabled = useCallback(
    (next: boolean) => {
      setCallDiagnosticsEnabled(next);
      setEnabled(next);
      onEnabledChange?.(); // Master-Schalter über die Änderung informieren
    },
    [onEnabledChange],
  );

  // 637 — der Master-Schalter kann diese Karte mitdrehen; bei jedem Bump den
  // echten Stand aus dem Speicher übernehmen. Läuft auch einmal beim Mount
  // (dann No-op, weil der Startwert schon aus dem Speicher kam).
  useEffect(() => {
    if (syncSignal === undefined) return;
    setEnabled(isCallDiagnosticsEnabled());
  }, [syncSignal]);

  const refresh = useCallback(() => {
    setText(getCallDiagnosticsText());
    setCount(callDiagnosticsCount());
  }, []);

  const handleToggle = useCallback(() => {
    if (!isOpen) refresh(); // beim Aufklappen frischen Stand zeigen
    onToggle();
  }, [isOpen, onToggle, refresh]);

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(getCallDiagnosticsText());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* Zwischenablage nicht verfügbar — der Text steht ja im Feld zum Ablesen. */
    }
  }, []);

  const handleShare = useCallback(async () => {
    const body = getCallDiagnosticsText();
    if (navigator.share) {
      try {
        await navigator.share({ title: t("settings.callDiagnostics.title"), text: body });
        return;
      } catch {
        /* abgebrochen oder nicht unterstützt → auf Kopieren zurückfallen */
      }
    }
    await handleCopy();
  }, [t, handleCopy]);

  const handleClear = useCallback(() => {
    clearCallDiagnostics();
    refresh();
  }, [refresh]);

  return (
    <CollapsibleSection
      variant="card"
      title={t("settings.callDiagnostics.title")}
      leading={<SectionTile icon={Activity} tone="amber" />}
      isOpen={isOpen}
      onToggle={handleToggle}
    >
      <div className="p-3 space-y-3">
        <p className="text-xs text-fg-muted">{t("settings.callDiagnostics.intro")}</p>

        <NoticeBox tone="info" icon={<Info size={14} aria-hidden="true" />}>
          {t("settings.callDiagnostics.privacyHint")}
        </NoticeBox>

        {/* 564a: Opt-in-Schalter — standardmäßig AUS. 569a: jeder schaltet selbst. */}
        <SettingRow
          title={t("settings.callDiagnostics.enableTitle")}
          description={
            enabled
              ? t("settings.callDiagnostics.enableOn")
              : t("settings.callDiagnostics.enableOff")
          }
          checked={enabled}
          onChange={toggleEnabled}
        />

        {!enabled && (
          <NoticeBox tone="info" icon={<Info size={14} aria-hidden="true" />}>
            {t("settings.callDiagnostics.offNotice")}
          </NoticeBox>
        )}

        <label className="sr-only" htmlFor="call-diag-log">
          {t("settings.callDiagnostics.logLabel")}
        </label>
        <textarea
          id="call-diag-log"
          readOnly
          value={text}
          rows={12}
          className="w-full rounded-lg border border-line bg-surface p-2 font-mono text-[11px] leading-snug text-fg whitespace-pre overflow-auto focus-visible:ring-2 focus-visible:ring-blue-500"
          aria-label={t("settings.callDiagnostics.logLabel")}
        />

        <div className="flex flex-wrap gap-2">
          {canShare && (
            <Button
              variant="primary"
              onClick={handleShare}
              disabled={count === 0}
              aria-label={t("settings.callDiagnostics.share")}
            >
              <Share2 size={16} aria-hidden="true" />
              {t("settings.callDiagnostics.share")}
            </Button>
          )}
          <Button
            variant="secondary"
            onClick={refresh}
            aria-label={t("settings.callDiagnostics.refresh")}
          >
            <RefreshCw size={16} aria-hidden="true" />
            {t("settings.callDiagnostics.refresh")}
          </Button>
          <Button
            variant={canShare ? "secondary" : "primary"}
            onClick={handleCopy}
            disabled={count === 0}
            aria-label={t("settings.callDiagnostics.copy")}
          >
            {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
            {copied ? t("settings.callDiagnostics.copied") : t("settings.callDiagnostics.copy")}
          </Button>
          <Button
            variant="ghost"
            onClick={handleClear}
            disabled={count === 0}
            aria-label={t("settings.callDiagnostics.clear")}
          >
            <Trash2 size={16} aria-hidden="true" />
            {t("settings.callDiagnostics.clear")}
          </Button>
        </div>

        <div role="status" aria-live="polite" className="min-h-[1rem]">
          {copied && (
            <p className="text-xs text-accent">{t("settings.callDiagnostics.copied")}</p>
          )}
        </div>
      </div>
    </CollapsibleSection>
  );
}
