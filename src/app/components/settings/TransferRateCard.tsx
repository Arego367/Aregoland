/**
 * TransferRateCard — „Übertragungs-Tempo" (524z Baustein 2 / 579).
 *
 * Drosseln für die Direkt-Übertragung der Wolke, getrennt nach Richtung:
 *   • Hochladen (Sendepfad) — begrenzt, wie schnell Dateien hochgeladen werden.
 *   • Herunterladen (Empfangspfad, 579) — begrenzt, wie schnell heruntergeladen wird.
 *
 * Pro Richtung Schnell-Auswahl als `ChoicePills` (Unbegrenzt / 1 / 5 / 10 MB/s)
 * plus „Eigene" — ein manuelles MB/s-Feld für einen beliebigen Wert. Gespeichert
 * wird Bytes/Sekunde auf MiB-Basis (1 MB/s = 1024·1024 B/s), konsistent zur
 * 1024er-Größenanzeige der App. Rein client-seitig (kein Server) — die Werte
 * speisen die Token-Buckets in `transfer-throttle.ts`.
 */

import { useState, useEffect, useCallback, useRef } from "react";
import { Gauge, Check, Upload, Download } from "lucide-react";
import {
  getCloudSettings,
  setCloudUploadRateLimit,
  setCloudDownloadRateLimit,
} from "@/app/lib/cloud-api";
import { loadIdentity, getSigningKey } from "@/app/auth/identity";
import type { SigningKey } from "@/app/auth/crypto";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import ChoicePills from "../ChoicePills";
import NoticeBox from "../NoticeBox";
import NumberField from "../NumberField";

type TFn = (key: string, opts?: Record<string, unknown>) => string;

type RateChoice = '0' | '1' | '5' | '10' | 'custom';
const MIB = 1024 * 1024;

/** MiB-Schritt (oder null = unbegrenzt) → Bytes/Sekunde. */
function mibToBps(mib: number | null): number | null {
  return mib && mib > 0 ? Math.floor(mib * MIB) : null;
}

/** Eine gespeicherte Rate (bps) in die Pillen-Wahl + manuellen MB-Wert zerlegen. */
function bpsToState(bps: number | null): { choice: RateChoice; customMb: string } {
  if (!bps || bps <= 0) return { choice: '0', customMb: '' };
  const mib = bps / MIB;
  if (mib === 1 || mib === 5 || mib === 10) {
    return { choice: String(mib) as RateChoice, customMb: '' };
  }
  // Krummer Wert → „Eigene". Auf 2 Nachkommastellen für die Anzeige runden.
  const rounded = Math.round(mib * 100) / 100;
  return { choice: 'custom', customMb: String(rounded) };
}

/** Manuelle MB/s-Eingabe (Komma erlaubt) → Bytes/Sekunde; ungültig/≤0 → null. */
function parseCustomMb(raw: string): number | null {
  const n = Number.parseFloat(raw.replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? Math.floor(n * MIB) : null;
}

type Setter = (key: SigningKey, owner: string, bytesPerSec: number | null) => Promise<unknown>;

/** Eine Richtung (Hoch- oder Herunterladen): Pillen + manuelles MB/s-Feld. */
function RateControl({
  t,
  icon: Icon,
  title,
  groupLabel,
  customLabel,
  initialBps,
  save,
}: {
  t: TFn;
  icon: typeof Upload;
  title: string;
  groupLabel: string;
  customLabel: string;
  initialBps: number | null;
  save: Setter;
}) {
  const init = bpsToState(initialBps);
  const [choice, setChoice] = useState<RateChoice>(init.choice);
  const [customMb, setCustomMb] = useState(init.customMb);
  const [saved, setSaved] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Beim Nachladen der gespeicherten Einstellung (async) den Stand übernehmen.
  useEffect(() => {
    const s = bpsToState(initialBps);
    setChoice(s.choice);
    setCustomMb(s.customMb);
  }, [initialBps]);

  // Offenen Debounce-Timer beim Unmount aufräumen.
  useEffect(() => () => { if (debounceRef.current) clearTimeout(debounceRef.current); }, []);

  const persist = useCallback(async (bps: number | null) => {
    const id = loadIdentity();
    if (!id) return;
    const signingKey = getSigningKey(id);
    if (!signingKey) return;
    try {
      await save(signingKey, id.deviceId, bps);
      setSaved(true);
    } catch {
      // Lokaler Index-Schreibvorgang — Fehler hier nur still; UI bleibt auf der Wahl.
    }
  }, [save]);

  const handleChoice = useCallback((next: RateChoice) => {
    setChoice(next);
    setSaved(false);
    if (debounceRef.current) { clearTimeout(debounceRef.current); debounceRef.current = null; }
    if (next === 'custom') {
      // Erst speichern, wenn ein gültiger Wert im Feld steht.
      void persist(parseCustomMb(customMb));
      return;
    }
    const mib = next === '0' ? null : Number.parseInt(next, 10);
    void persist(mibToBps(mib));
  }, [customMb, persist]);

  const handleCustom = useCallback((raw: string) => {
    setCustomMb(raw);
    setSaved(false);
    // Tippen nicht bei jedem Tastenanschlag broadcasten — kurz entprellen.
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => { void persist(parseCustomMb(raw)); }, 500);
  }, [persist]);

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-xs font-medium text-fg">
        <Icon size={14} aria-hidden="true" />
        <span>{title}</span>
      </div>
      <ChoicePills<RateChoice>
        ariaLabel={groupLabel}
        value={choice}
        onChange={handleChoice}
        options={[
          { value: "0", label: t("cloud.transfer.unlimited") },
          { value: "1", label: t("cloud.transfer.rate1") },
          { value: "5", label: t("cloud.transfer.rate5") },
          { value: "10", label: t("cloud.transfer.rate10") },
          { value: "custom", label: t("cloud.transfer.custom") },
        ]}
      />
      {choice === 'custom' && (
        <div className="flex items-center gap-2">
          {/* Zahl → NumberField (0.1.31), nicht das Eingabefeld. Die Einheit
              traegt der Baustein selbst (`unit`) statt eines eigenen `<span>`.
              Der Zustand bleibt ein String, damit der Debounce-Weg unveraendert
              bleibt — umgerechnet wird nur an der Baustein-Grenze. */}
          <NumberField
            value={customMb === "" ? null : Number(customMb)}
            onChange={(v) => handleCustom(v === null ? "" : String(v))}
            ariaLabel={customLabel}
            unit={t("cloud.transfer.customUnit")}
            placeholder={t("cloud.transfer.customPlaceholder")}
            min={0}
            decimal
            className="flex-1"
          />
        </div>
      )}
      {saved && (
        <span className="text-xs text-accent flex items-center gap-1">
          <Check size={14} aria-hidden="true" />
          {t("cloud.transfer.saved")}
        </span>
      )}
    </div>
  );
}

interface Props {
  t: TFn;
  isOpen: boolean;
  onToggle: () => void;
}

export default function TransferRateCard({ t, isOpen, onToggle }: Props) {
  return (
    <CollapsibleSection
      variant="card"
      title={t("cloud.transfer.cardTitle")}
      leading={<SectionTile icon={Gauge} tone="cyan" />}
      isOpen={isOpen}
      onToggle={onToggle}
    >
      <div className="p-3">
        <TransferRateBody t={t} />
      </div>
    </CollapsibleSection>
  );
}

/**
 * 4225y: the card's content alone — the Geräte page shows it inside its one
 * card „Übertragung" together with the Vorrang (TransferPriorityBody).
 */
export function TransferRateBody({ t }: { t: Props["t"] }) {
  const [uploadBps, setUploadBps] = useState<number | null>(null);
  const [downloadBps, setDownloadBps] = useState<number | null>(null);

  useEffect(() => {
    const id = loadIdentity();
    if (!id) return;
    let cancelled = false;
    (async () => {
      try {
        const s = await getCloudSettings(id.deviceId);
        if (cancelled) return;
        setUploadBps(s.upload_rate_limit_bps);
        setDownloadBps(s.download_rate_limit_bps);
      } catch {
        // Lokaler Index-Lesevorgang — Fehler hier nur still; UI bleibt auf Default.
      }
    })();
    return () => { cancelled = true; };
  }, []);

  return (
      <div className="space-y-4">
        <p className="text-xs text-fg-muted">{t("cloud.transfer.description")}</p>

        <RateControl
          t={t}
          icon={Upload}
          title={t("cloud.transfer.uploadTitle")}
          groupLabel={t("cloud.transfer.uploadLabel")}
          customLabel={t("cloud.transfer.uploadCustomLabel")}
          initialBps={uploadBps}
          save={setCloudUploadRateLimit}
        />

        <RateControl
          t={t}
          icon={Download}
          title={t("cloud.transfer.downloadTitle")}
          groupLabel={t("cloud.transfer.downloadLabel")}
          customLabel={t("cloud.transfer.downloadCustomLabel")}
          initialBps={downloadBps}
          save={setCloudDownloadRateLimit}
        />

        <NoticeBox tone="info" icon={<Gauge size={14} aria-hidden="true" />}>
          {t("cloud.transfer.hint")}
        </NoticeBox>
      </div>
  );
}
