import { useState, useCallback, useEffect } from "react";
import { useTranslation } from "@/i18n/react";
import { Share2, Trash2, Info, RefreshCw, type LucideIcon } from "lucide-react";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import SettingRow from "../SettingRow";
import Button from "../Button";
import NoticeBox from "../NoticeBox";
import type { SectionTileTone } from "../SectionTile";
import {
  type ProbeId,
  isProbeEnabled,
  setProbeEnabled,
  clearProbe,
  probeCount,
  getProbeText,
} from "@/app/lib/diagnostics";
import ReadoutField from "../ReadoutField";
import { DEVELOPMENT_PHASE } from "@/app/lib/development-phase";

/**
 * 564b — Generische Diagnose-Sonden-Karte (Struktur A). Eine Karte je Sonde:
 * Opt-in-Schalter (standardmäßig AUS), geräte-lokaler Mitschnitt, Teilen/Kopieren/
 * Leeren. Bleibt REIN LOKAL — der Text wird nur auf Knopfdruck vom Nutzer selbst
 * geteilt (eiserne Regel). 569a: Jeder Nutzer schaltet selbst, auch Kind-Konten —
 * die Diagnose enthält keinerlei Info über das Kind, nur technische Schritte.
 *
 * Die Texte kommen aus i18n unter `settings.diagnostics.<id>.*` (Titel, Einleitung,
 * Schalter-Texte) und `settings.diagnostics.common.*` (Knöpfe, gemeinsame Hinweise).
 */
export default function ProbeSection({
  id,
  icon,
  tone,
  isOpen,
  onToggle,
  onEnable,
  syncSignal,
  onEnabledChange,
}: {
  id: ProbeId;
  icon: LucideIcon;
  tone: SectionTileTone;
  isOpen: boolean;
  onToggle: () => void;
  /** Optionaler Einmal-Schnappschuss, der beim EINschalten geschrieben wird. */
  onEnable?: () => void;
  /** 637 — bumpt der Master-Schalter, liest die Karte ihren Schalter-Stand neu. */
  syncSignal?: number;
  /** 637 — meldet dem Master-Schalter, dass dieser Einzel-Schalter sich geändert hat. */
  onEnabledChange?: () => void;
}) {
  const { t } = useTranslation();
  const base = `settings.diagnostics.${id}`;
  const title = t(`${base}.title`);
  // 565d: „Teilen" nur zeigen, wenn die Plattform echtes natives Teilen kann
  // (Handy/native Hülle). Auf Browser/PWA fehlt navigator.share → der Knopf wäre
  // nur ein zweiter „Kopieren" und verschwindet darum; „Kopieren" wird dort primär.
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  const [text, setText] = useState<string>(() => getProbeText(id, title));
  const [count, setCount] = useState<number>(() => probeCount(id));
  const [enabled, setEnabled] = useState<boolean>(() => isProbeEnabled(id));

  const refresh = useCallback(() => {
    setText(getProbeText(id, title));
    setCount(probeCount(id));
  }, [id, title]);

  const toggleEnabled = useCallback(
    (next: boolean) => {
      setProbeEnabled(id, next);
      setEnabled(next);
      if (next && onEnable) onEnable(); // Schnappschuss erst NACH dem Einschalten
      refresh();
      onEnabledChange?.(); // Master-Schalter über die Änderung informieren
    },
    [id, onEnable, refresh, onEnabledChange],
  );

  // 637 — der Master-Schalter kann diesen Einzel-Schalter mitdrehen; bei jedem
  // Bump den echten Stand aus dem Speicher übernehmen. Läuft auch einmal beim
  // Mount (dann No-op, weil der Startwert schon aus dem Speicher kam). Ohne
  // gesetztes syncSignal (Karte ohne Master) bleibt der Effekt untätig.
  useEffect(() => {
    if (syncSignal === undefined) return;
    setEnabled(isProbeEnabled(id));
  }, [syncSignal, id]);

  const handleToggle = useCallback(() => {
    if (!isOpen) refresh(); // beim Aufklappen frischen Stand zeigen
    onToggle();
  }, [isOpen, onToggle, refresh]);

  const handleShare = useCallback(async () => {
    const body = getProbeText(id, title);
    if (navigator.share) {
      try {
        await navigator.share({ title, text: body });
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
  }, [id, title]);

  const handleClear = useCallback(() => {
    clearProbe(id);
    refresh();
  }, [id, refresh]);

  return (
    <CollapsibleSection
      variant="card"
      title={title}
      leading={<SectionTile icon={icon} tone={tone} />}
      isOpen={isOpen}
      onToggle={handleToggle}
    >
      <div className="p-3 space-y-3">
        <p className="text-xs text-fg-muted">{t(`${base}.intro`)}</p>

        <NoticeBox tone="info" icon={<Info size={14} aria-hidden="true" />}>
          {t(DEVELOPMENT_PHASE ? "settings.diagnostics.common.privacyHintDevPhaseHourly" : "settings.diagnostics.common.privacyHint")}
        </NoticeBox>

        {/* Opt-in-Schalter — standardmäßig AUS (2166: in der Entwicklungsphase AN). 569a: jeder schaltet selbst. */}
        <SettingRow
          title={t("settings.diagnostics.common.enableTitle")}
          description={
            enabled
              ? t("settings.diagnostics.common.enableOn")
              : t("settings.diagnostics.common.enableOff")
          }
          checked={enabled}
          onChange={toggleEnabled}
        />

        {!enabled && (
          <NoticeBox tone="info" icon={<Info size={14} aria-hidden="true" />}>
            {t("settings.diagnostics.common.offNotice")}
          </NoticeBox>
        )}

        {/* Ablesefeld (0.1.46) statt eines gesperrten Textfeldes: hier wird
            nichts getippt, und die feste Schrittweite haelt die Spalten des
            Mitschnitts untereinander. Der Kopier-Knopf gehoert dem Baustein. */}
        <ReadoutField
          id={`diag-log-${id}`}
          value={text}
          ariaLabel={t("settings.diagnostics.common.logLabel")}
        />

        <div className="flex flex-wrap gap-2">
          {canShare && (
            <Button
              variant="primary"
              onClick={handleShare}
              disabled={count === 0}
              aria-label={t("settings.diagnostics.common.share")}
            >
              <Share2 size={16} aria-hidden="true" />
              {t("settings.diagnostics.common.share")}
            </Button>
          )}
          <Button
            variant="secondary"
            onClick={refresh}
            aria-label={t("settings.diagnostics.common.refresh")}
          >
            <RefreshCw size={16} aria-hidden="true" />
            {t("settings.diagnostics.common.refresh")}
          </Button>
          <Button
            variant="ghost"
            onClick={handleClear}
            disabled={count === 0}
            aria-label={t("settings.diagnostics.common.clear")}
          >
            <Trash2 size={16} aria-hidden="true" />
            {t("settings.diagnostics.common.clear")}
          </Button>
        </div>

      </div>
    </CollapsibleSection>
  );
}
