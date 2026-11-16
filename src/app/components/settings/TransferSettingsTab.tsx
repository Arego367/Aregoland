import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { ArrowDownUp, Gauge } from "lucide-react";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import ChoicePills from "../ChoicePills";
import Slider from "../Slider";
import {
  getTransferPriority,
  getTransferRateLimit,
  setTransferPriority,
  setTransferRateLimit,
  subscribeTransferSettings,
  type TransferKind,
  type TransferPriority,
} from "@/app/lib/transfer-gate";

/**
 * Oberfläche zur Übertragungs-Schleuse (894, `0 App Module.md` 0.36): der
 * app-weite Tempo-Deckel und der Vorrang je Art.
 *
 * WO WAS SITZT: Der Vorrang einer Art steht dort, wo ihre Sache ihre
 * Einstellungen ohnehin hat — Menschen, Haus und Wolke in ihrer Modul-
 * Einstellung, Sicherung und Nest bei den Geräten. Nur der Kreis hat keine
 * eigene Einstellungs-Seite; sein Vorrang steht darum beim Tempo-Regler in den
 * App-Einstellungen. Jede Art ist damit an GENAU EINER Stelle einstellbar.
 *
 * KEINE KLASSE „ANRUF": Anrufe laufen nicht durch die Schleuse — Ton und Bild
 * sind ein Live-Strom ohne Stücke, an denen sich fragen ließe (0.36). Was es
 * nicht gibt, bekommt auch keinen Schalter.
 */

/** 1 MB/s = 1 MiB/s — dieselbe 1024er-Basis wie die Größen-Anzeige der App. */
const MIB = 1024 * 1024;

/**
 * Die Rasten des Reglers in MB je Sekunde; die letzte ist „Unbegrenzt".
 *
 * Bewusst keine gleichmäßige Spanne: zwischen 0,25 und 50 MB/s liegen zwei
 * Zehnerpotenzen — linear verteilt läge alles Alltagstaugliche im ersten
 * Fingerbreit des Reglers.
 */
const SPEED_STEPS_MB: Array<number | null> = [
  0.25, 0.5, 1, 2, 3, 5, 8, 10, 15, 20, 30, 50, null,
];
const UNLIMITED_INDEX = SPEED_STEPS_MB.length - 1;

/** Gespeicherte Rate → Raste. Unbekannte Werte rasten auf die nächstgelegene. */
function indexForRate(bytesPerSec: number | null): number {
  if (!bytesPerSec || bytesPerSec <= 0) return UNLIMITED_INDEX;
  const mb = bytesPerSec / MIB;
  let best = 0;
  let bestDiff = Number.POSITIVE_INFINITY;
  SPEED_STEPS_MB.forEach((step, i) => {
    if (step === null) return;
    const diff = Math.abs(step - mb);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = i;
    }
  });
  return best;
}

function rateForIndex(index: number): number | null {
  const mb = SPEED_STEPS_MB[Math.min(SPEED_STEPS_MB.length - 1, Math.max(0, index))];
  return mb === null ? null : Math.floor(mb * MIB);
}

/**
 * Der app-weite Tempo-Deckel — „nie schneller als X", einmal gesetzt statt bei
 * jeder Datei neu. Struktur-A-Karte in den App-Einstellungen.
 */
export function TransferSpeedSection({
  openSection,
  onToggle,
}: {
  openSection: string | null;
  onToggle: (key: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const [index, setIndex] = useState(() => indexForRate(getTransferRateLimit()));

  // Ein zweites Fenster oder ein anderer Teil der App kann den Wert verstellen.
  const reload = useCallback(() => setIndex(indexForRate(getTransferRateLimit())), []);
  useEffect(() => subscribeTransferSettings(reload), [reload]);

  const mb = SPEED_STEPS_MB[index];
  const valueText =
    mb === null
      ? t("settings.transfer.speedUnlimited")
      : t("settings.transfer.speedValue", {
          speed: mb.toLocaleString(i18n.language, { maximumFractionDigits: 2 }),
        });

  return (
    <CollapsibleSection
      variant="card"
      title={t("settings.transfer.speedTitle")}
      leading={<SectionTile icon={Gauge} tone="cyan" />}
      isOpen={openSection === "transferSpeed"}
      onToggle={() => onToggle("transferSpeed")}
    >
      <div className="p-3 space-y-3">
        <Slider
          label={t("settings.transfer.speedLabel")}
          value={index}
          min={0}
          max={UNLIMITED_INDEX}
          step={1}
          valueText={valueText}
          minLabel={t("settings.transfer.speedMin")}
          maxLabel={t("settings.transfer.speedMax")}
          // Beim Ziehen läuft nur die Zahl mit; gespeichert wird einmal am Ende
          // (0.1.45) — sonst schriebe ein einziger Daumen-Zug hundertmal.
          onChange={setIndex}
          onCommit={(next) => setTransferRateLimit(rateForIndex(next))}
        />
        <p className="text-xs text-fg-muted leading-relaxed">
          {t("settings.transfer.speedHint")}
        </p>
      </div>
    </CollapsibleSection>
  );
}

/**
 * Vorrang für eine oder mehrere Arten. Die Karte wird dort eingehängt, wo die
 * jeweilige Sache ihre Einstellungen hat; `sectionKey` teilt sich den
 * Akkordeon-Zustand der Seite.
 */
export function TransferPrioritySection({
  kinds,
  openSection,
  onToggle,
  sectionKey = "transferPriority",
  hint,
}: {
  kinds: readonly TransferKind[];
  openSection: string | null;
  onToggle: (key: string) => void;
  sectionKey?: string;
  /** Zusatzzeile, z.B. wo die übrigen Arten eingestellt werden. */
  hint?: string;
}) {
  const { t } = useTranslation();
  return (
    <CollapsibleSection
      variant="card"
      title={t("settings.transfer.priorityTitle")}
      leading={<SectionTile icon={ArrowDownUp} tone="teal" />}
      isOpen={openSection === sectionKey}
      onToggle={() => onToggle(sectionKey)}
    >
      <div className="p-3">
        <TransferPriorityBody kinds={kinds} hint={hint} />
      </div>
    </CollapsibleSection>
  );
}

/** 4225y: the Vorrang content alone (the Geräte page's card „Übertragung"). */
export function TransferPriorityBody({ kinds, hint, intro = true, labelFor }: {
  kinds: readonly TransferKind[];
  hint?: string;
  /** 4936p: false = without the intro sentence (Einstellungen › Menschen has no explanation sentences). */
  intro?: boolean;
  /** 4936p: the row label of a kind where the page names it its own way („Fotos und Dateien"). */
  labelFor?: (kind: TransferKind) => string;
}) {
  const { t } = useTranslation();
  const [, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => subscribeTransferSettings(reload), [reload]);

  const options: Array<{ value: TransferPriority; label: string }> = [
    { value: "sofort", label: t("settings.transfer.prioritySofort") },
    { value: "normal", label: t("settings.transfer.priorityNormal") },
    { value: "hintergrund", label: t("settings.transfer.priorityHintergrund") },
  ];

  return (
      <div className="space-y-3">
        {intro && (
          <p className="text-xs text-fg-muted leading-relaxed">
            {t("settings.transfer.priorityIntro")}
          </p>
        )}
        {kinds.map((kind) => {
          const name = labelFor ? labelFor(kind) : t(`settings.transfer.kind.${kind}`);
          return (
            <div key={kind} className="space-y-1">
              <p className="text-sm font-medium text-fg">{name}</p>
              <ChoicePills<TransferPriority>
                value={getTransferPriority(kind)}
                onChange={(next) => {
                  setTransferPriority(kind, next);
                  reload();
                }}
                ariaLabel={t("settings.transfer.priorityAria", { name })}
                options={options}
              />
            </div>
          );
        })}
        {hint && <p className="text-xs text-fg-muted leading-relaxed">{hint}</p>}
      </div>
  );
}
