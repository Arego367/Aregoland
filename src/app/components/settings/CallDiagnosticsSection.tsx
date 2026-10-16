import { useState, useCallback, useEffect } from "react";
import { useTranslation } from "@/i18n/react";
import { Activity, Share2, Trash2, Info, RefreshCw } from "lucide-react";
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
import ReadoutField from "../ReadoutField";
import { DEVELOPMENT_PHASE } from "@/app/lib/development-phase";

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
    // Rueckfall ohne eigene Rueckmeldung: die gehoert dem Kopier-Knopf des
    // Ablesefeldes (0.1.46), dieser Weg ist nur die Notlandung des Teilens.
    try {
      await navigator.clipboard.writeText(body);
    } catch {
      /* Zwischenablage nicht verfügbar — der Text steht im Kasten zum Ablesen. */
    }
  }, [t]);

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
          {t(DEVELOPMENT_PHASE ? "settings.callDiagnostics.privacyHintDevPhaseHourly" : "settings.callDiagnostics.privacyHint")}
        </NoticeBox>

        {/* 564a: Opt-in-Schalter — standardmäßig AUS (2166: in der Entwicklungsphase AN). 569a: jeder schaltet selbst. */}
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

        {/* Ablesefeld (0.1.46) statt eines gesperrten Textfeldes — hier wird
            nichts getippt, und die feste Schrittweite haelt die Spalten des
            Mitschnitts untereinander. Der Kopier-Knopf gehoert dem Baustein. */}
        <ReadoutField
          id="call-diag-log"
          value={text}
          ariaLabel={t("settings.callDiagnostics.logLabel")}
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
            variant="ghost"
            onClick={handleClear}
            disabled={count === 0}
            aria-label={t("settings.callDiagnostics.clear")}
          >
            <Trash2 size={16} aria-hidden="true" />
            {t("settings.callDiagnostics.clear")}
          </Button>
        </div>

      </div>
    </CollapsibleSection>
  );
}
